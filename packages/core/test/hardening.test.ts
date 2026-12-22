import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { freshDb, makeUser } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { falMediaRouter, mockStt } from "../src/media-router.js";
import { mockMailer } from "../src/auth-providers.js";
import { seed } from "../src/seed.js";
import { affiliateLedger, conversations, creditPackages, emailCodes, holds, linkCodes, messages, orders, users } from "../src/db/schema.js";

process.env.MOCK_VIDEO_DELAY_MS = "0";
let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
let chatCalls = 0;
const mailer = mockMailer(false);
beforeEach(async () => {
  ctx = await freshDb(); chatCalls = 0;
  core = createCore({
    db: ctx.db, chat: { name: "mock", chat: (i) => { chatCalls++; return mockChat.chat(i); } }, image: mockImage, payments: mockPayments("http://web"),
    mediaDir: path.join(os.tmpdir(), "hardening-test"), mediaBaseUrl: "/media", staticDir: path.resolve(__dirname, "../../../apps/api/static"), mailer,
  });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
});
afterEach(async () => { vi.unstubAllGlobals(); await ctx.close(); });

let k = 0;
const user = (credits = 100) => core.accounts.register({ email: `h${++k}@t.io`, password: "password1", ageConfirmed: true, country: "US" })
  .then(async (u) => { if (credits) await core.ledger.creditPurchased(u.id, credits, `give:${k}`); return u; });
const luna = async () => (await core.chars.bySlug("luna"))!;
const bal = async (id: string) => (await core.ledger.balance(id)).total;

describe("同一个请求号不能白拿第二次", () => {
  it("文字、语音、照片:重发同一请求,得到的是第一次的回复,不重新生成、不再扣费", async () => {
    const u = await user(); const c = await luna(); const base = { userId: u.id, characterId: c.id, channel: "web" as const };
    const first = await core.chat.send({ ...base, text: "hi", requestId: "same-id" });
    const after = await bal(u.id);
    const again = await core.chat.send({ ...base, text: "another free one", requestId: "same-id" });
    expect(again.message.id).toBe(first.message.id);
    expect(chatCalls).toBe(1);
    expect(await bal(u.id)).toBe(after);
    const p1 = await core.chat.photo({ ...base, requestId: "same-photo" });
    const p2 = await core.chat.photo({ ...base, requestId: "same-photo", prompt: "something else" });
    expect([p2.message.id, p2.file]).toEqual([p1.message.id, p1.file]);
    const voice = (text: string) => core.chat.voice({ ...base, audio: Buffer.from(`MOCKSTT:en:${text}\n${" ".repeat(64)}`), mime: "audio/webm", requestId: "same-voice" });
    const v1 = await voice("hello"); const calls = chatCalls;
    const v2 = await voice("free");
    expect([v2.message.id, v2.userMessage.id, v2.audioUrl]).toEqual([v1.message.id, v1.userMessage.id, v1.audioUrl]);
    expect(chatCalls).toBe(calls);
  });

  it("同一请求同时发两次:只生成一次,另一个提示重复", async () => {
    const u = await user(); const c = await luna(); const start = await bal(u.id);
    const send = () => core.chat.send({ userId: u.id, characterId: c.id, text: "hi", requestId: "race", channel: "web" });
    const r = await Promise.allSettled([send(), send(), send()]);
    for (const x of r) if (x.status === "rejected") expect(x.reason).toMatchObject({ code: "DUPLICATE_REQUEST" });
    expect(chatCalls).toBe(1);
    expect(await bal(u.id)).toBe(start - 1);
  });

  it("直播间收费发言:重放旧请求号不会再发一条", async () => {
    const u = await user();
    await core.settings.set("attune", { ...(await core.settings.get("attune")), questionPriceCredits: 5, userMsgCooldownSec: 0 });
    const h = await core.attune.adminSaveHost({ name: "Host", slug: "replay-host", script: [{ text: "hello", action: "idle" }] } as any);
    await core.attune.goLive(null, h.id);
    const post = () => core.attune.postMessage(u.id, "U", h.id, "question?", "live-same-id");
    await post();
    await expect(post()).rejects.toMatchObject({ code: "DUPLICATE" });
  });

  it("佣金转积分:同一请求号换更大的金额,只按已扣的佣金给积分", async () => {
    const u = await user(0);
    await core.affiliate.ensureProfile(u.id);
    await ctx.db.insert(affiliateLedger).values({ userId: u.id, requestId: "seed-aff", type: "release", deltaCents: 100, availableAt: new Date(Date.now() - 1000) });
    // 扣了 $1 佣金之后、积分到账之前中断(或并发)
    await ctx.db.insert(affiliateLedger).values({ userId: u.id, requestId: "conv:c1", type: "convert", deltaCents: -100, availableAt: new Date(), meta: { credits: 20, bonus: 0 } });
    const before = (await core.ledger.balance(u.id)).purchased;
    await core.affiliate.convertToCredits(u.id, 1_000_000, "c1");
    expect((await core.ledger.balance(u.id)).purchased - before).toBe(20);
  });
});

describe("积分不会卡住或对不上", () => {
  it("进程中断时没做完的扣费会退还;还在排队的视频不动", async () => {
    const u = await user(); const c = await luna(); const start = await bal(u.id);
    await core.ledger.hold(u.id, 3, "dead-chat", "chat");
    await core.ledger.hold(u.id, 4, "dead-canvas", "canvas_image_single");
    await core.ledger.hold(u.id, 5, "dead-video", "video_wan-3.0"); // 扣了积分,但还没来得及写「生成中」的消息
    const v = await core.chat.video({ userId: u.id, characterId: c.id, model: (await core.chat.options(u.id)).videoModels[0]!.key, seconds: 5, requestId: "alive-video", channel: "web" });
    await ctx.db.update(holds).set({ createdAt: new Date(Date.now() - 20 * 60_000) });
    await core.ledger.hold(u.id, 1, "running-now", "chat");
    expect(await core.chat.refundInterrupted()).toBe(3);
    expect(await bal(u.id)).toBe(start - v.price - 1);
  });

  it("奖励积分过期后才退款:每小时的过期清理不会因此一直报错", async () => {
    const u = await makeUser(ctx.db);
    await core.ledger.grantReward(u.id, 10, "g-exp", "signup", 1);
    await core.ledger.hold(u.id, 4, "late", "chat");
    const later = new Date(Date.now() + 2 * 86400_000);
    await core.ledger.expireRewards(later);
    await core.ledger.refund("late", "timeout");
    await core.ledger.expireRewards(later);
    expect(await bal(u.id)).toBe(0);
    expect(await core.ledger.reconcile()).toEqual([]);
  });

  it("支付平台通知退款:和后台退款一样扣回积分", async () => {
    const u = await user(0);
    const [p] = await ctx.db.insert(creditPackages).values({ name: "R", priceUsdCents: 1000, credits: 200, sort: 50 }).returning();
    const { order } = await core.billing.createOrder({ userId: u.id, packageId: p!.id, channel: "web" });
    const hook = (status: "paid" | "refunded" | "confirming") => core.billing.applyPaymentUpdate({ provider: "mock", eventKey: `r:${status}`, orderId: order.id, status });
    await hook("paid");
    expect((await core.ledger.balance(u.id)).purchased).toBe(200);
    await hook("refunded"); await hook("refunded");
    expect((await core.ledger.balance(u.id)).purchased).toBe(0);
  });
});

describe("账号", () => {
  it("并发猜验证码也不能超过次数上限", async () => {
    await core.passwordReset.start({ email: (await user(0)).email!, ip: "1.1.1.1" }).catch(() => {});
    const [row] = await ctx.db.select().from(emailCodes);
    expect(row).toBeTruthy();
    const max = (await core.settings.get("auth")).maxAttempts;
    const tries = await Promise.allSettled(Array.from({ length: max * 4 }, (_, i) => core.passwordReset.verify({ email: row!.email, code: String(100000 + i), password: "Secret123", passwordConfirm: "Secret123" })));
    const checked = tries.filter((t) => t.status === "rejected" && (t.reason as any).status === 400).length;
    expect(checked).toBeLessThanOrEqual(max);
  });

  it("绑定 Telegram:两边都聊过同一个角色时,聊天合并到网站账号", async () => {
    const web = await user(0); const c = await luna();
    const { user: tg } = await core.accounts.upsertTelegram({ id: 777, firstName: "T" } as any);
    const [a] = await ctx.db.insert(conversations).values({ userId: web.id, characterId: c.id, intimacy: 5 }).returning();
    const [b] = await ctx.db.insert(conversations).values({ userId: tg.id, characterId: c.id, intimacy: 9 }).returning();
    await ctx.db.insert(messages).values([{ conversationId: a!.id, role: "user", content: "web", channel: "web" }, { conversationId: b!.id, role: "user", content: "tg", channel: "telegram" }] as any);
    await core.accounts.linkTelegram(await core.accounts.createLinkCode(web.id), tg.id);
    const convs = await ctx.db.select().from(conversations).where(eq(conversations.characterId, c.id));
    expect(convs).toHaveLength(1);
    expect(convs[0]).toMatchObject({ userId: web.id, intimacy: 9 });
    expect((await ctx.db.select().from(messages).where(eq(messages.conversationId, convs[0]!.id))).map((m) => m.content).sort()).toEqual(["tg", "web"]);
  });

  it("绑定码撞上以前用剩的旧码时照样能生成", async () => {
    const u = await user(0);
    const rnd = vi.spyOn((await import("node:crypto")).default, "randomInt").mockReturnValue(123456 as any);
    try {
      await ctx.db.insert(linkCodes).values({ code: "123456", userId: u.id, expiresAt: new Date(Date.now() - 1000) });
      expect(await core.accounts.createLinkCode(u.id)).toBe("123456");
    } finally { rnd.mockRestore(); }
  });
});

describe("上游视频(fal)", () => {
  const model = { key: "m", label: "M", provider: "fal", endpoint: "x/y", imageField: "image_url", durationType: "number" as const, creditsPerSec: 1, maxSeconds: 10, enabled: true };
  const task = JSON.stringify({ s: "https://q/status", r: "https://q/result" });
  const poll = (fn: (url: string) => Response | Promise<Response>) => { vi.stubGlobal("fetch", (u: any) => Promise.resolve().then(() => fn(String(u)))); return falMediaRouter("k", mockStt).videoPoll(model, task); };
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
  const ready = (u: string) => (u.endsWith("status") ? json({ status: "COMPLETED" }) : json({ video: { url: "https://cdn/v.mp4" } }));

  it("网络抖动、对方 5xx / 429、下载失败:下次再查,不判失败", async () => {
    expect((await poll(() => { throw new TypeError("fetch failed"); })).status).toBe("running");
    expect((await poll(() => json({ detail: "busy" }, 503))).status).toBe("running");
    expect((await poll(() => json({ detail: "slow down" }, 429))).status).toBe("running");
    expect((await poll((u) => (u.startsWith("https://cdn") ? new Response("<html>gone</html>", { status: 502 }) : ready(u)))).status).toBe("running");
  });
  it("真的失败、内容被拦截、正常完成照旧", async () => {
    expect(await poll(() => json({ detail: "bad input" }, 400))).toMatchObject({ status: "failed", kind: "error" });
    expect(await poll(() => json({ detail: "content policy" }, 422))).toMatchObject({ status: "failed", kind: "blocked" });
    expect((await poll((u) => (u.startsWith("https://cdn") ? new Response(Buffer.alloc(500)) : ready(u)))).status).toBe("done");
  });
});

describe("用户主播的图片", () => {
  it("填外部网址:服务器不会替用户去抓(可能指向内网),视频费退还", async () => {
    const u = await user(0);
    const [p] = await ctx.db.insert(creditPackages).values({ name: "Big", priceUsdCents: 10000, credits: 2000, sort: 50 }).returning();
    const { order } = await core.billing.createOrder({ userId: u.id, packageId: p!.id, channel: "web" });
    await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: "big", orderId: order.id, status: "paid" });
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: any) => { asked.push(String(url)); return new Response(Buffer.alloc(100)); });
    const h = await core.attune.createUserHost(u.id, { name: "X", avatarUrl: "http://127.0.0.1:9/secret.png", renderMode: "video", script: [{ text: "Hello there everyone.", action: "wave" }] } as any, "ssrf");
    for (let i = 0; i < 40; i++) { await core.render.tick(); await new Promise((r) => setTimeout(r, 50)); }
    expect(asked).toEqual([]);
    const r = await core.attune.renders(h.id, u.id);
    expect(r.segments.every((x) => !x.videoUrl)).toBe(true);
    expect(await core.ledger.reconcile()).toEqual([]);
  }, 60_000);
});
