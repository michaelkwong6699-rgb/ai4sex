import crypto from "node:crypto";
import { and, desc, eq, gt, gte, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import type { DB } from "./db/client.js";
import {
  affiliateLedger, affiliateProfiles, coinLedger, commissions, holds, orders, users, withdrawals,
} from "./db/schema.js";
import type { Ledger } from "./ledger.js";
import type { Settings } from "./settings.js";

/**
 * 推广联盟(CLAUDE.md 硬规则 10)。
 * - 佣金使用独立账本 affiliate_ledger(美分),只追加、幂等
 * - 每笔充值:各级 + 团队长级差 + 平级奖 + 积分类奖励(按等值美元)合计 ≤ capBp(默认 35%),由本模块强制
 * - 上线不具备资格时该份额留给平台,不向上转移
 * - 一级按充值即时计入;二、三级、团队长、平级奖按下线"实际消耗积分"比例逐步释放
 * - 释放后冻结 freezeDays 天才可用;退款 / 拒付自动扣回
 * - 不设置"必须购买 / 复购才能领佣金";团队长保级只看活跃使用和真实消费人数
 */

export class AffiliateError extends Error {
  constructor(public code: string, public status = 400) { super(code); }
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const DAY = 86400_000;

/** 邀请码:8 位大写字母 + 数字(去掉容易看错的 I、O、0、1);保证至少有一个字母和一个数字 */
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_DIGITS = "23456789";
const CODE_ALPHABET = CODE_LETTERS + CODE_DIGITS;
export function genInviteCode() {
  for (;;) {
    const c = Array.from(crypto.randomBytes(8), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
    if (/[A-Z]/.test(c) && /[2-9]/.test(c)) return c;
  }
}
/** 新邀请码是 8 位;老用户的 7 位码继续有效 */
export const INVITE_CODE_RE = /^[A-Z0-9]{6,12}$/;
const genCode = genInviteCode;

export const isBep20 = (a: string) => /^0x[0-9a-fA-F]{40}$/.test(a);
export const isTrc20 = (a: string) => /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a);

export function createAffiliate(db: DB, ledger: Ledger, settings: Settings) {
  const cfg = () => settings.get("affiliate");
  const credits = () => settings.get("credits");

  async function profile(userId: string) {
    const [p] = await db.select().from(affiliateProfiles).where(eq(affiliateProfiles.userId, userId));
    return p;
  }

  async function paidCents(userId: string) {
    const [r] = await db.select({ s: sql<number>`coalesce(sum(${orders.amountUsdCents}),0)::int` })
      .from(orders).where(and(eq(orders.userId, userId), eq(orders.status, "paid")));
    return Number(r?.s ?? 0);
  }

  async function countryOf(userId: string) {
    const [u] = await db.select({ c: users.country }).from(users).where(eq(users.id, userId));
    return u?.c ?? null;
  }

  async function schemeFor(country: string | null) {
    const c = await cfg();
    return (country && c.countryOverrides[country.toUpperCase()]) || c.scheme;
  }

  /** 从直接上线开始向上的链条(最多 60 层,防环)。 */
  async function uplines(userId: string, max = 60) {
    const out: (typeof affiliateProfiles.$inferSelect)[] = [];
    const seen = new Set([userId]);
    let cur = await profile(userId);
    while (cur?.referrerId && out.length < max && !seen.has(cur.referrerId)) {
      seen.add(cur.referrerId);
      const up = await profile(cur.referrerId);
      if (!up) break;
      out.push(up);
      cur = up;
    }
    return out;
  }

  async function balances(userId: string) {
    const now = new Date();
    const [r] = await db.select({
      available: sql<number>`coalesce(sum(${affiliateLedger.deltaCents}) filter (where ${affiliateLedger.availableAt} <= ${now.toISOString()}),0)::int`,
      frozen: sql<number>`coalesce(sum(${affiliateLedger.deltaCents}) filter (where ${affiliateLedger.availableAt} > ${now.toISOString()}),0)::int`,
    }).from(affiliateLedger).where(eq(affiliateLedger.userId, userId));
    const [c] = await db.select({
      pending: sql<number>`coalesce(sum(${commissions.amountCents} - ${commissions.releasedCents}) filter (where ${commissions.releaseMode} = 'on_consume' and ${commissions.status} = 'active'),0)::int`,
      earned: sql<number>`coalesce(sum(${commissions.releasedCents}) filter (where ${commissions.releaseMode} <> 'credits' and ${commissions.status} = 'active'),0)::int`,
      credits: sql<number>`coalesce(sum(${commissions.creditAmount}) filter (where ${commissions.status} = 'active'),0)::int`,
    }).from(commissions).where(eq(commissions.beneficiaryId, userId));
    const [w] = await db.select({
      withdrawn: sql<number>`coalesce(sum(${withdrawals.netCents}) filter (where ${withdrawals.status} = 'paid'),0)::int`,
      inReview: sql<number>`coalesce(sum(${withdrawals.amountCents}) filter (where ${withdrawals.status} = 'pending'),0)::int`,
    }).from(withdrawals).where(and(eq(withdrawals.userId, userId), eq(withdrawals.source, "affiliate")));
    return {
      availableCents: Number(r?.available ?? 0), frozenCents: Number(r?.frozen ?? 0), pendingReleaseCents: Number(c?.pending ?? 0),
      earnedCents: Number(c?.earned ?? 0), rewardCredits: Number(c?.credits ?? 0),
      withdrawnCents: Number(w?.withdrawn ?? 0), inReviewCents: Number(w?.inReview ?? 0),
    };
  }

  async function writeLedger(tx: Tx | DB, e: { userId: string; requestId: string; type: string; deltaCents: number; availableAt: Date; refType?: string; refId?: string; meta?: unknown }) {
    const rows = await tx.insert(affiliateLedger).values({ ...e, meta: e.meta ?? null }).onConflictDoNothing().returning();
    return rows[0];
  }

  /** 按"先买先用"把下线已消耗的购买积分分摊到每笔订单,返回每笔订单的消耗比例。 */
  async function consumptionRatios(buyerId: string) {
    const [r] = await db.select({ s: sql<number>`coalesce(sum(${holds.purchased}),0)::int` })
      .from(holds).where(and(eq(holds.userId, buyerId), eq(holds.status, "confirmed")));
    let consumed = Number(r?.s ?? 0);
    const paid = await db.select({ id: orders.id, credits: orders.credits }).from(orders)
      .where(and(eq(orders.userId, buyerId), inArray(orders.status, ["paid", "refunded"]))).orderBy(orders.paidAt, orders.createdAt);
    const ratio = new Map<string, number>();
    for (const o of paid) {
      const used = Math.max(0, Math.min(o.credits, consumed));
      consumed -= used;
      ratio.set(o.id, o.credits > 0 ? used / o.credits : 1);
    }
    return ratio;
  }

  const api = {
    profile, balances, uplines, paidCents,

    /** 注册时建立推广档案;推荐关系在此锁定,之后不可更改。 */
    async ensureProfile(userId: string, opts: { refCode?: string | null; ipHash?: string | null } = {}) {
      const existing = await profile(userId);
      if (existing) return existing;
      let referrerId: string | null = null;
      let selfReferral = false;
      if (opts.refCode) {
        const [ref] = await db.select().from(affiliateProfiles).where(eq(affiliateProfiles.code, opts.refCode.trim().toUpperCase()));
        if (ref && ref.userId !== userId) {
          referrerId = ref.userId;
          // 同一网络地址注册的推荐关系标记为疑似自推荐,不计佣并在后台提示
          if (opts.ipHash && ref.signupIpHash && ref.signupIpHash === opts.ipHash) selfReferral = true;
        }
      }
      for (let i = 0; i < 5; i++) {
        const rows = await db.insert(affiliateProfiles).values({ userId, code: genCode(), referrerId, selfReferral, signupIpHash: opts.ipHash ?? null })
          .onConflictDoNothing().returning();
        if (rows[0]) return rows[0];
        const again = await profile(userId);
        if (again) return again;
      }
      throw new Error("AFF_CODE_GENERATION_FAILED");
    },

    /**
     * 订单支付成功后计算佣金(可重复调用,不会重复发放)。
     * 返回本单写入的佣金明细。
     */
    async onOrderPaid(orderId: string) {
      const [o] = await db.select().from(orders).where(eq(orders.id, orderId));
      if (!o || o.status !== "paid") return [];
      const done = await db.select().from(commissions).where(eq(commissions.orderId, orderId));
      if (done.length) return done;

      const c = await cfg();
      const cr = await credits();
      const buyer = await profile(o.userId);
      if (!buyer?.referrerId || buyer.selfReferral) return [];
      const scheme = await schemeFor(await countryOf(o.userId));
      if (scheme === "off") return [];
      const factor = c.channelFactor[o.channel] ?? 1;
      if (factor <= 0) return [];
      const base = Math.floor(o.amountUsdCents * factor);
      const chain = await uplines(o.userId);
      const p1 = chain[0];
      if (!p1) return [];

      type Item = { beneficiaryId: string; kind: string; rateBp: number; amountCents: number; creditAmount: number; releaseMode: string };
      const items: Item[] = [];
      const cash = (b: string, kind: string, bp: number, mode: "on_paid" | "on_consume") =>
        items.push({ beneficiaryId: b, kind, rateBp: bp, amountCents: Math.floor((base * bp) / 10000), creditAmount: 0, releaseMode: mode });
      const credit = (b: string, kind: string, pct: number) => {
        const creditAmount = Math.floor((o.credits * pct) / 100);
        if (creditAmount <= 0) return;
        // 积分按 20 积分 = $1 折算成本,计入 35% 上限
        items.push({ beneficiaryId: b, kind, rateBp: pct * 100, amountCents: Math.ceil((creditAmount * 100) / cr.perUsd), creditAmount, releaseMode: "credits" });
      };
      // 受益人所在地区关闭联盟时不计
      const eligibleRegion = async (uid: string) => (await schemeFor(await countryOf(uid))) !== "off";
      const active = (p: typeof p1) => p.status === "active";

      if (scheme === "A") {
        const p1Paid = await paidCents(p1.userId);
        if (active(p1) && await eligibleRegion(p1.userId)) {
          if (p1.customL1Bp != null) cash(p1.userId, "l1", p1.customL1Bp, "on_paid");
          else if (p1Paid >= c.l1MinPaidCents) cash(p1.userId, "l1", c.l1Bp, "on_paid");
          else credit(p1.userId, "credit_l1", c.unqualifiedCreditPct);
        }
        const p2 = chain[1];
        if (p2 && active(p2) && await eligibleRegion(p2.userId) && (await paidCents(p2.userId)) >= c.l3MinPaidCents) cash(p2.userId, "l2", c.l2Bp, "on_consume");
        const p3 = chain[2];
        if (p3 && active(p3) && await eligibleRegion(p3.userId) && (await paidCents(p3.userId)) >= c.l3MinPaidCents) cash(p3.userId, "l3", c.l3Bp, "on_consume");

        // 团队长级差 + 平级奖(一代)
        const starBp = new Map(c.stars.map((s) => [s.star, s.bp]));
        const topBp = Math.max(0, ...c.stars.map((s) => s.bp));
        let paidBp = 0;
        let peerPaid = false;
        let lastPayerBp = 0;
        for (const a of chain) {
          if (paidBp >= topBp && peerPaid) break;
          const bp = a.star > 0 ? starBp.get(a.star) ?? 0 : 0;
          if (bp <= 0 || !active(a) || !(await eligibleRegion(a.userId))) continue;
          if ((await paidCents(a.userId)) < c.l3MinPaidCents) continue;
          if (bp > paidBp) {
            cash(a.userId, "team", bp - paidBp, "on_consume");
            paidBp = bp;
            lastPayerBp = bp;
          } else if (bp === lastPayerBp && !peerPaid) {
            cash(a.userId, "peer", c.peerBp, "on_consume");
            peerPaid = true;
          }
        }
      } else {
        // B 方案:一级现金;二、三级只发赠送积分
        if (active(p1) && await eligibleRegion(p1.userId)) cash(p1.userId, "l1", p1.customL1Bp ?? c.bL1Bp, "on_paid");
        const p2 = chain[1];
        if (p2 && active(p2) && await eligibleRegion(p2.userId)) credit(p2.userId, "credit_l2", c.bL2CreditPct);
        const p3 = chain[2];
        if (p3 && active(p3) && await eligibleRegion(p3.userId)) credit(p3.userId, "credit_l3", c.bL3CreditPct);
      }

      // 35% 上限:超出时依次削减 平级 → 团队长 → 三级 → 二级 → 一级
      const cap = Math.floor((o.amountUsdCents * c.capBp) / 10000);
      let total = items.reduce((s, i) => s + i.amountCents, 0);
      const trimOrder = ["peer", "team", "credit_l3", "l3", "credit_l2", "l2", "credit_l1", "l1"];
      for (const kind of trimOrder) {
        if (total <= cap) break;
        for (let i = items.length - 1; i >= 0 && total > cap; i--) {
          const it = items[i]!;
          if (it.kind !== kind) continue;
          const cut = Math.min(it.amountCents, total - cap);
          if (it.releaseMode === "credits") {
            it.creditAmount = Math.floor(((it.amountCents - cut) * cr.perUsd) / 100);
            it.amountCents = Math.ceil((it.creditAmount * 100) / cr.perUsd);
            total = items.reduce((s, x) => s + x.amountCents, 0);
          } else {
            it.amountCents -= cut;
            total -= cut;
          }
        }
      }
      if (total > cap) throw new Error("AFF_CAP_VIOLATION");
      const final = items.filter((i) => i.amountCents > 0 || i.creditAmount > 0);

      const written = await db.transaction(async (tx) => {
        const rows = [];
        for (const it of final) {
          const [r] = await tx.insert(commissions).values({ orderId, buyerId: o.userId, scheme, ...it }).onConflictDoNothing().returning();
          if (r) rows.push(r);
        }
        return rows;
      });

      const freezeUntil = new Date(Date.now() + c.freezeDays * DAY);
      for (const r of written) {
        if (r.releaseMode === "on_paid") {
          await writeLedger(db, { userId: r.beneficiaryId, requestId: `rel:${r.id}:${r.amountCents}`, type: "release", deltaCents: r.amountCents, availableAt: freezeUntil, refType: "commission", refId: r.id, meta: { kind: r.kind, orderId } });
          await db.update(commissions).set({ releasedCents: r.amountCents }).where(eq(commissions.id, r.id));
        } else if (r.releaseMode === "credits") {
          await ledger.grantReward(r.beneficiaryId, r.creditAmount, `aff-credit:${r.id}`, `affiliate_${r.kind}`, cr.affiliateCreditValidDays);
        }
      }
      await api.releaseForBuyer(o.userId);
      return written;
    },

    /** 按下线实际消耗释放二级及以上佣金(每次扣费确认后、以及每小时调用)。 */
    async releaseForBuyer(buyerId: string) {
      const pending = await db.select().from(commissions)
        .where(and(eq(commissions.buyerId, buyerId), eq(commissions.releaseMode, "on_consume"), eq(commissions.status, "active"), sql`${commissions.releasedCents} < ${commissions.amountCents}`));
      if (!pending.length) return 0;
      const ratios = await consumptionRatios(buyerId);
      const c = await cfg();
      let n = 0;
      for (const cm of pending) {
        const target = Math.floor(cm.amountCents * (ratios.get(cm.orderId) ?? 0));
        if (target <= cm.releasedCents) continue;
        const delta = target - cm.releasedCents;
        const ok = await db.transaction(async (tx) => {
          const [fresh] = await tx.select().from(commissions).where(eq(commissions.id, cm.id)).for("update");
          if (!fresh || fresh.status !== "active" || fresh.releasedCents >= target) return false;
          await writeLedger(tx, { userId: cm.beneficiaryId, requestId: `rel:${cm.id}:${target}`, type: "release", deltaCents: target - fresh.releasedCents, availableAt: new Date(Date.now() + c.freezeDays * DAY), refType: "commission", refId: cm.id, meta: { kind: cm.kind, orderId: cm.orderId } });
          await tx.update(commissions).set({ releasedCents: target }).where(eq(commissions.id, cm.id));
          return true;
        });
        if (ok && delta > 0) n++;
      }
      return n;
    },

    async releaseAll() {
      const buyers = await db.selectDistinct({ id: commissions.buyerId }).from(commissions)
        .where(and(eq(commissions.releaseMode, "on_consume"), eq(commissions.status, "active"), sql`${commissions.releasedCents} < ${commissions.amountCents}`));
      let n = 0;
      for (const b of buyers) n += await api.releaseForBuyer(b.id);
      return n;
    },

    /** 订单退款 / 拒付:扣回该订单产生的全部佣金(已释放的部分记负数,未释放的不再释放)。 */
    async clawbackOrder(orderId: string, reason: string) {
      const list = await db.select().from(commissions).where(and(eq(commissions.orderId, orderId), eq(commissions.status, "active")));
      for (const cm of list) {
        await db.transaction(async (tx) => {
          const [fresh] = await tx.select().from(commissions).where(eq(commissions.id, cm.id)).for("update");
          if (!fresh || fresh.status !== "active") return;
          if (fresh.releasedCents > 0 && fresh.releaseMode !== "credits") {
            await writeLedger(tx, { userId: cm.beneficiaryId, requestId: `claw:${cm.id}`, type: "clawback", deltaCents: -fresh.releasedCents, availableAt: new Date(), refType: "commission", refId: cm.id, meta: { reason, orderId } });
          }
          await tx.update(commissions).set({ status: "clawed" }).where(eq(commissions.id, cm.id));
        });
        if (cm.releaseMode === "credits" && cm.creditAmount > 0) {
          const bal = await ledger.balance(cm.beneficiaryId);
          const take = Math.min(bal.reward, cm.creditAmount);
          if (take > 0) await ledger.adminAdjust(cm.beneficiaryId, -take, "reward", `claw-credit:${cm.id}`, `affiliate clawback: ${reason}`, "system");
        }
      }
      return list.length;
    },

    /** 佣金转积分:$1 = 20 积分(+ 加送比例,加送部分为赠送积分)。 */
    async convertToCredits(userId: string, cents: number, requestId: string) {
      if (!Number.isInteger(cents) || cents < 100) throw new AffiliateError("AMOUNT_TOO_SMALL");
      const c = await cfg();
      const p = await profile(userId);
      if (!p || p.status !== "active") throw new AffiliateError("AFFILIATE_FROZEN", 403);
      const cr = await settings.get("credits");
      const { credits, bonus } = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"aff:" + userId}))`).catch(() => {});
        const [dup] = await tx.select().from(affiliateLedger).where(eq(affiliateLedger.requestId, `conv:${requestId}`));
        if (dup) return dup.meta as { credits: number; bonus: number }; // 重复提交:只按当时扣掉的佣金给积分,不看这次传来的金额
        const [r] = await tx.select({ s: sql<number>`coalesce(sum(${affiliateLedger.deltaCents}) filter (where ${affiliateLedger.availableAt} <= now()),0)::int` })
          .from(affiliateLedger).where(eq(affiliateLedger.userId, userId));
        if (Number(r?.s ?? 0) < cents) throw new AffiliateError("INSUFFICIENT_COMMISSION");
        const credits = Math.floor((cents * cr.perUsd) / 100);
        const got = { credits, bonus: Math.floor((credits * c.convertBonusPct) / 100) };
        await writeLedger(tx, { userId, requestId: `conv:${requestId}`, type: "convert", deltaCents: -cents, availableAt: new Date(), meta: got });
        return got;
      });
      await ledger.creditPurchased(userId, credits, `aff-conv:${requestId}`, { type: "affiliate_convert", id: requestId });
      if (bonus > 0) await ledger.grantReward(userId, bonus, `aff-conv-bonus:${requestId}`, "affiliate_convert_bonus", cr.convertBonusValidDays);
      return { credits, bonus };
    },

    async setAddress(userId: string, network: "bep20" | "trc20", address: string) {
      const a = address.trim();
      if (network === "bep20" ? !isBep20(a) : !isTrc20(a)) throw new AffiliateError("INVALID_ADDRESS");
      await db.update(affiliateProfiles).set(network === "bep20" ? { bep20Address: a, addressUpdatedAt: new Date() } : { trc20Address: a, addressUpdatedAt: new Date() })
        .where(eq(affiliateProfiles.userId, userId));
    },

    /** 申请提现(先扣佣金余额,财务审核后打款;驳回则退回)。 */
    async requestWithdraw(userId: string, network: "bep20" | "trc20", cents: number, requestId: string) {
      const c = await cfg();
      const p = await profile(userId);
      if (!p || p.status !== "active") throw new AffiliateError("AFFILIATE_FROZEN", 403);
      if (!Number.isInteger(cents) || cents < c.withdrawMinCents) throw new AffiliateError("BELOW_MINIMUM");
      const address = network === "bep20" ? p.bep20Address : p.trc20Address;
      if (!address) throw new AffiliateError("ADDRESS_REQUIRED");
      if (p.addressUpdatedAt && Date.now() - p.addressUpdatedAt.getTime() < c.addressCooldownHours * 3600_000) throw new AffiliateError("ADDRESS_COOLDOWN");
      const feePct = c.withdrawFeePct[network] ?? 10;
      const fee = Math.ceil((cents * feePct) / 100);
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"aff:" + userId}))`).catch(() => {});
        const [dup] = await tx.select().from(affiliateLedger).where(eq(affiliateLedger.requestId, `wd:${requestId}`));
        if (dup) return (await tx.select().from(withdrawals).where(eq(withdrawals.id, dup.refId!)))[0]!;
        const [r] = await tx.select({ s: sql<number>`coalesce(sum(${affiliateLedger.deltaCents}) filter (where ${affiliateLedger.availableAt} <= now()),0)::int` })
          .from(affiliateLedger).where(eq(affiliateLedger.userId, userId));
        if (Number(r?.s ?? 0) < cents) throw new AffiliateError("INSUFFICIENT_COMMISSION");
        const eta = new Date(Date.now() + DAY);
        const [w] = await tx.insert(withdrawals).values({ userId, network, address, amountCents: cents, feeCents: fee, netCents: cents - fee, eta }).returning();
        await writeLedger(tx, { userId, requestId: `wd:${requestId}`, type: "withdraw", deltaCents: -cents, availableAt: new Date(), refType: "withdrawal", refId: w!.id });
        return w!;
      });
    },

    async reviewWithdraw(adminId: string, id: string, decision: "paid" | "rejected", note: string, txHash?: string) {
      return db.transaction(async (tx) => {
        const [w] = await tx.select().from(withdrawals).where(eq(withdrawals.id, id)).for("update");
        if (!w) throw new AffiliateError("NOT_FOUND", 404);
        if (w.status !== "pending") throw new AffiliateError("ALREADY_REVIEWED", 409);
        if (decision === "paid" && !txHash?.trim()) throw new AffiliateError("TX_HASH_REQUIRED");
        if (decision === "rejected" && !note.trim()) throw new AffiliateError("REASON_REQUIRED");
        if (decision === "rejected") {
          if (w.source === "coins") {
            await tx.insert(coinLedger).values({ userId: w.userId, requestId: `cwd-reject:${w.id}`, type: "withdraw_reject", deltaMilli: w.coinsMilli ?? 0, availableAt: new Date(), refType: "withdrawal", refId: w.id, meta: { note } }).onConflictDoNothing();
          } else {
            await writeLedger(tx, { userId: w.userId, requestId: `wd-reject:${w.id}`, type: "withdraw_reject", deltaCents: w.amountCents, availableAt: new Date(), refType: "withdrawal", refId: w.id, meta: { note } });
          }
        }
        const [u] = await tx.update(withdrawals).set({ status: decision, reviewNote: note || null, txHash: txHash?.trim() || null, reviewedBy: adminId, reviewedAt: new Date() }).where(eq(withdrawals.id, id)).returning();
        return u!;
      });
    },

    /**
     * 团队长月度评级(可升可降):
     * 滚动 N 天团队新增充值(无限代,单一下线伞下最多计入 50%)+ 有效直推消费用户数 + 本人近 30 天有使用 + 本人累计充值 ≥ $100。
     */
    async rateStars(now = new Date()) {
      const c = await cfg();
      const profiles = await db.select({ userId: affiliateProfiles.userId, referrerId: affiliateProfiles.referrerId, selfReferral: affiliateProfiles.selfReferral }).from(affiliateProfiles);
      const since = new Date(now.getTime() - c.teamWindowDays * DAY);
      const activeSince = new Date(now.getTime() - c.activeWindowDays * DAY);
      const vol = new Map((await db.select({ u: orders.userId, s: sql<number>`sum(${orders.amountUsdCents})::int` }).from(orders)
        .where(and(eq(orders.status, "paid"), gte(orders.paidAt, since))).groupBy(orders.userId)).map((r) => [r.u, Number(r.s)]));
      const lifetime = new Map((await db.select({ u: orders.userId, s: sql<number>`sum(${orders.amountUsdCents})::int` }).from(orders)
        .where(eq(orders.status, "paid")).groupBy(orders.userId)).map((r) => [r.u, Number(r.s)]));
      const activeUsers = new Set((await db.selectDistinct({ u: holds.userId }).from(holds)
        .where(and(eq(holds.status, "confirmed"), gte(holds.settledAt, activeSince)))).map((r) => r.u));

      const children = new Map<string, string[]>();
      for (const p of profiles) if (p.referrerId) children.set(p.referrerId, [...(children.get(p.referrerId) ?? []), p.userId]);
      const subtree = new Map<string, number>();
      const visiting = new Set<string>();
      const sub = (id: string): number => {
        if (subtree.has(id)) return subtree.get(id)!;
        if (visiting.has(id)) return 0;
        visiting.add(id);
        const s = (vol.get(id) ?? 0) + (children.get(id) ?? []).reduce((a, k) => a + sub(k), 0);
        visiting.delete(id);
        subtree.set(id, s);
        return s;
      };

      const tiers = [...c.stars].sort((a, b) => b.star - a.star);
      let changed = 0;
      for (const p of profiles) {
        const legs = (children.get(p.userId) ?? []).map(sub);
        const legSum = legs.reduce((a, b) => a + b, 0);
        const capLeg = (legSum * c.bigLegCapPct) / 100;
        const teamCents = Math.floor(legs.reduce((a, l) => a + Math.min(l, capLeg), 0));
        const effectiveDirects = (children.get(p.userId) ?? []).filter((k) => activeUsers.has(k)).length;
        const selfActive = activeUsers.has(p.userId);
        const qualified = (lifetime.get(p.userId) ?? 0) >= c.l3MinPaidCents;
        const tier = qualified && selfActive ? tiers.find((t) => teamCents >= t.teamCents && effectiveDirects >= t.effectiveDirects) : undefined;
        const star = tier?.star ?? 0;
        const stats = { teamCents, rawTeamCents: legSum, effectiveDirects, selfActive, qualified };
        const [cur] = await db.select({ star: affiliateProfiles.star }).from(affiliateProfiles).where(eq(affiliateProfiles.userId, p.userId));
        if (cur?.star !== star) changed++;
        await db.update(affiliateProfiles).set({ star, starRatedAt: now, starStats: stats }).where(eq(affiliateProfiles.userId, p.userId));
      }
      return { rated: profiles.length, changed };
    },

    /** 推广中心数据 */
    async center(userId: string) {
      const c = await cfg();
      const p = await profile(userId);
      if (!p) throw new AffiliateError("NOT_FOUND", 404);
      const paid = await paidCents(userId);
      const country = await countryOf(userId);
      const scheme = await schemeFor(country);
      const direct = await db.select({ id: affiliateProfiles.userId }).from(affiliateProfiles).where(eq(affiliateProfiles.referrerId, userId));
      const directIds = direct.map((d) => d.id);
      const l2 = directIds.length ? await db.select({ id: affiliateProfiles.userId }).from(affiliateProfiles).where(inArray(affiliateProfiles.referrerId, directIds)) : [];
      const l2Ids = l2.map((d) => d.id);
      const l3 = l2Ids.length ? await db.select({ id: affiliateProfiles.userId }).from(affiliateProfiles).where(inArray(affiliateProfiles.referrerId, l2Ids)) : [];
      const recent = await db.select().from(commissions).where(eq(commissions.beneficiaryId, userId)).orderBy(desc(commissions.createdAt)).limit(50);
      const myWithdrawals = await db.select().from(withdrawals).where(and(eq(withdrawals.userId, userId), eq(withdrawals.source, "affiliate"))).orderBy(desc(withdrawals.createdAt)).limit(20);
      return {
        code: p.code, scheme, star: p.star, starStats: p.starStats, starRatedAt: p.starRatedAt, status: p.status,
        paidCents: paid,
        level: scheme === "B" ? 1 : p.customL1Bp != null ? 1 : paid >= c.l3MinPaidCents ? 3 : paid >= c.l1MinPaidCents ? 1 : 0,
        counts: { l1: directIds.length, l2: l2Ids.length, l3: l3.length },
        balances: await balances(userId),
        addresses: { bep20: p.bep20Address, trc20: p.trc20Address, updatedAt: p.addressUpdatedAt },
        commissions: recent, withdrawals: myWithdrawals,
        rules: {
          l1Bp: p.customL1Bp ?? (scheme === "B" ? c.bL1Bp : c.l1Bp), l2Bp: c.l2Bp, l3Bp: c.l3Bp, peerBp: c.peerBp, stars: c.stars, capBp: c.capBp,
          l1MinPaidCents: c.l1MinPaidCents, l3MinPaidCents: c.l3MinPaidCents, unqualifiedCreditPct: c.unqualifiedCreditPct,
          bL2CreditPct: c.bL2CreditPct, bL3CreditPct: c.bL3CreditPct, inviteeFirstTopupBonusPct: c.inviteeFirstTopupBonusPct,
          freezeDays: c.freezeDays, withdrawMinCents: c.withdrawMinCents, withdrawFeePct: c.withdrawFeePct, addressCooldownHours: c.addressCooldownHours,
          convertCreditsPerUsd: (await settings.get("credits")).perUsd, convertBonusPct: c.convertBonusPct, teamWindowDays: c.teamWindowDays, bigLegCapPct: c.bigLegCapPct,
        },
      };
    },

    /** 对账:每笔充值的佣金合计 ≤ 上限;佣金余额不应出现负的可提现(扣回后可能为负,需人工跟进) */
    async reconcile() {
      const c = await cfg();
      const over = await db.execute(sql`
        select o.id, o.amount_usd_cents, sum(cm.amount_cents)::int as total
        from commissions cm join orders o on o.id = cm.order_id
        group by o.id, o.amount_usd_cents
        having sum(cm.amount_cents) > floor(o.amount_usd_cents * ${c.capBp} / 10000.0)`);
      const negative = await db.execute(sql`
        select user_id, sum(delta_cents)::int as bal from affiliate_ledger group by user_id having sum(delta_cents) < 0`);
      const rows = (r: any) => (r.rows ?? r) as any[];
      return { ordersOverCap: rows(over).map((r) => r.id), negativeBalances: rows(negative) };
    },
  };
  return api;
}

export type Affiliate = ReturnType<typeof createAffiliate>;
