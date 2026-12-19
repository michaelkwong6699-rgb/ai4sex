import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage, mockVideo } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { affiliateProfiles, attuneEvents, attuneHosts, attuneSessions, coinLedger, creditPackages } from "../src/db/schema.js";
import { segmentSeconds, retrieve } from "../src/attune.js";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
let k = 0;
beforeEach(async () => {
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, video: mockVideo, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "attune-test"), mediaBaseUrl: "/media" });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
});
afterEach(async () => { await ctx.close(); });

async function user(paidUsd = 0) {
  const u = await core.accounts.register({ email: `at${++k}@t.io`, password: "password1", ageConfirmed: true, country: "US" });
  if (paidUsd) {
    const [p] = await ctx.db.insert(creditPackages).values({ name: `P${k}`, priceUsdCents: paidUsd * 100, credits: paidUsd * 20, sort: 50 }).returning();
    const { order } = await core.billing.createOrder({ userId: u.id, packageId: p!.id, channel: "web" });
    await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: `e${k}`, orderId: order.id, status: "paid" });
  }
  return u;
}
const hostInput = { name: "Aria", language: "en", personality: "sweet", sceneKey: "studio", script: [{ text: "Hello and welcome!", action: "wave" }], knowledge: [{ title: "Menu", content: "Our signature drink is the Midnight Rose cocktail." }] };

describe("知音 Attune", () => {
  it("官方主播首次启动自动开播;时间轴与知识库工具函数", async () => {
    const live = await core.attune.liveHosts("en");
    expect(live.map((h) => h.slug).sort()).toEqual(["luna-live", "xiaoyu-live"]);
    expect(segmentSeconds({ text: "大家好呀,我是小语,今天也来陪大家聊聊天~", action: "idle" })).toBeGreaterThanOrEqual(4);
    expect(retrieve([{ title: "FAQ", content: "Credits: 20 credits equal 1 dollar.\nCanvas makes videos." }], "how many credits per dollar?")[0]).toContain("20 credits");
  });

  it("只有钻石会员能创建;默认 1 个;后台可调整上限", async () => {
    const poor = await user(50);
    await expect(core.attune.createUserHost(poor.id, hostInput, "c1")).rejects.toMatchObject({ code: "TIER_REQUIRED" });
    const rich = await user(100);
    const h = await core.attune.createUserHost(rich.id, hostInput, "c2");
    expect(h.ownerId).toBe(rich.id);
    await expect(core.attune.createUserHost(rich.id, hostInput, "c3")).rejects.toMatchObject({ code: "HOST_LIMIT" });
    await core.attune.setCreatorLimit(rich.id, 2, "VIP");
    await core.attune.createUserHost(rich.id, hostInput, "c4");
    const s = await core.settings.get("attune");
    await core.settings.set("attune", { ...s, creatorMinTier: "gold" });
    expect((await core.attune.eligibility(poor.id)).tierOk).toBe(true);
  });

  it("开播费:$5/小时 = 100 积分/小时,按 6 分钟 = 10 积分计费;开播即扣第一单位;不足自动下播", async () => {
    const u = await user(100); // 2000 积分
    const h = await core.attune.createUserHost(u.id, hostInput, "c1");
    expect(await core.attune.unitCredits()).toBe(10);
    const before = (await core.ledger.balance(u.id)).total;
    await core.attune.goLive(u.id, h.id);
    expect((await core.ledger.balance(u.id)).total).toBe(before - 10);
    const [s] = await ctx.db.select().from(attuneSessions).where(eq(attuneSessions.hostId, h.id));
    // 模拟过了 13 分钟:应已扣 3 个单位
    await core.attune.billingTick(s!.startedAt.getTime() + 13 * 60_000);
    expect((await core.ledger.balance(u.id)).total).toBe(before - 30);
    // 积分用光 → 自动下播
    const bal = await core.ledger.balance(u.id);
    await core.ledger.adminAdjust(u.id, -bal.purchased, "purchased", "drain", "test", "admin");
    if (bal.reward) await core.ledger.adminAdjust(u.id, -bal.reward, "reward", "drain2", "test", "admin");
    await core.attune.billingTick(s!.startedAt.getTime() + 20 * 60_000);
    const [after] = await ctx.db.select().from(attuneHosts).where(eq(attuneHosts.id, h.id));
    expect(after!.status).toBe("offline");
    const [s2] = await ctx.db.select().from(attuneSessions).where(eq(attuneSessions.id, s!.id));
    expect(s2!.endReason).toBe("insufficient_credits");
  });

  it("打赏:只能用购买积分;不能打赏自己;主播得 70% → coin;冻结后可提现 USDT", async () => {
    const owner = await user(100);
    const h = await core.attune.createUserHost(owner.id, hostInput, "c1");
    await core.attune.goLive(owner.id, h.id);
    const gifts = (await core.attune.libraries()).gifts;
    const diamond = gifts.find((g) => g.emoji === "💎")!; // 100 积分
    const fan = await user(); // 只有 30 赠送积分
    await expect(core.attune.gift(fan.id, "fan", h.id, gifts.find((g) => g.emoji === "🌹")!.id, "g0")).rejects.toMatchObject({ code: "INSUFFICIENT_PURCHASED_CREDITS" });
    await expect(core.attune.gift(owner.id, "me", h.id, diamond.id, "g1")).rejects.toMatchObject({ code: "SELF_GIFT_NOT_ALLOWED" });
    const payer = await user(50); // 1000 购买积分
    for (let i = 0; i < 4; i++) await core.attune.gift(payer.id, "payer", h.id, diamond.id, `g-${i}`);
    await core.attune.gift(payer.id, "payer", h.id, diamond.id, "g-0"); // 重复请求不重复扣
    expect((await core.ledger.balance(payer.id)).purchased).toBe(600);
    let cb = await core.attune.coinBalance(owner.id);
    expect(cb.frozenCoins).toBe(400); // 400 积分 × 70% ÷ 0.7
    await ctx.db.update(coinLedger).set({ availableAt: new Date(Date.now() - 1000) });
    cb = await core.attune.coinBalance(owner.id);
    expect(cb.availableUsdCents).toBe(1400); // 400 coin × $0.035 = $14 = 打赏 $20 × 70%
    // 提现:BEP20 最低 $10 免手续费;TRC20 最低 $20 手续费 $1.5
    await core.affiliate.ensureProfile(owner.id);
    await core.affiliate.setAddress(owner.id, "bep20", "0x" + "b".repeat(40));
    await ctx.db.update(affiliateProfiles).set({ addressUpdatedAt: new Date(Date.now() - 48 * 3600_000) }).where(eq(affiliateProfiles.userId, owner.id));
    await expect(core.attune.withdrawCoins(owner.id, "bep20", 900, "w0")).rejects.toMatchObject({ code: "BELOW_MINIMUM" });
    const w = await core.attune.withdrawCoins(owner.id, "bep20", 1000, "w1");
    expect(w).toMatchObject({ source: "coins", feeCents: 0, netCents: 1000 });
    await expect(core.attune.withdrawCoins(owner.id, "bep20", 1000, "w2")).rejects.toMatchObject({ code: "INSUFFICIENT_COINS" });
    const admin = await core.admin.login("a@a.io", "password1");
    await core.admin.reviewWithdrawal(admin.id, w.id, "rejected", "测试驳回");
    expect((await core.attune.coinBalance(owner.id)).availableUsdCents).toBe(1400);
    const s = await core.settings.get("attune");
    expect(s.coinWithdraw.trc20).toEqual({ minUsdCents: 2000, feeUsdCents: 150 });
  });

  it("粉丝提问 → 主播按知识库回复;打赏优先感谢;发言冷却", async () => {
    const owner = await user(100);
    const h = await core.attune.createUserHost(owner.id, { ...hostInput, replyIntervalSec: 3 }, "c1");
    await core.attune.goLive(owner.id, h.id);
    const fan = await user(10);
    await core.attune.postMessage(fan.id, "Tom", h.id, "What is your signature drink?", "m1");
    await expect(core.attune.postMessage(fan.id, "Tom", h.id, "again", "m2")).rejects.toMatchObject({ code: "TOO_FAST" });
    await ctx.db.delete(attuneEvents).where(eq(attuneEvents.type, "reply")); // 去掉开场白,避免回复间隔
    await core.attune.replyTick();
    const ev = await core.attune.events(h.id, 0, "v1");
    const reply = ev.events.find((e) => e.type === "reply");
    expect(reply!.text).toContain("Midnight Rose");
    const rose = (await core.attune.libraries()).gifts[0]!;
    await core.attune.gift(fan.id, "Tom", h.id, rose.id, "gift-1");
    await ctx.db.update(attuneEvents).set({ createdAt: new Date(Date.now() - 10_000) }).where(eq(attuneEvents.type, "reply"));
    await core.attune.replyTick();
    const ev2 = await core.attune.events(h.id, reply!.seq, "v1");
    expect(ev2.events.find((e) => e.type === "reply")!.text).toContain("Tom");
    expect(ev2.viewers).toBe(1);
  });

  it("后台关闭板块:直播自动停止,前台不显示", async () => {
    const s = await core.settings.get("attune");
    await core.settings.set("attune", { ...s, enabled: false });
    await core.attune.billingTick();
    expect((await core.attune.liveHosts("en")).length).toBe(0);
    const [h] = await ctx.db.select().from(attuneHosts).where(eq(attuneHosts.slug, "luna-live"));
    expect(h!.status).toBe("offline");
  });
});
