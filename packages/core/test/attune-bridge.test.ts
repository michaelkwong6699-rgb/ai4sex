import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { and, eq, like } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage, mockVideo } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { coinLedger, creditPackages, holds } from "../src/db/schema.js";
import { BridgeError, signToken, verifyToken } from "../src/attune-bridge.js";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
let k = 0;
beforeEach(async () => {
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, video: mockVideo, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "bridge-test"), mediaBaseUrl: "/media" });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
});
afterEach(async () => { await ctx.close(); });

async function user(paidUsd = 0) {
  const u = await core.accounts.register({ email: `br${++k}@t.io`, password: "password1", ageConfirmed: true, country: "US" });
  if (paidUsd) {
    const [p] = await ctx.db.insert(creditPackages).values({ name: `P${k}`, priceUsdCents: paidUsd * 100, credits: paidUsd * 20, sort: 50 }).returning();
    const { order } = await core.billing.createOrder({ userId: u.id, packageId: p!.id, channel: "web" });
    await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: `e${k}`, orderId: order.id, status: "paid" });
  }
  return u;
}
const bal = async (id: string) => (await core.ledger.balance(id)).total;
const B = () => core.attuneBridge;

describe("知音嵌入版桥接", () => {
  it("单点登录令牌:签名校验、过期", () => {
    const t = signToken({ uid: "u1", role: "member" }, "s1");
    expect(verifyToken(t, "s1")).toMatchObject({ uid: "u1", role: "member" });
    expect(verifyToken(t, "s2")).toBeNull();
    expect(verifyToken(signToken({ uid: "u1" }, "s1", -1), "s1")).toBeNull();
  });

  it("会员等级决定能用哪些知音功能(后台可设)", async () => {
    const free = await user();
    const diamond = await user(100);
    expect((await B().access(free.id)).features).toEqual({ live: false, create: false, director: false, output: false, widget: false });
    expect((await B().access(diamond.id)).features).toEqual({ live: true, create: true, director: true, output: true, widget: true });
    const e = await core.settings.get("attune_embed");
    await core.settings.set("attune_embed", { ...e, features: { ...e.features, create: "free", widget: "off" } });
    const f2 = (await B().access(free.id)).features;
    expect(f2.create).toBe(true);
    expect((await B().access(diamond.id)).features.widget).toBe(false);
    expect((await B().access(diamond.id)).limits.hosts).toBe(1);
  });

  it("知音扣费记到本站账本:预扣 → 失败原路退回;自动确认后再失败也能退回;重复请求只扣一次", async () => {
    const u = await user(10); // 200 积分 + 赠送
    const b0 = await bal(u.id);
    expect(await B().ledgerOp({ userId: u.id, delta: -20, reason: "video_job", idem: "job:1" })).toMatchObject({ ok: true, charged: 20 });
    expect(await B().ledgerOp({ userId: u.id, delta: -20, reason: "video_job", idem: "job:1" })).toMatchObject({ ok: true });
    expect(await bal(u.id)).toBe(b0 - 20);
    await B().ledgerOp({ userId: u.id, delta: 20, reason: "refund", idem: "refund:job:1" });
    expect(await bal(u.id)).toBe(b0);
    // 自动确认之后再退
    await B().ledgerOp({ userId: u.id, delta: -6, reason: "pose", idem: "pose:9:clay" });
    expect(await B().autoConfirm(Date.now() + 3 * 3600_000)).toBe(1);
    const [h] = await ctx.db.select().from(holds).where(eq(holds.requestId, "attune:pose:9:clay"));
    expect(h!.status).toBe("confirmed");
    await B().ledgerOp({ userId: u.id, delta: 6, reason: "refund", idem: "refund:pose:9:clay" });
    expect(await bal(u.id)).toBe(b0);
    // 余额不足
    await expect(B().ledgerOp({ userId: u.id, delta: -100000, reason: "director_shot", idem: "job:2" })).rejects.toBeInstanceOf(BridgeError);
    // 本站负责的类型被忽略(注册赠送、充值卡、知音后台调账)
    expect(await B().ledgerOp({ userId: u.id, delta: 100, reason: "signup_bonus", idem: "signup:1" })).toMatchObject({ ignored: "signup_bonus" });
    expect(await B().ledgerOp({ userId: u.id, delta: 999, reason: "admin_adjust" })).toMatchObject({ ignored: "admin_adjust" });
    expect(await bal(u.id)).toBe(b0);
  });

  it("开播按本站规则:每 6 分钟收一个单位($5/小时 = 10 积分),其余分钟不收", async () => {
    const u = await user(10);
    const b0 = await bal(u.id);
    for (let m = 0; m < 13; m++) await B().ledgerOp({ userId: u.id, delta: -10, reason: "live_minute", idem: `live:r1:1700:${m}` });
    expect(await bal(u.id)).toBe(b0 - 30); // 第 0、6、12 分钟各一个单位
    const rows = await ctx.db.select().from(holds).where(like(holds.requestId, "attune:live:r1:%"));
    expect(rows.every((r) => r.status === "confirmed" && r.feature === "attune_live_minute")).toBe(true);
    // 改价:$10/小时 → 每单位 20 积分
    const a = await core.settings.get("attune");
    await core.settings.set("attune", { ...a, pricePerHourUsdCents: 1000 });
    expect((await B().publicSettings()).liveUnitCredits).toBe(20);
  });

  it("打赏:只能用购买积分、不能打赏自己、平台抽 30%、余下按 1 coin = 0.7 积分记给主播(冻结)", async () => {
    const host = await user(100);
    const fan = await user(10); // 200 购买 + 注册赠送
    const freeFan = await user(); // 只有赠送积分
    const r = await B().gift({ fromUserId: fan.id, toUserId: host.id, credits: 100, giftName: "🚀 Rocket", roomId: "r1", idem: "gift-0001" });
    expect(r.coinsMilli).toBe(100_000); // 100 积分 × 70% ÷ 0.7 = 100 coin
    const [c] = await ctx.db.select().from(coinLedger).where(and(eq(coinLedger.userId, host.id), eq(coinLedger.type, "gift_income")));
    expect(c!.availableAt.getTime()).toBeGreaterThan(Date.now() + 6 * 86400_000);
    await expect(B().gift({ fromUserId: freeFan.id, toUserId: host.id, credits: 10, giftName: "🌹", roomId: "r1", idem: "gift-0002" })).rejects.toMatchObject({ code: "INSUFFICIENT_PURCHASED_CREDITS" });
    await expect(B().gift({ fromUserId: host.id, toUserId: host.id, credits: 10, giftName: "🌹", roomId: "r1", idem: "gift-0003" })).rejects.toMatchObject({ code: "SELF_GIFT_NOT_ALLOWED" });
    // 官方主播(没有本站主人):扣观众积分,不产生 coin
    const b0 = await bal(fan.id);
    expect((await B().gift({ fromUserId: fan.id, toUserId: null, credits: 10, giftName: "🌹", roomId: "official", idem: "gift-0004" })).coinsMilli).toBe(0);
    expect(await bal(fan.id)).toBe(b0 - 10);
  });

  it("重复提交:只扣一次,并说明是新扣、之前已成功,还是已经退过", async () => {
    const u = await user(10);
    const b0 = await bal(u.id);
    const charge = (idem: string, delta = -20) => B().ledgerOp({ userId: u.id, delta, reason: "video_job", idem });
    expect(await charge("job:r1")).toEqual({ ok: true, charged: 20, replayed: false, status: "held" });
    expect(await charge("job:r1")).toEqual({ ok: true, charged: 20, replayed: true, status: "held" });
    await B().autoConfirm(Date.now() + 3 * 3600_000);
    expect(await charge("job:r1")).toMatchObject({ replayed: true, status: "confirmed" });
    expect(await charge("job:r1", -21)).toEqual({ ok: false, duplicate: true }); // 同一个号、不同金额 = 冲突
    await B().ledgerOp({ userId: u.id, delta: 20, reason: "refund", idem: "refund:job:r1" });
    expect(await charge("job:r1")).toMatchObject({ replayed: true, status: "refunded" }); // 没有再扣,知音不能当成已付款
    expect(await bal(u.id)).toBe(b0);
  });

  it("开播费退回后重放同一分钟:不报错,说明已退", async () => {
    const u = await user(10);
    const minute = () => B().ledgerOp({ userId: u.id, delta: -10, reason: "live_minute", idem: "live:r9:1700:0" });
    expect(await minute()).toMatchObject({ replayed: false, status: "confirmed" });
    expect(await minute()).toMatchObject({ replayed: true, status: "confirmed" });
    await B().ledgerOp({ userId: u.id, delta: 10, reason: "refund", idem: "refund:live:r9:1700:u0" });
    expect(await minute()).toMatchObject({ replayed: true, status: "refunded" });
  });

  it("打赏重放:只扣一次,并标明是重放", async () => {
    const fan = await user(10);
    const b0 = await bal(fan.id);
    const gift = () => B().gift({ fromUserId: fan.id, toUserId: null, credits: 10, giftName: "🌹", roomId: "r1", idem: "gift-again-1" });
    expect(await gift()).toMatchObject({ ok: true, replayed: false });
    expect(await gift()).toMatchObject({ ok: true, replayed: true });
    expect(await bal(fan.id)).toBe(b0 - 10);
  });
});
