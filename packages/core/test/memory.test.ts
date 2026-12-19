import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { conversations, messages, users } from "../src/db/schema.js";

// 角色互动记忆:默认 7 天没有付费互动 → 双向清零,感情从零开始
const staticDir = path.resolve(__dirname, "../../../apps/api/static");
const mediaDir = path.join(os.tmpdir(), "memory-test");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
beforeEach(async () => {
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, payments: mockPayments("http://web"), mediaDir, mediaBaseUrl: "/media", staticDir });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
});
afterEach(async () => { await ctx.close(); });

let k = 0;
const DAY = 86400_000;
const user = () => core.accounts.register({ email: `mem${++k}@t.io`, password: "password1", ageConfirmed: true, country: "US" });
const char = async (slug = "luna") => (await core.chars.bySlug(slug))!;
const convOf = async (uid: string, cid: string) => (await ctx.db.select().from(conversations).where(and(eq(conversations.userId, uid), eq(conversations.characterId, cid))))[0]!;
/** 把这段关系的最后一次互动拨回 days 天前 */
const ageBy = async (uid: string, cid: string, days: number) => {
  const c = await convOf(uid, cid);
  await ctx.db.update(conversations).set({ lastInteractionAt: new Date(Date.now() - days * DAY), memorySince: new Date(Date.now() - (days + 3) * DAY) }).where(eq(conversations.id, c.id));
};
const say = (uid: string, cid: string, text: string, rid: string) => core.chat.send({ userId: uid, characterId: cid, text, requestId: rid, channel: "web" });

describe("角色互动记忆", () => {
  it("默认设置:开启、保留 7 天、提前 24 小时提醒、归档 30 天", async () => {
    expect(await core.settings.get("companion_memory")).toEqual({ enabled: true, retentionDays: 7, remindHoursBefore: 24, archiveDays: 30 });
  });

  it("付费聊天开始计时:显示还剩 7 天、在一起第 1 天", async () => {
    const u = await user(); const c = await char();
    expect((await core.chat.memory(u.id, c.id)).expiresAt).toBeNull(); // 还没互动过
    await say(u.id, c.id, "hi", "m1");
    const m = await core.chat.memory(u.id, c.id);
    expect(m.daysTogether).toBe(1);
    expect(m.expiresAt!.getTime() - Date.now()).toBeGreaterThan(7 * DAY - 60_000);
    expect(m.expiresAt!.getTime() - Date.now()).toBeLessThanOrEqual(7 * DAY);
  });

  it("6 天没聊还记得;再聊一次重新算 7 天,在一起的天数不断", async () => {
    const u = await user(); const c = await char();
    await say(u.id, c.id, "hi", "a1");
    await ageBy(u.id, c.id, 6);
    const r = await say(u.id, c.id, "still there?", "a2");
    expect(r.memoryReset).toBe(false);
    expect(await core.chat.history(u.id, c.id)).toHaveLength(4);
    const m = await core.chat.memory(u.id, c.id);
    expect(m.daysTogether).toBe(10); // 6 + 3 天前开始 + 今天
    expect(m.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 7 * DAY - 60_000);
  });

  it("超过 7 天没互动:双向清零 —— 用户看不到旧聊天,角色也不再记得,感情从第 1 天重新开始", async () => {
    const u = await user(); const c = await char();
    await say(u.id, c.id, "my dog is called Kuma", "b1");
    await ageBy(u.id, c.id, 8);
    // 打开聊天页时就已经清零
    expect(await core.chat.history(u.id, c.id)).toHaveLength(0);
    const m = await core.chat.memory(u.id, c.id);
    expect(m).toMatchObject({ expiresAt: null, daysTogether: 0, resetCount: 1 });
    expect(m.resetAt).toBeTruthy();
    // 旧消息只是归档(后台保留 30 天),没有删除
    const conv = await convOf(u.id, c.id);
    const all = await ctx.db.select().from(messages).where(eq(messages.conversationId, conv.id));
    expect(all).toHaveLength(2);
    expect(all.every((x) => x.archivedAt)).toBe(true);
    // 重新聊:角色拿到的历史是空的(不记得 Kuma)
    let seen: unknown[] = [];
    const spy = { ...mockChat, async chat(i: any) { seen = i.history; return mockChat.chat(i); } };
    const core2 = createCore({ db: ctx.db, chat: spy, image: mockImage, payments: mockPayments("http://web"), mediaDir, mediaBaseUrl: "/media", staticDir });
    await core2.chat.send({ userId: u.id, characterId: c.id, text: "do you remember my dog?", requestId: "b2", channel: "web" });
    expect(seen).toEqual([]);
    expect((await core.chat.memory(u.id, c.id)).daysTogether).toBe(1);
  });

  it("发消息那一刻才发现过期:这一条照常回复,并告诉前台刚清零过", async () => {
    const u = await user(); const c = await char();
    await say(u.id, c.id, "hi", "c1");
    await ageBy(u.id, c.id, 9);
    const r = await say(u.id, c.id, "hello again", "c2");
    expect(r.memoryReset).toBe(true);
    expect(await core.chat.history(u.id, c.id)).toHaveLength(2);
  });

  it("每个角色单独计算:和 Luna 清零不影响 Kai", async () => {
    const u = await user(); const luna = await char("luna"); const kai = await char("kai");
    await say(u.id, luna.id, "hi luna", "d1"); await say(u.id, kai.id, "hi kai", "d2");
    await ageBy(u.id, luna.id, 8); await ageBy(u.id, kai.id, 2);
    const t = await core.chat.memoryTick();
    expect(t.reset).toBe(1);
    expect(await core.chat.history(u.id, luna.id)).toHaveLength(0);
    expect(await core.chat.history(u.id, kai.id)).toHaveLength(2);
    expect((await core.chat.memories(u.id)).map((m) => m.slug)).toEqual(["kai"]);
  });

  it("后台任务:到期前 24 小时提醒一次(Telegram 用户才有 telegramId),不重复提醒;再互动后可以再提醒", async () => {
    const u = await user(); const c = await char();
    await ctx.db.update(users).set({ telegramId: 777001 }).where(eq(users.id, u.id));
    await say(u.id, c.id, "hi", "e1");
    await ageBy(u.id, c.id, 5);
    expect((await core.chat.memoryTick()).reminders).toHaveLength(0); // 还剩 2 天,不提醒
    await ageBy(u.id, c.id, 6.5);
    let t = await core.chat.memoryTick();
    expect(t.reminders).toHaveLength(1);
    expect(t.reminders[0]).toMatchObject({ userId: u.id, telegramId: 777001, characterName: "Luna", slug: "luna" });
    expect(t.reminders[0]!.expiresAt.getTime() - Date.now()).toBeLessThan(DAY);
    expect((await core.chat.memoryTick()).reminders).toHaveLength(0); // 只提醒一次
    await say(u.id, c.id, "I'm back", "e2");
    await ageBy(u.id, c.id, 6.5);
    t = await core.chat.memoryTick();
    expect(t.reminders).toHaveLength(1);
  });

  it("没有付费的互动不续命:听不懂的语音(已退款)不算", async () => {
    const u = await user(); const c = await char();
    await say(u.id, c.id, "hi", "f1");
    await ageBy(u.id, c.id, 6.9);
    const before = (await convOf(u.id, c.id)).lastInteractionAt!.getTime();
    await core.chat.voice({ userId: u.id, characterId: c.id, audio: Buffer.from(`MOCKSTT:xx:blah\n${" ".repeat(64)}`), mime: "audio/ogg", requestId: "f2", channel: "web" });
    expect((await convOf(u.id, c.id)).lastInteractionAt!.getTime()).toBe(before);
  });

  it("要照片也算一次付费互动", async () => {
    const u = await user(); const c = await char();
    await say(u.id, c.id, "hi", "g1");
    await ageBy(u.id, c.id, 6.9);
    await core.chat.photo({ userId: u.id, characterId: c.id, requestId: "g2", channel: "web" });
    expect((await core.chat.memory(u.id, c.id)).expiresAt!.getTime()).toBeGreaterThan(Date.now() + 7 * DAY - 60_000);
  });

  it("保留天数后台可改:改成 3 天后,4 天没聊就清零", async () => {
    const u = await user(); const c = await char();
    await say(u.id, c.id, "hi", "h1");
    await ageBy(u.id, c.id, 4);
    expect(await core.chat.history(u.id, c.id)).toHaveLength(2);
    await core.settings.set("companion_memory", { enabled: true, retentionDays: 3, remindHoursBefore: 24, archiveDays: 30 });
    expect(await core.chat.history(u.id, c.id)).toHaveLength(0);
  });

  it("关掉后记忆永久保留", async () => {
    const u = await user(); const c = await char();
    await say(u.id, c.id, "hi", "i1");
    await core.settings.set("companion_memory", { enabled: false, retentionDays: 7, remindHoursBefore: 24, archiveDays: 30 });
    await ageBy(u.id, c.id, 60);
    expect((await core.chat.memoryTick()).reset).toBe(0);
    expect(await core.chat.history(u.id, c.id)).toHaveLength(2);
    expect((await core.chat.memory(u.id, c.id)).expiresAt).toBeNull();
  });

  it("归档满 30 天后连同照片文件一起删除;归档天数设 0 = 清零时立即删除", async () => {
    const u = await user(); const c = await char();
    const p = await core.chat.photo({ userId: u.id, characterId: c.id, requestId: "j1", channel: "web" });
    const file = path.join(mediaDir, path.basename(p.message.mediaUrl!));
    expect(fs.existsSync(file)).toBe(true);
    await ageBy(u.id, c.id, 8);
    await core.chat.memoryTick();
    const conv = await convOf(u.id, c.id);
    await ctx.db.update(messages).set({ archivedAt: new Date(Date.now() - 31 * DAY) }).where(eq(messages.conversationId, conv.id));
    expect((await core.chat.memoryTick()).purged).toBe(1);
    expect(await ctx.db.select().from(messages).where(eq(messages.conversationId, conv.id))).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 50));
    expect(fs.existsSync(file)).toBe(false);
    // 立即删除
    await core.settings.set("companion_memory", { enabled: true, retentionDays: 7, remindHoursBefore: 24, archiveDays: 0 });
    const u2 = await user();
    await say(u2.id, c.id, "hi", "j2");
    await ageBy(u2.id, c.id, 8);
    await core.chat.memoryTick();
    expect(await ctx.db.select().from(messages).where(eq(messages.conversationId, (await convOf(u2.id, c.id)).id))).toHaveLength(0);
  });

  it("视频还在生成时先不清零,生成完再说", async () => {
    process.env.MOCK_VIDEO_DELAY_MS = "999999";
    const u = await user(); const c = await char();
    await core.ledger.grantReward(u.id, 500, `vid-${u.id}`, "test", 30);
    await core.chat.video({ userId: u.id, characterId: c.id, model: "wan-2.7", seconds: 5, requestId: "k1", channel: "web" });
    await ageBy(u.id, c.id, 8);
    expect((await core.chat.memoryTick()).reset).toBe(0);
    expect(await core.chat.history(u.id, c.id)).toHaveLength(1);
    process.env.MOCK_VIDEO_DELAY_MS = "0";
  });

  it("后台:统计 + 客服手动清零", async () => {
    const u = await user(); const c = await char();
    await say(u.id, c.id, "hi", "l1");
    let s = await core.chat.memoryStats();
    expect(s.active).toBe(1);
    expect((await core.chat.adminResetMemory(u.id, c.id)).ok).toBe(true);
    expect(await core.chat.history(u.id, c.id)).toHaveLength(0);
    s = await core.chat.memoryStats();
    expect(s).toMatchObject({ active: 0, reset7d: 1, resetTotal: 1, archivedMessages: 2 });
  });
});
