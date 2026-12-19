import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { freshDb, makeUser } from "./helpers.js";
import { createLedger, InsufficientCreditsError } from "../src/ledger.js";
import { rewardGrants } from "../src/db/schema.js";
import { eq } from "drizzle-orm";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let ledger: ReturnType<typeof createLedger>;
beforeEach(async () => { ctx = await freshDb(); ledger = createLedger(ctx.db); });
afterEach(async () => { await ctx.close(); });

describe("积分账本", () => {
  it("充值同一 requestId 只到账一次", async () => {
    const u = await makeUser(ctx.db);
    await ledger.creditPurchased(u.id, 100, "order:1");
    await ledger.creditPurchased(u.id, 100, "order:1");
    expect((await ledger.balance(u.id)).purchased).toBe(100);
  });

  it("预扣优先用奖励积分,确认后余额正确", async () => {
    const u = await makeUser(ctx.db);
    await ledger.creditPurchased(u.id, 50, "o1");
    await ledger.grantReward(u.id, 10, "g1", "signup", 30);
    const h = await ledger.hold(u.id, 15, "chat:1", "chat");
    expect(h.reward).toBe(10);
    expect(h.purchased).toBe(5);
    await ledger.confirm("chat:1");
    expect(await ledger.balance(u.id)).toEqual({ purchased: 45, reward: 0, total: 45 });
  });

  it("重复预扣只扣一次", async () => {
    const u = await makeUser(ctx.db);
    await ledger.creditPurchased(u.id, 10, "o1");
    await ledger.hold(u.id, 3, "r1", "chat");
    await ledger.hold(u.id, 3, "r1", "chat");
    expect((await ledger.balance(u.id)).total).toBe(7);
  });

  it("失败退还原路退回,包括奖励批次", async () => {
    const u = await makeUser(ctx.db);
    await ledger.grantReward(u.id, 5, "g1", "signup", 30);
    await ledger.creditPurchased(u.id, 5, "o1");
    await ledger.hold(u.id, 8, "r1", "photo");
    await ledger.refund("r1", "upstream_error");
    await ledger.refund("r1", "upstream_error");
    expect(await ledger.balance(u.id)).toEqual({ purchased: 5, reward: 5, total: 10 });
    const [g] = await ctx.db.select().from(rewardGrants).where(eq(rewardGrants.userId, u.id));
    expect(g!.remaining).toBe(5);
  });

  it("余额不足时拒绝,且余额不变", async () => {
    const u = await makeUser(ctx.db);
    await ledger.creditPurchased(u.id, 2, "o1");
    await expect(ledger.hold(u.id, 3, "r1", "chat")).rejects.toBeInstanceOf(InsufficientCreditsError);
    expect((await ledger.balance(u.id)).total).toBe(2);
  });

  it("并发预扣不会扣成负数", async () => {
    const u = await makeUser(ctx.db);
    await ledger.creditPurchased(u.id, 5, "o1");
    const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => ledger.hold(u.id, 1, `r${i}`, "chat")));
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(5);
    expect((await ledger.balance(u.id)).total).toBe(0);
  });

  it("过期奖励积分不可用并被清零", async () => {
    const u = await makeUser(ctx.db);
    await ledger.grantReward(u.id, 10, "g1", "signup", 30);
    await ctx.db.update(rewardGrants).set({ expiresAt: new Date(Date.now() - 1000) });
    await expect(ledger.hold(u.id, 1, "r1", "chat")).rejects.toBeInstanceOf(InsufficientCreditsError);
    await ledger.expireRewards();
    expect((await ledger.balance(u.id)).reward).toBe(0);
  });

  it("确认后不能再退还;后台调账必须写原因", async () => {
    const u = await makeUser(ctx.db);
    await ledger.creditPurchased(u.id, 5, "o1");
    await ledger.hold(u.id, 1, "r1", "chat");
    await ledger.confirm("r1");
    await expect(ledger.refund("r1", "x")).rejects.toThrow("HOLD_ALREADY_CONFIRMED");
    await expect(ledger.adminAdjust(u.id, 5, "purchased", "a1", " ", "admin")).rejects.toThrow("REASON_REQUIRED");
    await expect(ledger.adminAdjust(u.id, -100, "purchased", "a2", "fix", "admin")).rejects.toThrow("LEDGER_NEGATIVE_BALANCE");
  });

  it("对账:余额 = 流水合计", async () => {
    const u = await makeUser(ctx.db);
    await ledger.creditPurchased(u.id, 20, "o1");
    await ledger.grantReward(u.id, 5, "g1", "x", 1);
    await ledger.hold(u.id, 7, "r1", "chat");
    await ledger.refund("r1", "x");
    await ledger.hold(u.id, 3, "r2", "chat");
    await ledger.confirm("r2");
    expect(await ledger.reconcile()).toEqual([]);
  });
});

describe("请求号冲突", () => {
  it("同一请求号用于不同功能时拒绝", async () => {
    const c = await freshDb();
    const l = createLedger(c.db);
    const u = await makeUser(c.db);
    await l.creditPurchased(u.id, 50, "o1");
    await l.hold(u.id, 1, "same", "chat");
    await expect(l.hold(u.id, 10, "same", "photo")).rejects.toThrow("REQUEST_ID_CONFLICT");
    await c.close();
  });
});
