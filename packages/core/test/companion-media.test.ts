import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { eq } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { creditPackages, holds, messages } from "../src/db/schema.js";

process.env.MOCK_VIDEO_DELAY_MS = "0";
const staticDir = path.resolve(__dirname, "../../../apps/api/static");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
beforeEach(async () => {
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "cm-test"), mediaBaseUrl: "/media", staticDir });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
});
afterEach(async () => { await ctx.close(); });

let k = 0;
async function user(paidUsd = 0) {
  const u = await core.accounts.register({ email: `m${++k}@t.io`, password: "password1", ageConfirmed: true, country: "US" });
  if (paidUsd) {
    const [p] = await ctx.db.insert(creditPackages).values({ name: `P${k}`, priceUsdCents: paidUsd * 100, credits: paidUsd * 20, sort: 50 }).returning();
    const { order } = await core.billing.createOrder({ userId: u.id, packageId: p!.id, channel: "web" });
    await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: `e${k}`, orderId: order.id, status: "paid" });
  }
  return u;
}
const luna = async () => (await core.chars.bySlug("luna"))!;
const bal = async (id: string) => (await core.ledger.balance(id)).total;
const voiceBuf = (lang: string, text: string) => Buffer.from(`MOCKSTT:${lang}:${text}\n${" ".repeat(64)}`, "utf8");
const cfg = () => core.settings.get("companion_media");
const exists = (url: string) => fs.existsSync(path.join(os.tmpdir(), "cm-test", path.basename(url)));

describe("大众情人:语音聊天", () => {
  it("选项:语音价格与支持语言、3 个照片模型、4 个视频模型、免费会员视频最长 5 秒", async () => {
    const u = await user();
    const o = await core.chat.options(u.id);
    expect(o.voice).toMatchObject({ enabled: true, inputCredits: 1, replyCredits: 2, maxInputSeconds: 60 });
    expect(o.voice.languages).toEqual(["en", "es", "ar", "hi", "ja", "ko", "zh", "yue"]);
    expect(o.imageModels.map((m) => m.key)).toEqual(["seedream", "gpt-image", "grok"]);
    expect(o.videoModels.map((m) => m.key)).toEqual(["minimax-h3", "wan-2.7", "wan-3.0", "seedance-2.5"]);
    expect(o.durations).toEqual([5, 10, 15, 20, 30]);
    expect(o.tier).toMatchObject({ key: "free", maxSeconds: 5 });
  });

  it("文字聊天选「语音回复」:角色回复带语音,另收语音费;打开常用开关后不用每次选", async () => {
    const u = await user(); const c = await luna();
    const before = await bal(u.id);
    const r = await core.chat.send({ userId: u.id, characterId: c.id, text: "hi", requestId: "v1", channel: "web", voice: true });
    expect(r.audioUrl).toMatch(/^\/media\/.+\.mp3$/);
    expect(exists(r.audioUrl!)).toBe(true);
    expect((r.message.meta as any).audioUrl).toBe(r.audioUrl);
    expect(before - (await bal(u.id))).toBe(1 + 2);
    const plain = await core.chat.send({ userId: u.id, characterId: c.id, text: "hi again", requestId: "v2", channel: "web" });
    expect(plain.audioUrl).toBeNull();
    await core.chat.setVoiceReply(u.id, true);
    const auto = await core.chat.send({ userId: u.id, characterId: c.id, text: "and again", requestId: "v3", channel: "web" });
    expect(auto.audioUrl).toBeTruthy();
  });

  it("余额不够付语音时:不扣文字费也不出语音,直接提示充值", async () => {
    const u = await user(); const c = await luna();
    const before = await bal(u.id);
    // mock TTS:文字里带 #ttsfail 会失败;mock 聊天会把知识库 / 固定句子返回,所以直接测 speak 的失败路径:用户发 #ttsfail 不影响回复内容,这里改用超长余额不足场景
    await core.settings.set("companion_media", { ...(await cfg()), voice: { ...(await cfg()).voice, replyCredits: 9999 } });
    const r = await core.chat.send({ userId: u.id, characterId: c.id, text: "hello", requestId: "vf1", channel: "web", voice: false });
    expect(r.audioUrl).toBeNull();
    await expect(core.chat.send({ userId: u.id, characterId: c.id, text: "hello", requestId: "vf2", channel: "web", voice: true })).rejects.toThrow("INSUFFICIENT_CREDITS");
    expect(before - (await bal(u.id))).toBe(1); // 只扣了第一条文字
  });

  it("用户发语音(普通话):识别成文字,角色用中文文字 + 语音回复;扣 识别 1 + 聊天 1 + 语音 2", async () => {
    const u = await user(); const c = await luna();
    const before = await bal(u.id);
    const r = await core.chat.voice({ userId: u.id, characterId: c.id, audio: voiceBuf("zh", "你今天在干什么"), mime: "audio/webm", requestId: "s1", channel: "web" });
    expect(r.understood).toBe(true);
    expect(r.userMessage).toMatchObject({ kind: "voice", content: "你今天在干什么" });
    expect((r.userMessage.meta as any).lang).toBe("zh");
    expect(exists(r.userMessage.mediaUrl!)).toBe(true);
    expect(r.message.content).toMatch(/[一-鿿]/); // 中文回复
    expect(r.audioUrl).toBeTruthy();
    expect(before - (await bal(u.id))).toBe(1 + 1 + 2);
  });

  it("粤语也能听懂", async () => {
    const u = await user(); const c = await luna();
    const r = await core.chat.voice({ userId: u.id, characterId: c.id, audio: voiceBuf("cantonese", "你今日做咗乜嘢"), mime: "audio/ogg", requestId: "s2", channel: "telegram" });
    expect(r.understood).toBe(true);
    expect((r.userMessage.meta as any).lang).toBe("yue");
  });

  it("听不懂的语言 / 方言:角色用英语文字 + 语音说听不懂、请用支持的语言;识别费退还,不扣聊天费", async () => {
    const u = await user(); const c = await luna();
    const before = await bal(u.id);
    const r = await core.chat.voice({ userId: u.id, characterId: c.id, audio: voiceBuf("de", "Hallo, wie geht's"), mime: "audio/webm", requestId: "s3", channel: "web" });
    expect(r.understood).toBe(false);
    expect(r.message.content).toContain("couldn't understand");
    expect(r.message.content).toContain("Cantonese");
    expect(r.audioUrl).toBeTruthy();
    expect(await bal(u.id)).toBe(before);
    const [h] = await ctx.db.select().from(holds).where(eq(holds.requestId, "s3:stt"));
    expect(h!.status).toBe("refunded");
    // 什么都没识别出来(噪音)也一样
    const r2 = await core.chat.voice({ userId: u.id, characterId: c.id, audio: voiceBuf("en", ""), mime: "audio/webm", requestId: "s4", channel: "web" });
    expect(r2.understood).toBe(false);
  });

  it("语音识别上游失败:退还,提示失败,不留消息;超过 60 秒拒绝", async () => {
    const u = await user(); const c = await luna();
    const before = await bal(u.id);
    await expect(core.chat.voice({ userId: u.id, characterId: c.id, audio: voiceBuf("en", "x #fail"), mime: "audio/webm", requestId: "s5", channel: "web" })).rejects.toThrow("UPSTREAM_ERROR");
    expect(await bal(u.id)).toBe(before);
    const long = path.join(os.tmpdir(), "cm-long.mp3");
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=300:duration=63", "-b:a", "16k", long]);
    await expect(core.chat.voice({ userId: u.id, characterId: c.id, audio: fs.readFileSync(long), mime: "audio/mpeg", requestId: "s6", channel: "web" })).rejects.toThrow("VOICE_TOO_LONG");
    expect(await bal(u.id)).toBe(before);
  });
});

describe("大众情人:照片和视频", () => {
  it("照片按所选模型收费(GPT Image 15 / Seedream 6),不传模型用第一个;停用的模型不能用", async () => {
    const u = await user(5); const c = await luna();
    const before = await bal(u.id);
    const r = await core.chat.photo({ userId: u.id, characterId: c.id, requestId: "p1", channel: "web", model: "gpt-image", prompt: "in a red dress at the beach" });
    expect(r.price).toBe(15);
    expect((r.message.meta as any).model).toBe("gpt-image");
    const d = await core.chat.photo({ userId: u.id, characterId: c.id, requestId: "p2", channel: "web" });
    expect(d.price).toBe(6);
    expect(before - (await bal(u.id))).toBe(21);
    const c2 = await cfg();
    await core.settings.set("companion_media", { ...c2, imageModels: c2.imageModels.map((m) => (m.key === "grok" ? { ...m, enabled: false } : m)) });
    await expect(core.chat.photo({ userId: u.id, characterId: c.id, requestId: "p3", channel: "web", model: "grok" })).rejects.toThrow("MODEL_NOT_AVAILABLE");
  });

  it("视频:时长按会员等级限制(免费 5 秒),先预扣,后台生成完成后确认并出现视频", async () => {
    const u = await user(); const c = await luna();
    await expect(core.chat.video({ userId: u.id, characterId: c.id, model: "wan-2.7", seconds: 10, requestId: "vd0", channel: "web" })).rejects.toThrow("DURATION_LOCKED");
    const before = await bal(u.id);
    const r = await core.chat.video({ userId: u.id, characterId: c.id, model: "wan-2.7", seconds: 5, prompt: "waves at the camera", requestId: "vd1", channel: "web" });
    expect(r.price).toBe(20);
    expect(r.message.status).toBe("pending");
    expect(before - (await bal(u.id))).toBe(20);
    const again = await core.chat.video({ userId: u.id, characterId: c.id, model: "wan-2.7", seconds: 5, requestId: "vd1", channel: "web" });
    expect(again.message.id).toBe(r.message.id); // 同一请求号不会重复扣费
    expect(before - (await bal(u.id))).toBe(20);
    await core.chat.videoTick(); // 开始生成
    const done = await core.chat.videoTick(); // 生成完成
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ ok: true, userId: u.id });
    const m = await core.chat.messageById(u.id, r.message.id);
    expect(m.status).toBe("done");
    expect(m.mediaUrl).toMatch(/\.mp4$/);
    const [h] = await ctx.db.select().from(holds).where(eq(holds.requestId, "vd1"));
    expect(h!.status).toBe("confirmed");
  });

  it("钻石会员可以生成 30 秒(Seedance 2.5),但 Wan 2.7 最长 15 秒;失败自动退还", async () => {
    const u = await user(100); const c = await luna();
    expect((await core.chat.options(u.id)).tier).toMatchObject({ key: "diamond", maxSeconds: 30 });
    const ok = await core.chat.video({ userId: u.id, characterId: c.id, model: "seedance-2.5", seconds: 30, requestId: "vd2", channel: "web" });
    expect(ok.price).toBe(360);
    await expect(core.chat.video({ userId: u.id, characterId: c.id, model: "wan-2.7", seconds: 30, requestId: "vd3", channel: "web" })).rejects.toThrow("DURATION_NOT_SUPPORTED");
    const before = await bal(u.id);
    const bad = await core.chat.video({ userId: u.id, characterId: c.id, model: "minimax-h3", seconds: 5, prompt: "#fail", requestId: "vd4", channel: "telegram" });
    await core.chat.videoTick(); const out = await core.chat.videoTick();
    expect(out.find((x) => x.message.id === bad.message.id)).toMatchObject({ ok: false });
    expect((await core.chat.messageById(u.id, bad.message.id)).status).toBe("failed");
    expect(await bal(u.id)).toBe(before); // vd4 退还
    // 别人看不到这条消息
    const other = await user();
    await expect(core.chat.messageById(other.id, ok.message.id)).rejects.toThrow("NOT_FOUND");
    expect((await ctx.db.select().from(messages).where(eq(messages.id, ok.message.id)))[0]!.status).toBe("done");
  });
});
