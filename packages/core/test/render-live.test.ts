import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage, mockVideo } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { attuneRenders, creditPackages } from "../src/db/schema.js";

/** 正式网站还没接真实的语音 / 口型视频时,不能把占位的「哼声」当成主播的声音,更不能收费 */
let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
beforeEach(async () => { ctx = await freshDb(); });
afterEach(async () => { await ctx.close(); });

async function boot(renderLive: { voice: boolean; video: boolean }) {
  core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, video: mockVideo, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "render-live-test"), mediaBaseUrl: "/media", staticDir: path.resolve("../../apps/api/static"), renderLive });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
  const u = await core.accounts.register({ email: "live@t.io", password: "password1", ageConfirmed: true, country: "US" });
  const [p] = await ctx.db.insert(creditPackages).values({ name: "P", priceUsdCents: 10_000, credits: 2000, sort: 50 }).returning();
  const { order } = await core.billing.createOrder({ userId: u.id, packageId: p!.id, channel: "web" });
  await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: "e1", orderId: order.id, status: "paid" });
  const host = await core.attune.createUserHost(u.id, { name: "Aria", avatarUrl: "/static/avatars/sofia.png", renderMode: "video", script: [{ text: "Hello and welcome to my room tonight.", action: "wave" }] }, "n1");
  return { uid: u.id, host };
}
const total = async (id: string) => (await core.ledger.balance(id)).total;

describe("还没接真实的语音 / 口型视频", () => {
  it("没有真语音:改用浏览器朗读,不生成假声音,不收用户的积分", async () => {
    const { uid, host } = await boot({ voice: false, video: false });
    expect(await core.attune.renderQuote(uid, {}, host.id)).toMatchObject({ mode: "browser", totalCredits: 0 });
    const before = await total(uid);
    // 以前已经排上队的,也不再处理
    await ctx.db.insert(attuneRenders).values({ cacheKey: "old", hostId: host.id, ownerId: uid, text: "Old line", language: "en", voiceId: "", avatarUrl: host.avatarUrl, wantVideo: true });
    await core.render.tick();
    expect((await ctx.db.select().from(attuneRenders)).every((r) => !r.audioUrl && !r.videoUrl)).toBe(true);
    expect(await total(uid)).toBe(before);
    const room = await core.attune.room("xiaoyu-live", "zh-CN", "v1");
    expect(room.script.every((s) => !s.audioUrl && !s.videoUrl)).toBe(true);
  }, 60_000);

  it("只有真语音、没有口型视频:出语音,不出占位视频,视频不收费", async () => {
    const { uid, host } = await boot({ voice: true, video: false });
    expect(await core.attune.renderQuote(uid, {}, host.id)).toMatchObject({ mode: "tts", videoCredits: 0 });
    for (let i = 0; i < 30 && (await ctx.db.select().from(attuneRenders).where(eq(attuneRenders.status, "queued"))).length; i++) await core.render.tick();
    const room = await core.attune.room("luna-live", "en", "v1");
    expect(room.script.every((s) => s.audioUrl && !s.videoUrl)).toBe(true);
  }, 60_000);
});
