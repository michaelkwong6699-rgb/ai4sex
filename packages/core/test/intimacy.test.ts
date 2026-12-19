import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { conversations } from "../src/db/schema.js";

// 亲密度:按互动类型加分、每日上限、每天不互动扣 5%、7 天清零归零、等级改变角色态度
const staticDir = path.resolve(__dirname, "../../../apps/api/static");
const mediaDir = path.join(os.tmpdir(), "intimacy-test");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
let personas: string[] = [];
const spyChat = { ...mockChat, async chat(i: any) { personas.push(i.persona); return mockChat.chat(i); } };
beforeEach(async () => {
  ctx = await freshDb();
  personas = [];
  core = createCore({ db: ctx.db, chat: spyChat, image: mockImage, payments: mockPayments("http://web"), mediaDir, mediaBaseUrl: "/media", staticDir });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
});
afterEach(async () => { await ctx.close(); });

let k = 0;
const DAY = 86400_000;
const user = async (credits = 0) => {
  const u = await core.accounts.register({ email: `int${++k}@t.io`, password: "password1", ageConfirmed: true, country: "US" });
  if (credits) await core.ledger.grantReward(u.id, credits, `g-${u.id}`, "test", 30);
  return u;
};
const luna = async () => (await core.chars.bySlug("luna"))!;
let r = 0;
const say = (uid: string, cid: string) => core.chat.send({ userId: uid, characterId: cid, text: "hi", requestId: `i${++r}`, channel: "web" });
const conv = async (uid: string, cid: string) => (await ctx.db.select().from(conversations).where(and(eq(conversations.userId, uid), eq(conversations.characterId, cid))))[0]!;
const setConv = async (uid: string, cid: string, v: Partial<typeof conversations.$inferInsert>) =>
  ctx.db.update(conversations).set(v).where(and(eq(conversations.userId, uid), eq(conversations.characterId, cid)));
const intimacy = async (uid: string, cid: string, locale = "zh-CN") => (await core.chat.memory(uid, cid, locale)).intimacy!;

describe("亲密度", () => {
  it("默认:5 级(陌生人 / 朋友 / 暧昧 / 恋人 / 灵魂伴侣),文字 +1、语音 +2、照片 +3、视频每 5 秒 +2,每天上限 50,每天不互动扣 5%", async () => {
    const cfg = await core.settings.get("companion_intimacy");
    expect(cfg.levels.map((l) => [l.min, l.name["zh-CN"]])).toEqual([[0, "陌生人"], [20, "朋友"], [80, "暧昧"], [200, "恋人"], [500, "灵魂伴侣"]]);
    expect(cfg.points).toEqual({ text: 1, voice: 2, photo: 3, videoPer5s: 2 });
    expect(cfg).toMatchObject({ enabled: true, dailyCap: 50, decayPctPerDay: 5 });
  });

  it("还没互动:陌生人 0;聊一句 +1,显示离下一级还差多少", async () => {
    const u = await user(); const c = await luna();
    expect(await intimacy(u.id, c.id)).toMatchObject({ value: 0, level: 1, name: "陌生人", emoji: "🤍" });
    await say(u.id, c.id);
    expect(await intimacy(u.id, c.id)).toMatchObject({ value: 1, level: 1, todayGained: 1, next: { name: "朋友", need: 19 } });
    expect((await intimacy(u.id, c.id, "en")).name).toBe("Strangers");
  });

  it("照片 +3、视频 10 秒 +4、听懂的语音 +2", async () => {
    const u = await user(500); const c = await luna();
    await core.chat.photo({ userId: u.id, characterId: c.id, requestId: "p1", channel: "web" });
    expect((await intimacy(u.id, c.id)).value).toBe(3);
    process.env.MOCK_VIDEO_DELAY_MS = "999999";
    await core.chat.video({ userId: u.id, characterId: c.id, model: "wan-2.7", seconds: 5, requestId: "v1", channel: "web" });
    process.env.MOCK_VIDEO_DELAY_MS = "0";
    expect((await intimacy(u.id, c.id)).value).toBe(5);
    await core.chat.voice({ userId: u.id, characterId: c.id, audio: Buffer.from(`MOCKSTT:en:hello there\n${" ".repeat(64)}`), mime: "audio/ogg", requestId: "vo1", channel: "web" });
    expect((await intimacy(u.id, c.id)).value).toBe(7);
    // 听不懂(已退款)不加
    await core.chat.voice({ userId: u.id, characterId: c.id, audio: Buffer.from(`MOCKSTT:xx:blah\n${" ".repeat(64)}`), mime: "audio/ogg", requestId: "vo2", channel: "web" });
    expect((await intimacy(u.id, c.id)).value).toBe(7);
  });

  it("升级:到 20 变成朋友,这一条回复里带升级提示;角色的提示词换成朋友阶段的态度", async () => {
    const u = await user(100); const c = await luna();
    await say(u.id, c.id);
    expect(personas.at(-1)).toContain("stage 1 of 5: Strangers");
    await setConv(u.id, c.id, { intimacy: 19 });
    const res = await say(u.id, c.id);
    expect(res.intimacyUp).toMatchObject({ level: 2, emoji: "💛" });
    expect(core.chat.intimacyLevelName(res.intimacyUp!, "zh-CN")).toBe("朋友");
    expect((await say(u.id, c.id)).intimacyUp).toBeNull();
    expect(personas.at(-1)).toContain("stage 2 of 5: Friends");
    expect(personas.at(-1)).toContain("becoming friends");
  });

  it("每个角色每天最多加 50,第二天重新计算", async () => {
    const u = await user(); const c = await luna();
    await say(u.id, c.id);
    await setConv(u.id, c.id, { intimacy: 100, intimacyToday: 50 });
    await say(u.id, c.id);
    expect(await intimacy(u.id, c.id)).toMatchObject({ value: 100, todayGained: 50 });
    await setConv(u.id, c.id, { intimacyDay: "2000-01-01" });
    await say(u.id, c.id);
    expect(await intimacy(u.id, c.id)).toMatchObject({ value: 101, todayGained: 1 });
  });

  it("每满 1 天不互动扣 5%:恋人 220 → 3 天后 188(降回暧昧);再聊从 188 往上加", async () => {
    const u = await user(); const c = await luna();
    await say(u.id, c.id);
    await setConv(u.id, c.id, { intimacy: 220, lastInteractionAt: new Date(Date.now() - 3 * DAY - 60_000) });
    const it = await intimacy(u.id, c.id);
    expect(it).toMatchObject({ value: 188, name: "暧昧", idleDays: 3, lost: 32 });
    await say(u.id, c.id);
    expect((await intimacy(u.id, c.id)).value).toBe(189);
  });

  it("超过 7 天不互动:记忆清零,亲密度也归零", async () => {
    const u = await user(); const c = await luna();
    await say(u.id, c.id);
    await setConv(u.id, c.id, { intimacy: 600, lastInteractionAt: new Date(Date.now() - 8 * DAY) });
    await core.chat.memoryTick();
    expect(await intimacy(u.id, c.id)).toMatchObject({ value: 0, level: 1, name: "陌生人" });
    expect((await conv(u.id, c.id)).intimacy).toBe(0);
  });

  it("每个角色单独计算", async () => {
    const u = await user(); const c = await luna(); const kai = (await core.chars.bySlug("kai"))!;
    await say(u.id, c.id); await say(u.id, c.id); await say(u.id, kai.id);
    expect((await intimacy(u.id, c.id)).value).toBe(2);
    expect((await intimacy(u.id, kai.id)).value).toBe(1);
  });

  it("后台可改:分值、上限、衰减、等级;关掉后不加分,角色提示词里也没有关系阶段", async () => {
    const u = await user(); const c = await luna();
    const cfg = await core.settings.get("companion_intimacy");
    await core.settings.set("companion_intimacy", { ...cfg, points: { ...cfg.points, text: 5 } });
    await say(u.id, c.id);
    expect((await intimacy(u.id, c.id)).value).toBe(5);
    await core.settings.set("companion_intimacy", { ...cfg, enabled: false });
    await say(u.id, c.id);
    expect((await intimacy(u.id, c.id)).value).toBe(5);
    expect(personas.at(-1)).not.toContain("relationship with this user");
  });

  it("后台统计:按等级分布 + 平均值;用户详情显示每个角色的亲密度", async () => {
    const u = await user(); const c = await luna();
    await say(u.id, c.id);
    await setConv(u.id, c.id, { intimacy: 250 });
    const s = await core.chat.memoryStats();
    expect(s.intimacy.levels.map((l) => l.count)).toEqual([0, 0, 0, 1, 0]);
    expect(s.intimacy.avg).toBe(250);
    const d = await core.admin.userDetail(u.id);
    expect(d.conversations[0]).toMatchObject({ intimacy: 250, intimacyLevel: "❤️ 恋人" });
  });
});
