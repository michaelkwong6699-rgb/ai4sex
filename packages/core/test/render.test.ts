import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage, mockVideo } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { attuneEvents, attuneHosts, attuneRenders, creditPackages } from "../src/db/schema.js";
import type { AvatarVideoProvider } from "../src/media-providers.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const staticDir = path.resolve(here, "../../../apps/api/static");

let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
let k = 0;
async function boot(avatar?: AvatarVideoProvider) {
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, video: mockVideo, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "render-test"), mediaBaseUrl: "/media", staticDir, avatar });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
}
afterEach(async () => { await ctx.close(); });

async function user(paidUsd = 0) {
  const u = await core.accounts.register({ email: `r${++k}@t.io`, password: "password1", ageConfirmed: true, country: "US" });
  if (paidUsd) {
    const [p] = await ctx.db.insert(creditPackages).values({ name: `P${k}`, priceUsdCents: paidUsd * 100, credits: paidUsd * 20, sort: 50 }).returning();
    const { order } = await core.billing.createOrder({ userId: u.id, packageId: p!.id, channel: "web" });
    await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: `e${k}`, orderId: order.id, status: "paid" });
  }
  return u;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function drain() {
  for (let i = 0; i < 150; i++) {
    await core.render.tick();
    const busy = await ctx.db.select().from(attuneRenders).where(eq(attuneRenders.status, "queued"));
    const vids = await ctx.db.select().from(attuneRenders).where(eq(attuneRenders.status, "video"));
    if (!busy.length && !vids.length) return;
    await sleep(100);
  }
  throw new Error("render queue did not drain");
}
const text100 = "Hello and welcome to my room tonight, I am so happy you are here with me, let's chat."; // 87 字符 → 1 积分

describe("语音合成 + 口型视频", () => {
  beforeEach(async () => { await boot(); });

  it("官方主播:开播即排队渲染,直播间拿到每段的语音 + 视频,时间轴按真实音频时长;不扣任何积分", async () => {
    await drain();
    const room = await core.attune.room("luna-live", "en", "v1");
    expect(room.renderMode).toBe("video");
    for (const seg of room.script) {
      expect(seg.audioUrl).toMatch(/^\/media\/.+\.mp3$/);
      expect(seg.videoUrl).toMatch(/^\/media\/.+\.mp4$/);
      expect(seg.seconds).toBeGreaterThanOrEqual(3);
    }
    expect(room.renderVersion).toBeGreaterThan(0);
    const rows = await ctx.db.select().from(attuneRenders);
    expect(rows.every((r) => r.creditsCharged === 0)).toBe(true);
    // 中文主播:语音也能出(mock 用占位音)
    const zh = await core.attune.room("xiaoyu-live", "zh-CN", "v2");
    expect(zh.script.every((s) => s.audioUrl)).toBe(true);
  }, 60_000);

  it("用户主播:语音按每 100 字计费、视频按秒计费;同样内容有缓存不重复收费;只改一段只重做一段", async () => {
    await drain();
    const u = await user(100); // 2000 积分
    const h = await core.attune.createUserHost(u.id, { name: "Aria", avatarUrl: "/static/avatars/sofia.png", renderMode: "tts", script: [{ text: text100, action: "wave" }, { text: "Second line here.", action: "idle" }] }, "c1");
    const q = await core.attune.renderQuote(u.id, {}, h.id);
    expect(q).toMatchObject({ ttsCredits: 2, videoCredits: 0 });
    const b0 = (await core.ledger.balance(u.id)).total;
    await drain();
    expect((await core.ledger.balance(u.id)).total).toBe(b0 - 2);
    // 再保存一次同样内容:不收费
    await core.attune.updateUserHost(u.id, h.id, {});
    await drain();
    expect((await core.ledger.balance(u.id)).total).toBe(b0 - 2);
    // 升级到口型视频:语音沿用,只收视频费(每秒 4 积分)
    await core.attune.updateUserHost(u.id, h.id, { renderMode: "video" });
    await drain();
    const r = await core.attune.renders(h.id, u.id);
    expect(r.segments.every((s) => s.videoUrl && s.audioUrl)).toBe(true);
    const videoCost = r.segments.reduce((a, s) => a + Math.ceil(((s.audioMs ?? 0) / 1000) * 4), 0);
    expect((await core.ledger.balance(u.id)).total).toBe(b0 - 2 - videoCost);
    // 只改第二段:只重做第二段
    const before = (await core.ledger.balance(u.id)).total;
    await core.attune.updateUserHost(u.id, h.id, { script: [{ text: text100, action: "wave" }, { text: "A brand new second line.", action: "idle" }] });
    const pending = await ctx.db.select().from(attuneRenders).where(eq(attuneRenders.status, "queued"));
    expect(pending.length).toBe(1);
    await drain();
    expect((await core.ledger.balance(u.id)).total).toBeLessThan(before);
  }, 60_000);

  it("积分不够做视频:只出语音、不扣视频费;语音失败自动退还,可重新渲染", async () => {
    await drain();
    const u = await user(100);
    // 把视频单价调到很高,让余额不够
    const rs = await core.settings.get("render");
    await core.settings.set("render", { ...rs, videoCreditsPerSec: 100000 });
    const h = await core.attune.createUserHost(u.id, { name: "Bea", avatarUrl: "/static/avatars/sofia.png", renderMode: "video", script: [{ text: "Hi there, nice to see you.", action: "wave" }, { text: "This one will #ttsfail on purpose.", action: "idle" }] }, "c1");
    const b0 = (await core.ledger.balance(u.id)).total;
    await drain();
    const r = await core.attune.renders(h.id, u.id);
    expect(r.segments[0]).toMatchObject({ status: "done", videoNote: "INSUFFICIENT_CREDITS", videoUrl: null });
    expect(r.segments[0]!.audioUrl).toBeTruthy();
    expect(r.segments[1]).toMatchObject({ status: "failed" });
    expect((await core.ledger.balance(u.id)).total).toBe(b0 - 1); // 只扣了第一段语音 1 积分,失败那段已退
    // 直播间:失败那段没有语音,前端回退到浏览器朗读
    await core.attune.goLive(u.id, h.id);
    const room = await core.attune.room(h.slug, "en", "v");
    expect(room.script[1]!.audioUrl).toBeNull();
    const again = await core.attune.rerender(h.id, { userId: u.id });
    expect(again.requeued).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it("粉丝回复与开场白带合成语音;选'浏览器朗读'的主播不合成、不收费", async () => {
    await drain();
    const [luna] = await ctx.db.select().from(attuneHosts).where(eq(attuneHosts.slug, "luna-live"));
    const greet = await ctx.db.select().from(attuneEvents).where(eq(attuneEvents.hostId, luna!.id));
    expect(greet.find((e) => e.type === "reply")?.audioUrl).toMatch(/\.mp3$/);
    const fan = await user(10);
    await core.attune.postMessage(fan.id, "Tom", luna!.id, "How many credits per dollar?", "m1");
    await ctx.db.update(attuneEvents).set({ createdAt: new Date(Date.now() - 60_000) }).where(eq(attuneEvents.type, "reply"));
    await core.attune.replyTick();
    const replies = (await ctx.db.select().from(attuneEvents).where(eq(attuneEvents.hostId, luna!.id))).filter((e) => e.type === "reply" && e.replyTo);
    expect(replies[0]?.audioUrl).toMatch(/\.mp3$/);
    expect(replies[0]?.audioMs).toBeGreaterThan(500);

    const u = await user(100);
    const h = await core.attune.createUserHost(u.id, { name: "Cy", renderMode: "browser", script: [{ text: "Plain browser voice.", action: "idle" }] }, "c9");
    const b0 = (await core.ledger.balance(u.id)).total;
    await drain();
    expect((await core.ledger.balance(u.id)).total).toBe(b0);
    expect((await core.attune.renders(h.id, u.id)).segments[0]!.status).toBe("browser");
  }, 60_000);
});

describe("口型视频上游失败", () => {
  it("视频上游报错:退还视频积分,语音照常可用", async () => {
    const broken: AvatarVideoProvider = { name: "broken", model: "x", async start() { return "t1"; }, async poll() { return { status: "failed", kind: "blocked", message: "nope" }; } };
    await boot(broken);
    await drain();
    const u = await user(100);
    const h = await core.attune.createUserHost(u.id, { name: "Di", avatarUrl: "/static/avatars/sofia.png", renderMode: "video", script: [{ text: "Hello there friends.", action: "idle" }] }, "c1");
    const b0 = (await core.ledger.balance(u.id)).total;
    await drain();
    const r = await core.attune.renders(h.id, u.id);
    expect(r.segments[0]!.videoNote).toMatch(/VIDEO_BLOCKED/);
    expect(r.segments[0]!.audioUrl).toBeTruthy();
    expect((await core.ledger.balance(u.id)).total).toBe(b0 - 1);
  }, 60_000);
});
