import { ANON_NAME } from "./nickname.js";
import crypto from "node:crypto";
import { and, eq, like, lt } from "drizzle-orm";
import type { DB } from "./db/client.js";
import { holds, users } from "./db/schema.js";
import type { Ledger } from "./ledger.js";
import { InsufficientCreditsError } from "./ledger.js";
import type { Settings } from "./settings.js";
import type { Attune } from "./attune.js";

/**
 * 知音嵌入版的桥接(本站一侧)。
 * 完整的知音系统作为独立服务运行;登录、积分、会员等级、打赏 coin 都以本站为准:
 * - 单点登录:本站签发一次性令牌,知音验证后建立自己的会话
 * - 积分:知音的每次扣费 / 退费都通过内部接口记到本站账本(预扣 → 自动确认,失败原路退回)
 * - 会员等级决定能用知音的哪些功能(后台可设)
 */

export type EmbedFeature = "live" | "create" | "director" | "output" | "widget";
export const EMBED_FEATURES: EmbedFeature[] = ["live", "create", "director", "output", "widget"];

export class BridgeError extends Error {
  constructor(public code: string, public status = 400) { super(code); }
}

export function bridgeSecret(env = process.env) {
  const s = env.ATTUNE_BRIDGE_SECRET ?? "";
  if (s) return s;
  if (env.NODE_ENV === "production") throw new Error("ATTUNE_BRIDGE_SECRET is required in production");
  return "dev-attune-bridge-secret";
}

const b64u = (s: string) => Buffer.from(s).toString("base64url");
export function signToken(payload: Record<string, unknown>, secret: string, ttlMs = 60_000) {
  const body = b64u(JSON.stringify({ ...payload, exp: Date.now() + ttlMs, n: crypto.randomBytes(6).toString("hex") }));
  return `${body}.${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;
}
export function verifyToken(token: string, secret: string) {
  const [body, sig] = String(token).split(".");
  if (!body || !sig) return null;
  const want = crypto.createHmac("sha256", secret).update(body).digest("hex");
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  const p = JSON.parse(Buffer.from(body, "base64url").toString()) as { exp: number } & Record<string, unknown>;
  return p.exp > Date.now() ? p : null;
}
export function safeEqual(a: string, b: string) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** 本站语言 → 知音界面语言 */
export function attuneLang(locale: string) {
  if (locale.startsWith("zh")) return "zh";
  return ["ja", "ko", "es", "fr", "ms", "id", "vi", "th"].includes(locale) ? locale : "en";
}

export function createAttuneBridge(db: DB, ledger: Ledger, settings: Settings, deps: {
  attune: Attune;
  userTier: (userId: string) => Promise<{ key: string; rank: number }>;
  tierRank: (key: string) => Promise<number>;
}) {
  const cfg = () => settings.get("attune_embed");
  const rid = (idem: string) => `attune:${idem}`;

  async function access(userId: string) {
    const [u] = await db.select().from(users).where(eq(users.id, userId));
    if (!u) throw new BridgeError("USER_NOT_FOUND", 404);
    const c = await cfg();
    const a = await settings.get("attune");
    const tier = await deps.userTier(userId);
    const features = {} as Record<EmbedFeature, boolean>;
    const required = {} as Record<EmbedFeature, string>;
    for (const f of EMBED_FEATURES) {
      const need = c.features[f] ?? "off";
      required[f] = need;
      features[f] = a.enabled && need !== "off" && tier.rank >= (await deps.tierRank(need));
    }
    const el = await deps.attune.eligibility(userId);
    return {
      status: u.status, name: u.nickname || ANON_NAME, locale: u.locale,
      tier: tier.key, features, required, limits: { hosts: el.maxHosts }, enabled: a.enabled,
    };
  }

  /** 知音的一笔积分变动。delta < 0 扣费(预扣,稍后自动确认);reason=refund 原路退回;其余类型拒绝(充值、卡密、注册赠送由本站处理) */
  async function ledgerOp(input: { userId: string; delta: number; reason: string; ref?: string; idem?: string | null }) {
    const raw = Number(input.delta);
    const delta = raw < 0 ? -Math.ceil(-raw - 1e-9) : Math.round(raw); // 小数单价扣费向上取整
    const reason = String(input.reason || "").slice(0, 40);
    if (!delta) return { ok: true, skipped: true };
    if (delta < 0) {
      const idem = input.idem || `${reason}:${crypto.randomUUID()}`;
      let amount = -delta;
      let requestId = rid(idem);
      if (reason === "live_minute") {
        // 知音按分钟计费;本站规则按"计费单位"(默认 6 分钟)收,每个单位开头收一次
        const m = /^live:(.+):(\d+):(\d+)$/.exec(idem);
        const a = await settings.get("attune");
        const minute = m ? Number(m[3]) : 0;
        if (minute % a.billingUnitMinutes !== 0) return { ok: true, skipped: true };
        amount = await deps.attune.unitCredits();
        requestId = rid(`live:${m?.[1] ?? "room"}:${m?.[2] ?? "0"}:u${minute / a.billingUnitMinutes}`);
      }
      let h: Awaited<ReturnType<Ledger["hold"]>>;
      try {
        h = await ledger.hold(input.userId, amount, requestId, `attune_${reason}`);
      } catch (e) {
        if (e instanceof InsufficientCreditsError) throw new BridgeError("insufficient_credits", 402);
        if ((e as Error).message === "REQUEST_ID_CONFLICT") return { ok: false, duplicate: true };
        throw e;
      }
      let status = h.status;
      if (reason === "live_minute" && status === "held") status = (await ledger.confirm(requestId)).status; // 开播费按单位直接确认
      // replayed = 这个号之前已经处理过,这次没有再扣;status = refunded 说明那笔已经退了,知音不能当成已付款
      return { ok: true, charged: amount, replayed: !h.fresh, status };
    }
    if (reason === "refund") {
      const orig = String(input.idem || "").replace(/^refund:/, "");
      if (!orig) throw new BridgeError("refund_needs_idem");
      try {
        await ledger.refund(rid(orig), "attune_failed", { allowConfirmed: true });
      } catch (e) {
        if ((e as Error).message === "HOLD_NOT_FOUND") return { ok: false, notFound: true }; // 原来就没扣(例如价格为 0)
        throw e;
      }
      return { ok: true, refunded: true };
    }
    // signup_bonus / card / topup / admin_adjust 等:嵌入模式下由本站处理(本站后台调账),这里忽略
    return { ok: true, ignored: reason };
  }

  return {
    cfg, access, ledgerOp,
    async balance(userId: string) { return ledger.balance(userId); },

    async gift(input: { fromUserId: string; toUserId: string | null; credits: number; giftName: string; roomId: string; idem: string }) {
      const fromAccess = await access(input.fromUserId);
      if (fromAccess.status !== "active") throw new BridgeError("account_banned", 403);
      return deps.attune.externalGift({ ...input, requestId: input.idem });
    },

    /** 知音需要和本站保持一致的价格 */
    async publicSettings() {
      const a = await settings.get("attune");
      const credits = await settings.get("credits");
      return {
        enabled: a.enabled, perUsd: credits.perUsd, liveUnitCredits: await deps.attune.unitCredits(), liveUnitMinutes: a.billingUnitMinutes,
        pricePerHourUsdCents: a.pricePerHourUsdCents, platformFeePct: a.platformFeePct, giftsPurchasedOnly: a.giftsPurchasedOnly,
      };
    },

    /** 自动确认超过 N 小时的知音预扣 */
    async autoConfirm(now = Date.now()) {
      const c = await cfg();
      const due = await db.select({ requestId: holds.requestId }).from(holds)
        .where(and(eq(holds.status, "held"), like(holds.feature, "attune_%"), like(holds.requestId, "attune:%"), lt(holds.createdAt, new Date(now - c.autoConfirmHours * 3600_000))));
      for (const h of due) await ledger.confirm(h.requestId).catch(() => {});
      return due.length;
    },
  };
}

export type AttuneBridge = ReturnType<typeof createAttuneBridge>;
