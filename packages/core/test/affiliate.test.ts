import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { affiliateLedger, affiliateProfiles, commissions, creditPackages } from "../src/db/schema.js";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
let n = 0;
beforeEach(async () => {
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "aff-test"), mediaBaseUrl: "/media" });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
  // 测试用积分包:$100 = 2000 积分(无赠送)
  await ctx.db.insert(creditPackages).values({ name: "T100", priceUsdCents: 10000, credits: 2000, bonusCredits: 0, sort: 99 });
  await ctx.db.insert(creditPackages).values({ name: "T50", priceUsdCents: 5000, credits: 1000, bonusCredits: 0, sort: 98 });
});
afterEach(async () => { await ctx.close(); });

async function user(ref?: string, ip = `10.0.0.${++n}`) {
  const u = await core.accounts.register({ email: `u${++n}@t.io`, password: "password1", ageConfirmed: true, country: "US", refCode: ref, ip });
  const p = (await core.affiliate.profile(u.id))!;
  return { id: u.id, code: p.code };
}
async function pay(userId: string, pkgName = "T100") {
  const pkg = (await core.billing.packages()).find((p) => p.name === pkgName)!;
  const { order } = await core.billing.createOrder({ userId, packageId: pkg.id, channel: "web" });
  await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: `e:${order.id}`, orderId: order.id, status: "paid" });
  return order.id;
}
const comms = (orderId: string) => ctx.db.select().from(commissions).where(eq(commissions.orderId, orderId));
const unfreezeAll = () => ctx.db.update(affiliateLedger).set({ availableAt: new Date(Date.now() - 1000) });
async function spend(userId: string, credits: number) {
  const luna = (await core.chars.bySlug("luna"))!;
  await core.settings.set("prices", { chat_message: credits, photo: 10 });
  await core.chat.send({ userId, characterId: luna.id, text: "hi", requestId: `spend:${userId}:${Math.random()}`, channel: "web" });
}

describe("推广联盟 A 方案", () => {
  it("三级分佣:一级即时(冻结 7 天),二三级按下线消耗释放;被邀请人首充送 10%", async () => {
    const A = await user(); await pay(A.id);
    const B = await user(A.code); await pay(B.id);
    const C = await user(B.code); await pay(C.id);
    const D = await user(C.code);
    const o = await pay(D.id);
    const list = await comms(o);
    const by = (k: string) => list.find((c) => c.kind === k)!;
    expect(by("l1")).toMatchObject({ beneficiaryId: C.id, amountCents: 2000, releasedCents: 2000 });
    expect(by("l2")).toMatchObject({ beneficiaryId: B.id, amountCents: 800, releasedCents: 0 });
    expect(by("l3")).toMatchObject({ beneficiaryId: A.id, amountCents: 350, releasedCents: 0 });
    expect((await core.ledger.balance(D.id)).reward).toBe(30 + 200); // 注册 30 + 首充加送 10%
    // 一级冻结中
    expect((await core.affiliate.balances(C.id))).toMatchObject({ frozenCents: 2000, availableCents: 0 });
    // D 先用完赠送积分,再消耗一半购买积分
    await spend(D.id, 230 + 1000);
    expect((await comms(o)).find((c) => c.kind === "l2")!.releasedCents).toBe(400);
    expect((await core.affiliate.balances(B.id)).pendingReleaseCents).toBe(400);
    await unfreezeAll();
    expect((await core.affiliate.balances(C.id)).availableCents).toBe(2000);
  });

  it("累计充值不足 $50 的邀请人只得赠送积分;不足 $100 拿不到二三级(份额留平台)", async () => {
    const A = await user(); await pay(A.id, "T50"); // $50:只有一级资格
    const B = await user(A.code); // B 未充值
    const C = await user(B.code);
    const o = await pay(C.id);
    const list = await comms(o);
    expect(list.map((c) => c.kind).sort()).toEqual(["credit_l1"]);
    expect(list[0]).toMatchObject({ beneficiaryId: B.id, creditAmount: 100 }); // 2000 积分 × 5%
    const D = await user(C.code);
    const o2 = await pay(D.id);
    // C 已充 $100 → 一级;B 无资格 → 二级留平台;A 只有 $50 → 三级留平台
    expect((await comms(o2)).map((c) => c.kind)).toEqual(["l1"]);
  });

  it("6 层团队长长链条:按级差 + 平级奖,合计正好 35%,不会叠加到 42%", async () => {
    const F = await user(); const E = await user(F.code); const Dd = await user(E.code);
    const C = await user(Dd.code); const B = await user(C.code); const A = await user(B.code);
    for (const x of [F, E, Dd, C, B, A]) await pay(x.id);
    const stars: [string, number][] = [[A.id, 0], [B.id, 1], [C.id, 2], [Dd.id, 4], [E.id, 4], [F.id, 3]];
    for (const [id, s] of stars) await ctx.db.update(affiliateProfiles).set({ star: s }).where(eq(affiliateProfiles.userId, id));
    const buyer = await user(A.code);
    const o = await pay(buyer.id);
    const list = await comms(o);
    const sum = list.reduce((s, c) => s + c.amountCents, 0);
    expect(sum).toBe(3500);
    const team = list.filter((c) => c.kind === "team").map((c) => [c.beneficiaryId, c.rateBp]);
    expect(team).toEqual([[B.id, 100], [C.id, 50], [Dd.id, 150]]);
    expect(list.find((c) => c.kind === "peer")).toMatchObject({ beneficiaryId: E.id, rateBp: 50 });
    expect(list.some((c) => c.beneficiaryId === F.id && c.kind !== "l1")).toBe(false);
  });

  it("代理专属一级比例过高时被 35% 上限削减", async () => {
    const A = await user(); const B = await user(A.code); await pay(A.id); await pay(B.id);
    const admin = await core.admin.login("a@a.io", "password1");
    await core.admin.setAgent(admin.id, B.id, 3400, "KOL");
    const C = await user(B.code);
    const o = await pay(C.id);
    const list = await comms(o);
    expect(list.reduce((s, c) => s + c.amountCents, 0)).toBeLessThanOrEqual(3500);
    expect(list.find((c) => c.kind === "l1")!.amountCents).toBe(3400);
    expect(list.find((c) => c.kind === "l2")!.amountCents).toBe(100);
    expect((await core.admin.reconcile()).commissionOverCap).toEqual([]);
  });

  it("重复回调不重复分佣;退款自动扣回(已释放的记负数)", async () => {
    const A = await user(); await pay(A.id);
    const B = await user(A.code);
    const o = await pay(B.id);
    await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: "again", orderId: o, status: "paid" });
    await core.affiliate.onOrderPaid(o);
    expect((await comms(o)).length).toBe(1);
    const admin = await core.admin.login("a@a.io", "password1");
    await core.billing.refundOrder(admin.id, o, "chargeback");
    const bal = await core.affiliate.balances(A.id);
    expect(bal.frozenCents + bal.availableCents).toBe(0);
    expect((await comms(o))[0]!.status).toBe("clawed");
  });

  it("同一网络地址注册视为自推荐,不计佣", async () => {
    const A = await user(undefined, "1.2.3.4"); await pay(A.id);
    const B = await user(A.code, "1.2.3.4");
    expect((await core.affiliate.profile(B.id))!.selfReferral).toBe(true);
    const o = await pay(B.id);
    expect((await comms(o)).length).toBe(0);
  });
});

describe("提现与转积分", () => {
  it("地址校验、24 小时冷却、最低金额、手续费 5%/10%、驳回退回", async () => {
    const A = await user(); await pay(A.id);
    for (let i = 0; i < 3; i++) { const B = await user(A.code); await pay(B.id); } // A 得 3 × $20
    await unfreezeAll();
    await expect(core.affiliate.setAddress(A.id, "bep20", "0x123")).rejects.toMatchObject({ code: "INVALID_ADDRESS" });
    await core.affiliate.setAddress(A.id, "bep20", "0x" + "a".repeat(40));
    await expect(core.affiliate.requestWithdraw(A.id, "bep20", 3000, "w1")).rejects.toMatchObject({ code: "ADDRESS_COOLDOWN" });
    await ctx.db.update(affiliateProfiles).set({ addressUpdatedAt: new Date(Date.now() - 25 * 3600_000) }).where(eq(affiliateProfiles.userId, A.id));
    await expect(core.affiliate.requestWithdraw(A.id, "bep20", 1000, "w0")).rejects.toMatchObject({ code: "BELOW_MINIMUM" });
    const w = await core.affiliate.requestWithdraw(A.id, "bep20", 4000, "w1");
    expect(w).toMatchObject({ feeCents: 200, netCents: 3800 });
    await core.affiliate.requestWithdraw(A.id, "bep20", 4000, "w1"); // 重复提交只算一次
    expect((await core.affiliate.balances(A.id)).availableCents).toBe(2000);
    await expect(core.affiliate.requestWithdraw(A.id, "bep20", 3000, "w2")).rejects.toMatchObject({ code: "INSUFFICIENT_COMMISSION" });
    const admin = await core.admin.login("a@a.io", "password1");
    await core.admin.reviewWithdrawal(admin.id, w.id, "rejected", "地址有误");
    expect((await core.affiliate.balances(A.id)).availableCents).toBe(6000);
    const r = await core.affiliate.convertToCredits(A.id, 1000, "c1");
    expect(r).toEqual({ credits: 200, bonus: 20 });
    expect((await core.affiliate.balances(A.id)).availableCents).toBe(5000);
  });
});

describe("团队长评级与方案切换", () => {
  it("评级:单一下线伞下最多计入 50%;需本人活跃 + 有效直推", async () => {
    const leader = await user(); await pay(leader.id);
    await core.settings.set("affiliate", { ...(await core.settings.get("affiliate")), stars: [{ star: 1, teamCents: 30000, effectiveDirects: 2, bp: 100 }] });
    const big = await user(leader.code); await pay(big.id); await pay(big.id); await pay(big.id); // $300
    const small = await user(leader.code); await pay(small.id); // $100
    await spend(leader.id, 1); await spend(big.id, 1); await spend(small.id, 1);
    let r = await core.affiliate.rateStars();
    let p = (await core.affiliate.profile(leader.id))!;
    // 原始 $400,大线封顶到 $200 → 计入 $300,达标
    expect((p.starStats as any).teamCents).toBe(30000);
    expect(p.star).toBe(1);
    await ctx.db.execute(sql`update holds set settled_at = now() - interval '60 days' where user_id = ${small.id}`);
    r = await core.affiliate.rateStars();
    expect((await core.affiliate.profile(leader.id))!.star).toBe(0); // 有效直推不足 → 降级
    expect(r.changed).toBeGreaterThan(0);
  });

  it("B 方案:一级现金 25%,二三级只发赠送积分;地区设为关闭时不计佣", async () => {
    await core.settings.set("affiliate", { ...(await core.settings.get("affiliate")), scheme: "B" });
    const A = await user(); const B = await user(A.code); const C = await user(B.code);
    const o = await pay(C.id);
    const list = await comms(o);
    expect(list.find((c) => c.kind === "l1")).toMatchObject({ beneficiaryId: B.id, amountCents: 2500 });
    expect(list.find((c) => c.kind === "credit_l2")).toMatchObject({ beneficiaryId: A.id, creditAmount: 100 });
    await core.settings.set("affiliate", { ...(await core.settings.get("affiliate")), countryOverrides: { US: "off" } });
    const D = await user(C.code);
    expect((await comms(await pay(D.id))).length).toBe(0);
  });
});
