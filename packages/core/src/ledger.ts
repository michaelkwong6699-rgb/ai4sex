import { and, asc, eq, gt, lte, sql } from "drizzle-orm";
import type { DB } from "./db/client.js";
import { holds, ledgerEntries, rewardGrants, wallets } from "./db/schema.js";

/**
 * 积分账本 —— 全站唯一可以改变余额的地方(CLAUDE.md 硬规则 1–6)。
 * - 只追加流水,不修改历史
 * - 每个操作带 requestId,重复提交只生效一次
 * - 付费功能:hold(预扣)→ confirm(确认)/ refund(退还)
 * - 奖励积分优先消耗,按到期时间先到先用;不可提现
 */

export class InsufficientCreditsError extends Error {
  constructor(public needed: number, public available: number) {
    super(`INSUFFICIENT_CREDITS: need ${needed}, have ${available}`);
  }
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

async function lockWallet(tx: Tx, userId: string) {
  await tx.insert(wallets).values({ userId }).onConflictDoNothing();
  const [w] = await tx.select().from(wallets).where(eq(wallets.userId, userId)).for("update");
  return w!;
}

async function existingEntry(tx: Tx, requestId: string, type: string) {
  const [e] = await tx.select().from(ledgerEntries)
    .where(and(eq(ledgerEntries.requestId, requestId), eq(ledgerEntries.type, type)));
  return e;
}

async function write(tx: Tx, userId: string, w: { purchased: number; reward: number }, e: {
  requestId: string; type: string; purchasedDelta?: number; rewardDelta?: number;
  refType?: string; refId?: string; meta?: unknown;
}) {
  const purchasedAfter = w.purchased + (e.purchasedDelta ?? 0);
  const rewardAfter = w.reward + (e.rewardDelta ?? 0);
  if (purchasedAfter < 0 || rewardAfter < 0) throw new Error("LEDGER_NEGATIVE_BALANCE");
  await tx.update(wallets).set({ purchased: purchasedAfter, reward: rewardAfter, updatedAt: new Date() })
    .where(eq(wallets.userId, userId));
  const [row] = await tx.insert(ledgerEntries).values({
    userId, requestId: e.requestId, type: e.type,
    purchasedDelta: e.purchasedDelta ?? 0, rewardDelta: e.rewardDelta ?? 0,
    purchasedAfter, rewardAfter, refType: e.refType, refId: e.refId, meta: e.meta ?? null,
  }).returning();
  return row!;
}

export function createLedger(db: DB) {
  return {
    async balance(userId: string) {
      const [w] = await db.select().from(wallets).where(eq(wallets.userId, userId));
      const purchased = w?.purchased ?? 0;
      const reward = w?.reward ?? 0;
      return { purchased, reward, total: purchased + reward };
    },

    /** 充值到账(购买积分)。 */
    async creditPurchased(userId: string, amount: number, requestId: string, ref?: { type: string; id: string }) {
      if (!Number.isInteger(amount) || amount <= 0) throw new Error("INVALID_AMOUNT");
      return db.transaction(async (tx) => {
        const dup = await existingEntry(tx, requestId, "topup");
        if (dup) return dup;
        const w = await lockWallet(tx, userId);
        return write(tx, userId, w, { requestId, type: "topup", purchasedDelta: amount, refType: ref?.type, refId: ref?.id });
      });
    },

    /** 发放奖励积分(注册赠送、充值赠送、PK 奖励等),带有效期。 */
    async grantReward(userId: string, amount: number, requestId: string, reason: string, validDays: number) {
      if (!Number.isInteger(amount) || amount <= 0) throw new Error("INVALID_AMOUNT");
      return db.transaction(async (tx) => {
        const dup = await existingEntry(tx, requestId, "reward_grant");
        if (dup) return dup;
        const w = await lockWallet(tx, userId);
        const expiresAt = new Date(Date.now() + validDays * 86400_000);
        const [g] = await tx.insert(rewardGrants).values({ userId, amount, remaining: amount, reason, expiresAt }).returning();
        return write(tx, userId, w, { requestId, type: "reward_grant", rewardDelta: amount, refType: "reward_grant", refId: g!.id, meta: { reason } });
      });
    },

    /**
     * 预扣。积分不足抛 InsufficientCreditsError。同一 requestId 重复调用返回同一笔预扣,并带 fresh = false。
     * 收了钱才干活的地方必须看 fresh:重复的请求号没有再收钱,不能再干一次活(否则重放旧请求就能白拿)。
     */
    /** opts.purchasedOnly:只允许用购买积分(例如直播打赏,防止赠送积分被提现)。 */
    async hold(userId: string, amount: number, requestId: string, feature: string, opts: { purchasedOnly?: boolean } = {}) {
      if (!Number.isInteger(amount) || amount < 0) throw new Error("INVALID_AMOUNT");
      return db.transaction(async (tx) => {
        const w = await lockWallet(tx, userId); // 先锁钱包再查重:同一请求号同时来两次时,后到的能看到前一笔
        const [dup] = await tx.select().from(holds).where(eq(holds.requestId, requestId));
        if (dup) {
          // 同一请求号必须是同一用户、同一功能、同一金额,否则视为冲突(防止不同操作误用同一个号而漏扣)
          if (dup.userId !== userId || dup.feature !== feature || dup.purchased + dup.reward !== amount) throw new Error("REQUEST_ID_CONFLICT");
          return { ...dup, fresh: false };
        }
        const now = new Date();
        const grants = opts.purchasedOnly ? [] : await tx.select().from(rewardGrants)
          .where(and(eq(rewardGrants.userId, userId), gt(rewardGrants.remaining, 0), gt(rewardGrants.expiresAt, now)))
          .orderBy(asc(rewardGrants.expiresAt)).for("update");
        const usableReward = opts.purchasedOnly ? 0 : Math.min(w.reward, grants.reduce((s, g) => s + g.remaining, 0));
        if (usableReward + w.purchased < amount) throw new InsufficientCreditsError(amount, usableReward + w.purchased);

        let left = amount;
        const parts: { grantId: string; amount: number }[] = [];
        for (const g of grants) {
          if (left === 0) break;
          const take = Math.min(g.remaining, left);
          await tx.update(rewardGrants).set({ remaining: g.remaining - take }).where(eq(rewardGrants.id, g.id));
          parts.push({ grantId: g.id, amount: take });
          left -= take;
        }
        const fromReward = amount - left;
        const fromPurchased = left;
        const [h] = await tx.insert(holds).values({
          userId, requestId, feature, purchased: fromPurchased, reward: fromReward, rewardParts: parts,
        }).returning();
        await write(tx, userId, w, {
          requestId, type: "hold", purchasedDelta: -fromPurchased, rewardDelta: -fromReward, refType: "hold", refId: h!.id, meta: { feature },
        });
        return { ...h!, fresh: true };
      });
    },

    /** 确认扣费(上游成功后调用)。 */
    async confirm(requestId: string) {
      return db.transaction(async (tx) => {
        const [h] = await tx.select().from(holds).where(eq(holds.requestId, requestId)).for("update");
        if (!h) throw new Error("HOLD_NOT_FOUND");
        if (h.status === "confirmed") return h;
        if (h.status === "refunded") throw new Error("HOLD_ALREADY_REFUNDED");
        const w = await lockWallet(tx, h.userId);
        await write(tx, h.userId, w, { requestId, type: "confirm", refType: "hold", refId: h.id, meta: { feature: h.feature, amount: h.purchased + h.reward } });
        const [u] = await tx.update(holds).set({ status: "confirmed", settledAt: new Date() }).where(eq(holds.id, h.id)).returning();
        return u!;
      });
    },

    /** 退还(上游失败、超时、被审核拦截时调用),原路退回。 */
    /** opts.allowConfirmed:已确认的扣费也允许原路退回(知音嵌入版:任务可能在自动确认之后才失败)。 */
    async refund(requestId: string, reason: string, opts: { allowConfirmed?: boolean } = {}) {
      return db.transaction(async (tx) => {
        const [h] = await tx.select().from(holds).where(eq(holds.requestId, requestId)).for("update");
        if (!h) throw new Error("HOLD_NOT_FOUND");
        if (h.status === "refunded") return h;
        if (h.status === "confirmed" && !opts.allowConfirmed) throw new Error("HOLD_ALREADY_CONFIRMED");
        const w = await lockWallet(tx, h.userId);
        for (const p of h.rewardParts) {
          await tx.update(rewardGrants).set({ remaining: sql`${rewardGrants.remaining} + ${p.amount}` }).where(eq(rewardGrants.id, p.grantId));
        }
        await write(tx, h.userId, w, {
          requestId, type: "refund", purchasedDelta: h.purchased, rewardDelta: h.reward, refType: "hold", refId: h.id, meta: { reason },
        });
        const [u] = await tx.update(holds).set({ status: "refunded", settledAt: new Date() }).where(eq(holds.id, h.id)).returning();
        return u!;
      });
    },

    /** 后台人工调账,必须写原因。delta 可正可负;bucket 决定改购买积分还是奖励积分。 */
    async adminAdjust(userId: string, delta: number, bucket: "purchased" | "reward", requestId: string, reason: string, adminId: string, rewardValidDays = 30) {
      if (!Number.isInteger(delta) || delta === 0) throw new Error("INVALID_AMOUNT");
      if (!reason.trim()) throw new Error("REASON_REQUIRED");
      if (bucket === "reward" && delta > 0) {
        return this.grantReward(userId, delta, requestId, `admin:${reason}`, rewardValidDays);
      }
      return db.transaction(async (tx) => {
        const dup = await existingEntry(tx, requestId, "admin_adjust");
        if (dup) return dup;
        const w = await lockWallet(tx, userId);
        if (bucket === "reward") {
          // 扣奖励积分:按到期顺序扣减批次
          let left = -delta;
          const grants = await tx.select().from(rewardGrants)
            .where(and(eq(rewardGrants.userId, userId), gt(rewardGrants.remaining, 0))).orderBy(asc(rewardGrants.expiresAt)).for("update");
          for (const g of grants) {
            if (left === 0) break;
            const take = Math.min(g.remaining, left);
            await tx.update(rewardGrants).set({ remaining: g.remaining - take }).where(eq(rewardGrants.id, g.id));
            left -= take;
          }
          if (left > 0) throw new Error("LEDGER_NEGATIVE_BALANCE");
          return write(tx, userId, w, { requestId, type: "admin_adjust", rewardDelta: delta, meta: { reason, adminId } });
        }
        return write(tx, userId, w, { requestId, type: "admin_adjust", purchasedDelta: delta, meta: { reason, adminId } });
      });
    },

    /** 让过期的奖励积分失效(定时任务调用)。返回处理的批次数。 */
    async expireRewards(now = new Date()) {
      const due = await db.select().from(rewardGrants).where(and(lte(rewardGrants.expiresAt, now), gt(rewardGrants.remaining, 0)));
      for (const g of due) {
        await db.transaction(async (tx) => {
          const [fresh] = await tx.select().from(rewardGrants).where(eq(rewardGrants.id, g.id)).for("update");
          if (!fresh || fresh.remaining <= 0) return;
          const w = await lockWallet(tx, g.userId);
          await tx.update(rewardGrants).set({ remaining: 0 }).where(eq(rewardGrants.id, g.id));
          // 过期后才退款的积分会让同一批次再过期一次,流水号不能重复
          const again = await existingEntry(tx, `expire:${g.id}`, "reward_expire");
          await write(tx, g.userId, w, { requestId: again ? `expire:${g.id}:${Date.now()}` : `expire:${g.id}`, type: "reward_expire", rewardDelta: -Math.min(fresh.remaining, w.reward), refType: "reward_grant", refId: g.id });
        });
      }
      return due.length;
    },

    /** 对账:每个钱包余额必须等于其流水合计。返回不一致的用户。 */
    async reconcile() {
      const rows = await db.execute(sql`
        select w.user_id, w.purchased, w.reward,
          coalesce(sum(l.purchased_delta),0)::int as p_sum, coalesce(sum(l.reward_delta),0)::int as r_sum
        from wallets w left join ledger_entries l on l.user_id = w.user_id
        group by w.user_id, w.purchased, w.reward`);
      const list = ((rows as unknown as { rows?: unknown[] }).rows ?? (rows as unknown as unknown[])) as {
        user_id: string; purchased: number; reward: number; p_sum: number; r_sum: number;
      }[];
      return list.filter((r) => Number(r.purchased) !== Number(r.p_sum) || Number(r.reward) !== Number(r.r_sum));
    },
  };
}

export type Ledger = ReturnType<typeof createLedger>;
