import crypto from "node:crypto";
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import type { DB } from "./db/client.js";
import {
  affiliateProfiles, attuneActions, attuneCreatorLimits, attuneEvents, attuneGifts, attuneHosts, attuneScenes, attuneSessions,
  coinLedger, users, withdrawals, type KnowledgeDoc, type ScriptSegment,
} from "./db/schema.js";
import type { Ledger } from "./ledger.js";
import { InsufficientCreditsError } from "./ledger.js";
import type { Settings } from "./settings.js";
import type { ChatProvider } from "./providers.js";
import type { Renderer } from "./attune-render.js";
import { pick } from "./i18n.js";
import { ANON_NAME } from "./nickname.js";

/**
 * 知音 Attune —— 数字人直播板块。
 * - 主播分两种:官方主播(后台创建,不计费)与用户主播(达标会员在前台创建,按 6 分钟单位计费)
 * - 直播内容 = 循环的"口播 + 动作"时间轴。所有观众按服务器时间计算当前播到哪一段,因此看到的是同一画面(无需推流服务器)
 * - 粉丝可以文字提问 / 分享,主播按人设 + 知识库回复,回复插播后自动回到循环,不打断时间轴
 * - 打赏只能用购买积分;用户主播收到的打赏扣 30% 服务费,其余按 1 coin = 0.7 积分 记入 coin 账本,冻结后可提现 USDT
 */

export class AttuneError extends Error {
  constructor(public code: string, public status = 400, public extra?: Record<string, unknown>) { super(code); }
}

const DAY = 86400_000;
type Host = typeof attuneHosts.$inferSelect;

/** 根据文字长度估算一段口播的时长(秒) */
export function segmentSeconds(seg: ScriptSegment) {
  if (seg.seconds && seg.seconds > 0) return Math.min(120, Math.max(3, Math.round(seg.seconds)));
  const cjk = (seg.text.match(/[぀-ヿ㐀-鿿가-힯]/g) ?? []).length;
  const words = seg.text.replace(/[぀-ヿ㐀-鿿가-힯]/g, " ").split(/\s+/).filter(Boolean).length;
  return Math.min(40, Math.max(4, Math.round(cjk * 0.28 + words * 0.45 + 1.5)));
}

/** 简单知识库检索:按词 / 双字重合度取最相关的片段 */
export function retrieve(knowledge: KnowledgeDoc[], query: string, k = 3) {
  const grams = (s: string) => {
    const t = s.toLowerCase();
    const out = new Set<string>(t.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1));
    const cjk = t.replace(/[^぀-ヿ㐀-鿿가-힯]/g, "");
    for (let i = 0; i < cjk.length - 1; i++) out.add(cjk.slice(i, i + 2));
    return out;
  };
  const q = grams(query);
  const chunks = knowledge.flatMap((d) => d.content.split(/\n{1,}/).map((c) => c.trim()).filter(Boolean).map((c) => `${d.title ? `${d.title}: ` : ""}${c}`));
  return chunks.map((c) => { const g = grams(c); let s = 0; q.forEach((x) => { if (g.has(x)) s++; }); return { c, s }; })
    .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.c);
}

export function createAttune(db: DB, ledger: Ledger, settings: Settings, deps: {
  chat: ChatProvider; userTier: (userId: string) => Promise<{ key: string; rank: number }>; tierRank: (key: string) => Promise<number>;
  render?: Renderer;
}) {
  const render = deps.render;
  /** 开场白 / 回复的即时语音(失败返回空,前端用浏览器朗读) */
  const speak = async (h: Host, text: string, language?: string) => (render ? await render.speak(h, text, language).catch(() => null) : null);
  const cfg = () => settings.get("attune");
  const viewers = new Map<string, Map<string, number>>(); // hostId → viewerKey → lastSeen
  const lastMsgAt = new Map<string, number>(); // userId:hostId → ts

  const perUsd = async () => (await settings.get("credits")).perUsd;
  const unitCredits = async () => {
    const c = await cfg();
    return Math.ceil(((c.pricePerHourUsdCents / 100) * (await perUsd()) * c.billingUnitMinutes) / 60);
  };
  const coinUsdCents = async () => { const c = await cfg(); return (c.coinCreditValue / (await perUsd())) * 100; };

  async function hostBySlug(slug: string) {
    const [h] = await db.select().from(attuneHosts).where(eq(attuneHosts.slug, slug));
    return h;
  }
  async function hostById(id: string) {
    const [h] = await db.select().from(attuneHosts).where(eq(attuneHosts.id, id));
    return h;
  }
  /** 给观众看的名字一律用现在的昵称。早期记录里存过注册名或邮箱前缀,不能再露出来 */
  async function publicNames(rows: (typeof attuneEvents.$inferSelect)[]) {
    const byUser = (e: (typeof rows)[number]) => e.userId !== null && (e.type === "chat" || e.type === "gift");
    const ids = [...new Set(rows.filter(byUser).map((e) => e.userId!))];
    if (!ids.length) return rows;
    const names = new Map((await db.select({ id: users.id, nickname: users.nickname }).from(users).where(inArray(users.id, ids))).map((u) => [u.id, u.nickname]));
    return rows.map((e) => (byUser(e) ? { ...e, name: names.get(e.userId!) || ANON_NAME } : e));
  }
  async function emit(e: typeof attuneEvents.$inferInsert) {
    const [r] = await db.insert(attuneEvents).values(e).returning();
    return r!;
  }
  function viewerCount(hostId: string) {
    const m = viewers.get(hostId);
    if (!m) return 0;
    const cut = Date.now() - 30_000;
    for (const [k, t] of m) if (t < cut) m.delete(k);
    return m.size;
  }

  async function eligibility(userId: string) {
    const c = await cfg();
    const tier = await deps.userTier(userId);
    const need = await deps.tierRank(c.creatorMinTier);
    const [lim] = await db.select().from(attuneCreatorLimits).where(eq(attuneCreatorLimits.userId, userId));
    const maxHosts = lim?.maxHosts ?? c.maxHostsPerUser;
    const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(attuneHosts).where(and(eq(attuneHosts.ownerId, userId), ne(attuneHosts.status, "banned")));
    return {
      enabled: c.enabled, tier: tier.key, requiredTier: c.creatorMinTier, tierOk: tier.rank >= need,
      maxHosts, hosts: Number(n), canCreate: c.enabled && tier.rank >= need && Number(n) < maxHosts,
      creationFeeCredits: c.creationFeeCredits, pricePerHourUsdCents: c.pricePerHourUsdCents, billingUnitMinutes: c.billingUnitMinutes,
      unitCredits: await unitCredits(), creditsPerHour: Math.round((c.pricePerHourUsdCents / 100) * (await perUsd())), giftsPurchasedOnly: c.giftsPurchasedOnly,
      platformFeePct: c.platformFeePct, coinCreditValue: c.coinCreditValue, coinUsdCents: await coinUsdCents(), coinFreezeDays: c.coinFreezeDays,
      coinWithdraw: c.coinWithdraw, lowBalanceWarnUnits: c.lowBalanceWarnUnits,
      render: await (async () => {
        const r = await settings.get("render");
        return { enabled: r.enabled, allowUserVideo: r.allowUserVideo, defaultMode: r.defaultUserMode, ttsCreditsPer100Chars: r.ttsCreditsPer100Chars, videoCreditsPerSec: r.videoCreditsPerSec, maxVideoSegmentSec: r.maxVideoSegmentSec, voices: r.voices };
      })(),
    };
  }

  function cleanHostInput(input: Partial<Host>, isUser: boolean, c: Awaited<ReturnType<typeof cfg>>) {
    const script = (input.script ?? []).map((s) => ({ text: String(s.text ?? "").trim().slice(0, 500), action: String(s.action ?? "idle"), seconds: s.seconds ? Number(s.seconds) : undefined })).filter((s) => s.text);
    const knowledge = (input.knowledge ?? []).map((k) => ({ title: String(k.title ?? "").slice(0, 80), content: String(k.content ?? "").slice(0, 20000) })).filter((k) => k.content.trim());
    if (isUser) {
      if (script.length > c.userScriptMaxLines) throw new AttuneError("SCRIPT_TOO_LONG", 400, { max: c.userScriptMaxLines });
      const chars = knowledge.reduce((a, k) => a + k.content.length, 0);
      if (chars > c.userKnowledgeMaxChars) throw new AttuneError("KNOWLEDGE_TOO_LONG", 400, { max: c.userKnowledgeMaxChars });
    }
    const name = String(input.name ?? "").trim().slice(0, 30);
    if (!name) throw new AttuneError("NAME_REQUIRED");
    return {
      name, avatarUrl: String(input.avatarUrl ?? ""), gender: String(input.gender ?? "female"), ethnicity: String(input.ethnicity ?? ""),
      language: String(input.language ?? "en"), replyLanguage: String(input.replyLanguage ?? "auto"), personality: String(input.personality ?? "sweet"),
      persona: String(input.persona ?? "").slice(0, 4000), voice: input.voice ?? {}, sceneKey: String(input.sceneKey ?? ""),
      actionMedia: input.actionMedia ?? {}, script, knowledge, greeting: String(input.greeting ?? "").slice(0, 300),
      thankTemplate: String(input.thankTemplate ?? "").slice(0, 200), replyIntervalSec: Math.max(3, Math.min(120, Number(input.replyIntervalSec ?? 8))),
      renderMode: ["browser", "tts", "video"].includes(String(input.renderMode)) ? String(input.renderMode) : "tts",
      updatedAt: new Date(),
    };
  }

  async function chargeUnit(host: Host, sessionId: string, unitIndex: number) {
    const price = await unitCredits();
    const rid = `live:${sessionId}:${unitIndex}`;
    const { fresh } = await ledger.hold(host.ownerId!, price, rid, "attune_live");
    await ledger.confirm(rid);
    // 按单位序号记,重复处理同一个单位时不会多记(多记会让后面的单位漏收)
    await db.update(attuneSessions).set({ unitsCharged: sql`greatest(${attuneSessions.unitsCharged}, ${unitIndex + 1})`, creditsCharged: sql`${attuneSessions.creditsCharged} + ${fresh ? price : 0}` })
      .where(eq(attuneSessions.id, sessionId));
  }

  const PERSONALITY: Record<string, string> = {
    sweet: "warm, sweet and affectionate", confident: "confident, witty and teasing", shy: "shy but curious and gentle",
    passionate: "passionate, energetic and expressive", intellectual: "calm, knowledgeable and articulate", funny: "funny, playful and quick-witted",
  };

  const api = {
    segmentSeconds, retrieve, eligibility, unitCredits,

    // ================= 观众 =================
    async liveHosts(locale: string) {
      const c = await cfg();
      if (!c.enabled) return [];
      const rows = await db.select().from(attuneHosts).where(and(eq(attuneHosts.status, "live"), eq(attuneHosts.isActive, true))).orderBy(isNotNull(attuneHosts.ownerId), asc(attuneHosts.sort));
      const scenes = await db.select().from(attuneScenes);
      return rows.map((h) => ({
        id: h.id, slug: h.slug, name: h.name, avatarUrl: h.avatarUrl, language: h.language, official: !h.ownerId,
        sceneUrl: scenes.find((s) => s.key === h.sceneKey)?.imageUrl ?? "", viewers: viewerCount(h.id), liveSince: h.liveSince,
        topic: h.script[0]?.text.slice(0, 60) ?? "", _locale: locale,
      }));
    },

    async room(slug: string, locale: string, viewerKey: string) {
      const c = await cfg();
      if (!c.enabled) throw new AttuneError("ATTUNE_DISABLED", 503);
      const h = await hostBySlug(slug);
      if (!h || !h.isActive || h.status === "banned") throw new AttuneError("HOST_NOT_FOUND", 404);
      api.heartbeat(h.id, viewerKey);
      const actions = await db.select().from(attuneActions).where(eq(attuneActions.isActive, true));
      const [scene] = h.sceneKey ? await db.select().from(attuneScenes).where(eq(attuneScenes.key, h.sceneKey)) : [];
      const gifts = await db.select().from(attuneGifts).where(eq(attuneGifts.isActive, true)).orderBy(asc(attuneGifts.sort));
      const renders = render ? await render.forHost(h) : new Map();
      const recent = h.sessionId ? await db.select().from(attuneEvents).where(and(eq(attuneEvents.hostId, h.id), eq(attuneEvents.sessionId, h.sessionId))).orderBy(desc(attuneEvents.seq)).limit(40) : [];
      return {
        host: { id: h.id, slug: h.slug, name: h.name, avatarUrl: h.avatarUrl, language: h.language, voice: h.voice, official: !h.ownerId, greeting: h.greeting },
        live: h.status === "live", liveSince: h.liveSince, serverNow: Date.now(),
        scene: scene ? { key: scene.key, imageUrl: scene.imageUrl } : null,
        script: h.script.map((s) => {
          const r = renders.get(s.text.trim());
          const ms = r?.audioUrl ? r.audioMs ?? 0 : 0;
          // 有合成语音时按真实音频时长 + 0.8 秒停顿排时间轴;否则按字数估算(浏览器朗读)
          return { text: s.text, action: s.action, seconds: ms ? Math.max(3, Math.ceil(ms / 1000 + 0.8)) : segmentSeconds(s), audioUrl: r?.audioUrl ?? null, videoUrl: r?.videoUrl ?? null };
        }),
        renderMode: render ? await render.modeOf(h) : "browser", renderVersion: render?.version(h.id) ?? 0,
        actions: Object.fromEntries(actions.map((a) => [a.key, { anim: a.anim, videoUrl: h.actionMedia[a.key] || a.videoUrl || null, label: pick(a.labels, locale) }])),
        gifts: gifts.map((g) => ({ id: g.id, label: pick(g.labels, locale), emoji: g.emoji, credits: g.credits, animation: g.animation })),
        events: await publicNames(recent.reverse()), viewers: viewerCount(h.id),
        rules: { questionPriceCredits: c.questionPriceCredits, cooldownSec: c.userMsgCooldownSec, purchasedOnlyGifts: c.giftsPurchasedOnly },
      };
    },

    heartbeat(hostId: string, viewerKey: string) {
      if (!viewers.has(hostId)) viewers.set(hostId, new Map());
      viewers.get(hostId)!.set(viewerKey, Date.now());
    },

    async events(hostId: string, after: number, viewerKey: string) {
      api.heartbeat(hostId, viewerKey);
      const h = await hostById(hostId);
      const rows = await db.select().from(attuneEvents).where(and(eq(attuneEvents.hostId, hostId), gt(attuneEvents.seq, after))).orderBy(asc(attuneEvents.seq)).limit(100);
      return { events: await publicNames(rows), live: h?.status === "live", viewers: viewerCount(hostId), serverNow: Date.now(), liveSince: h?.liveSince ?? null, renderVersion: render?.version(hostId) ?? 0 };
    },

    async postMessage(userId: string, displayName: string, hostId: string, text: string, requestId: string) {
      const c = await cfg();
      const h = await hostById(hostId);
      if (!c.enabled || !h || h.status !== "live") throw new AttuneError("NOT_LIVE", 409);
      const body = text.trim().slice(0, 300);
      if (!body) throw new AttuneError("EMPTY_MESSAGE");
      const key = `${userId}:${hostId}`;
      if (Date.now() - (lastMsgAt.get(key) ?? 0) < c.userMsgCooldownSec * 1000) throw new AttuneError("TOO_FAST", 429);
      if (c.questionPriceCredits > 0) {
        try {
          const h = await ledger.hold(userId, c.questionPriceCredits, requestId, "attune_message");
          if (!h.fresh) throw new AttuneError("DUPLICATE", 409);
          await ledger.confirm(requestId);
        } catch (e) { if (e instanceof InsufficientCreditsError) throw new AttuneError("INSUFFICIENT_CREDITS", 402); throw e; }
      }
      lastMsgAt.set(key, Date.now());
      return emit({ hostId, sessionId: h.sessionId, type: "chat", userId, name: displayName.slice(0, 30), text: body });
    },

    /** 打赏:只能用购买积分;不能打赏自己的主播;用户主播收入按 70% 记 coin */
    async gift(userId: string, displayName: string, hostId: string, giftId: string, requestId: string) {
      const c = await cfg();
      const h = await hostById(hostId);
      if (!c.enabled || !h || h.status !== "live") throw new AttuneError("NOT_LIVE", 409);
      if (h.ownerId && h.ownerId === userId) throw new AttuneError("SELF_GIFT_NOT_ALLOWED", 403);
      const [g] = await db.select().from(attuneGifts).where(and(eq(attuneGifts.id, giftId), eq(attuneGifts.isActive, true)));
      if (!g) throw new AttuneError("GIFT_NOT_FOUND", 404);
      try {
        await ledger.hold(userId, g.credits, requestId, "attune_gift", { purchasedOnly: c.giftsPurchasedOnly });
      } catch (e) {
        if (e instanceof InsufficientCreditsError) throw new AttuneError("INSUFFICIENT_PURCHASED_CREDITS", 402, { needed: e.needed, available: e.available });
        if ((e as Error).message === "REQUEST_ID_CONFLICT") throw new AttuneError("DUPLICATE", 409);
        throw e;
      }
      const [dup] = await db.select().from(attuneEvents).where(and(eq(attuneEvents.type, "gift"), sql`${attuneEvents.text} = ${"rid:" + requestId}`));
      await ledger.confirm(requestId);
      if (dup) return dup;
      const ev = await emit({ hostId, sessionId: h.sessionId, type: "gift", userId, name: displayName.slice(0, 30), text: `rid:${requestId}`, giftId: g.id, credits: g.credits });
      if (h.sessionId) await db.update(attuneSessions).set({ giftCredits: sql`${attuneSessions.giftCredits} + ${g.credits}` }).where(eq(attuneSessions.id, h.sessionId));
      if (h.ownerId) {
        const coinsMilli = Math.floor((g.credits * (100 - c.platformFeePct) * 1000) / 100 / c.coinCreditValue + 1e-6);
        await db.insert(coinLedger).values({
          userId: h.ownerId, requestId: `gift:${requestId}`, type: "gift_income", deltaMilli: coinsMilli,
          availableAt: new Date(Date.now() + c.coinFreezeDays * DAY), refType: "attune_event", refId: String(ev.seq),
          meta: { hostId, giftId: g.id, credits: g.credits, feePct: c.platformFeePct, fromUser: userId },
        }).onConflictDoNothing();
      }
      return ev;
    },

    /**
     * 知音嵌入版的打赏:观众在知音直播间送礼,按本站规则结算
     * (只能用购买积分(可设)、不能打赏自己、平台抽成、余下按 coin 记入主播钱包、冻结 N 天)。
     * toUserId 为空 = 官方主播,不产生 coin。
     */
    async externalGift(input: { fromUserId: string; toUserId: string | null; credits: number; giftName: string; roomId: string; requestId: string }) {
      const c = await cfg();
      if (!c.enabled) throw new AttuneError("ATTUNE_DISABLED", 503);
      if (!Number.isInteger(input.credits) || input.credits <= 0) throw new AttuneError("INVALID_GIFT", 400);
      if (input.toUserId && input.toUserId === input.fromUserId) throw new AttuneError("SELF_GIFT_NOT_ALLOWED", 403);
      const rid = `attune:gift:${input.requestId}`;
      let fresh: boolean;
      try {
        ({ fresh } = await ledger.hold(input.fromUserId, input.credits, rid, "attune_gift", { purchasedOnly: c.giftsPurchasedOnly }));
      } catch (e) {
        if (e instanceof InsufficientCreditsError) throw new AttuneError(c.giftsPurchasedOnly ? "INSUFFICIENT_PURCHASED_CREDITS" : "INSUFFICIENT_CREDITS", 402, { needed: e.needed, available: e.available });
        if ((e as Error).message === "REQUEST_ID_CONFLICT") throw new AttuneError("DUPLICATE", 409);
        throw e;
      }
      await ledger.confirm(rid);
      let coinsMilli = 0;
      if (input.toUserId) {
        coinsMilli = Math.floor((input.credits * (100 - c.platformFeePct) * 1000) / 100 / c.coinCreditValue + 1e-6);
        await db.insert(coinLedger).values({
          userId: input.toUserId, requestId: `gift:${rid}`, type: "gift_income", deltaMilli: coinsMilli,
          availableAt: new Date(Date.now() + c.coinFreezeDays * DAY), refType: "attune_room", refId: input.roomId.slice(0, 60),
          meta: { engine: "embedded", gift: input.giftName.slice(0, 60), credits: input.credits, feePct: c.platformFeePct, fromUser: input.fromUserId },
        }).onConflictDoNothing();
      }
      return { ok: true, coinsMilli, balance: (await ledger.balance(input.fromUserId)).total, replayed: !fresh };
    },

    // ================= 主播创作者(前台)=================
    async myHosts(userId: string) {
      return db.select().from(attuneHosts).where(and(eq(attuneHosts.ownerId, userId), ne(attuneHosts.status, "banned"))).orderBy(desc(attuneHosts.createdAt));
    },
    async createUserHost(userId: string, input: Partial<Host>, requestId: string) {
      const c = await cfg();
      const el = await eligibility(userId);
      if (!el.enabled) throw new AttuneError("ATTUNE_DISABLED", 503);
      if (!el.tierOk) throw new AttuneError("TIER_REQUIRED", 403, { requiredTier: el.requiredTier });
      if (el.hosts >= el.maxHosts) throw new AttuneError("HOST_LIMIT", 403, { maxHosts: el.maxHosts });
      const values = cleanHostInput(input, true, c);
      if (c.creationFeeCredits > 0) {
        try { if (!(await ledger.hold(userId, c.creationFeeCredits, requestId, "attune_create")).fresh) throw new AttuneError("DUPLICATE", 409); }
        catch (e) { if (e instanceof InsufficientCreditsError) throw new AttuneError("INSUFFICIENT_CREDITS", 402, { needed: e.needed }); throw e; }
      }
      try {
        const [h] = await db.insert(attuneHosts).values({ ...values, slug: `h-${crypto.randomBytes(5).toString("hex")}`, ownerId: userId, status: "offline" }).returning();
        if (c.creationFeeCredits > 0) await ledger.confirm(requestId);
        await render?.ensureHost(h!);
        return h!;
      } catch (e) {
        if (c.creationFeeCredits > 0) await ledger.refund(requestId, "create_failed");
        throw e;
      }
    },
    async updateUserHost(userId: string, hostId: string, input: Partial<Host>) {
      const h = await hostById(hostId);
      if (!h || h.ownerId !== userId || h.status === "banned") throw new AttuneError("HOST_NOT_FOUND", 404);
      const values = cleanHostInput({ ...h, ...input }, true, await cfg());
      const [u] = await db.update(attuneHosts).set(values).where(eq(attuneHosts.id, hostId)).returning();
      await render?.ensureHost(u!);
      return u!;
    },

    /** 开播:立即扣第一个 6 分钟 */
    async goLive(userId: string | null, hostId: string) {
      const c = await cfg();
      if (!c.enabled) throw new AttuneError("ATTUNE_DISABLED", 503);
      const h = await hostById(hostId);
      if (!h || h.status === "banned" || !h.isActive) throw new AttuneError("HOST_NOT_FOUND", 404);
      if (userId !== null && h.ownerId !== userId) throw new AttuneError("HOST_NOT_FOUND", 404);
      if (h.status === "live") return h;
      if (!h.script.length) throw new AttuneError("SCRIPT_REQUIRED");
      if (h.ownerId) {
        const el = await eligibility(h.ownerId);
        if (!el.tierOk) throw new AttuneError("TIER_REQUIRED", 403, { requiredTier: el.requiredTier });
        const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(attuneHosts).where(and(eq(attuneHosts.status, "live"), isNotNull(attuneHosts.ownerId)));
        if (Number(n) >= c.maxConcurrentUserLive) throw new AttuneError("CAPACITY_FULL", 503);
      }
      const [s] = await db.insert(attuneSessions).values({ hostId: h.id, ownerId: h.ownerId }).returning();
      if (h.ownerId) {
        try { await chargeUnit(h, s!.id, 0); } catch (e) {
          await db.update(attuneSessions).set({ endedAt: new Date(), endReason: "insufficient_credits" }).where(eq(attuneSessions.id, s!.id));
          if (e instanceof InsufficientCreditsError) throw new AttuneError("INSUFFICIENT_CREDITS", 402, { needed: e.needed });
          throw e;
        }
      }
      const [u] = await db.update(attuneHosts).set({ status: "live", liveSince: s!.startedAt, sessionId: s!.id }).where(eq(attuneHosts.id, h.id)).returning();
      await render?.ensureHost(u!);
      if (h.greeting) await emit({ hostId: h.id, sessionId: s!.id, type: "reply", name: h.name, text: h.greeting, ...(await speak(u!, h.greeting)) });
      return u!;
    },

    async stopLive(hostId: string, reason: string, userId?: string) {
      const h = await hostById(hostId);
      if (!h) throw new AttuneError("HOST_NOT_FOUND", 404);
      if (userId && h.ownerId !== userId) throw new AttuneError("HOST_NOT_FOUND", 404);
      if (h.status !== "live") return h;
      if (h.sessionId) {
        await db.update(attuneSessions).set({ endedAt: new Date(), endReason: reason, peakViewers: sql`greatest(${attuneSessions.peakViewers}, ${viewerCount(h.id)})` }).where(eq(attuneSessions.id, h.sessionId));
        await emit({ hostId: h.id, sessionId: h.sessionId, type: "system", text: `live_end:${reason}` });
      }
      const [u] = await db.update(attuneHosts).set({ status: "offline", liveSince: null, sessionId: null }).where(eq(attuneHosts.id, h.id)).returning();
      return u!;
    },

    /** 计费:每个 6 分钟单位开始时扣费;积分不足自动下播 */
    async billingTick(now = Date.now()) {
      const c = await cfg();
      const live = await db.select().from(attuneHosts).where(and(eq(attuneHosts.status, "live"), isNotNull(attuneHosts.ownerId)));
      if (!c.enabled) { for (const h of await db.select().from(attuneHosts).where(eq(attuneHosts.status, "live"))) await api.stopLive(h.id, "module_off"); return; }
      const unitMs = c.billingUnitMinutes * 60_000;
      for (const h of live) {
        if (!h.sessionId || !h.liveSince) continue;
        const [s] = await db.select().from(attuneSessions).where(eq(attuneSessions.id, h.sessionId));
        if (!s) continue;
        const due = Math.floor((now - s.startedAt.getTime()) / unitMs) + 1;
        let charged = s.unitsCharged;
        while (charged < due) {
          try { await chargeUnit(h, s.id, charged); charged++; }
          catch (e) {
            if (e instanceof InsufficientCreditsError) { await api.stopLive(h.id, "insufficient_credits"); break; }
            throw e;
          }
        }
        // 剩余积分不足 N 个单位时提醒主播本人
        const bal = await ledger.balance(h.ownerId!);
        const left = Math.floor(bal.total / (await unitCredits()));
        if (left < c.lowBalanceWarnUnits && h.status === "live") {
          const [warned] = await db.select().from(attuneEvents).where(and(eq(attuneEvents.sessionId, s.id), eq(attuneEvents.type, "system"), eq(attuneEvents.text, `low_balance:${charged}`)));
          if (!warned) await emit({ hostId: h.id, sessionId: s.id, type: "system", userId: h.ownerId, text: `low_balance:${charged}` });
        }
      }
    },

    /** 回复:每个主播按间隔挑一条粉丝消息(打赏优先、问题其次)回复 */
    async replyTick() {
      const c = await cfg();
      if (!c.enabled) return;
      const live = await db.select().from(attuneHosts).where(eq(attuneHosts.status, "live"));
      for (const h of live) {
        const [last] = await db.select().from(attuneEvents).where(and(eq(attuneEvents.hostId, h.id), eq(attuneEvents.type, "reply"))).orderBy(desc(attuneEvents.seq)).limit(1);
        if (last && Date.now() - last.createdAt.getTime() < h.replyIntervalSec * 1000) continue;
        const since = new Date(Date.now() - 3 * 60_000);
        const pending = await db.select().from(attuneEvents).where(and(eq(attuneEvents.hostId, h.id), inArray(attuneEvents.type, ["chat", "gift"]), eq(attuneEvents.handled, false))).orderBy(asc(attuneEvents.seq)).limit(50);
        const stale = pending.filter((e) => e.createdAt < since).map((e) => e.seq);
        if (stale.length) await db.update(attuneEvents).set({ handled: true }).where(inArray(attuneEvents.seq, stale));
        const fresh = pending.filter((e) => e.createdAt >= since);
        const target = fresh.find((e) => e.type === "gift") ?? fresh.find((e) => /[?？]/.test(e.text)) ?? fresh[0];
        if (!target) continue;
        await db.update(attuneEvents).set({ handled: true }).where(eq(attuneEvents.seq, target.seq));
        let text: string;
        let locale = h.language;
        if (target.type === "gift") {
          const [g] = target.giftId ? await db.select().from(attuneGifts).where(eq(attuneGifts.id, target.giftId)) : [];
          const giftName = g ? `${g.emoji} ${pick(g.labels, h.language)}` : "🎁";
          text = (h.thankTemplate || (h.language.startsWith("zh") ? "谢谢{name}送的{gift}!爱你哦 💕" : "Thank you {name} for the {gift}! 💕"))
            .replace("{name}", target.name).replace("{gift}", giftName);
        } else {
          const kb = retrieve(h.knowledge, target.text);
          const persona = `${h.persona || `You are ${h.name}, a live-streaming digital host.`}\nPersonality: ${PERSONALITY[h.personality] ?? PERSONALITY.sweet}. You are an adult. You are live on stream answering a viewer named ${target.name}. Keep the reply under ${c.maxReplyChars} characters, friendly and spoken-style.${kb.length ? `\nUse this knowledge if relevant:\n${kb.map((k) => `KB: ${k}`).join("\n")}` : ""}`;
          locale = h.replyLanguage === "auto" ? (/[㐀-鿿]/.test(target.text) ? "zh-CN" : h.language) : h.replyLanguage;
          try {
            const r = await deps.chat.chat({ persona, characterName: h.name, history: [], userText: target.text, locale, nickname: target.name });
            text = r.text.slice(0, c.maxReplyChars);
          } catch {
            continue; // 上游失败:跳过这条,不影响直播循环
          }
        }
        await emit({ hostId: h.id, sessionId: h.sessionId, type: "reply", name: h.name, text, replyTo: target.seq, ...(await speak(h, text, locale)) });
      }
    },

    // ================= 语音 / 口型视频渲染 =================
    async renders(hostId: string, userId?: string) {
      const h = await hostById(hostId);
      if (!h || (userId && h.ownerId !== userId)) throw new AttuneError("HOST_NOT_FOUND", 404);
      if (!render) return { mode: "browser", enabled: false, segments: [], quote: null };
      return { ...(await render.hostRenders(h)), quote: h.ownerId ? await render.quote(h) : null };
    },
    async rerender(hostId: string, opts: { userId?: string; force?: boolean } = {}) {
      const h = await hostById(hostId);
      if (!h || (opts.userId && h.ownerId !== opts.userId)) throw new AttuneError("HOST_NOT_FOUND", 404);
      if (!render) return { requeued: 0 };
      return render.rerender(h, !!opts.force && !opts.userId);
    },
    /** 用户保存前预估渲染费用 */
    async renderQuote(userId: string, input: Partial<Host>, hostId?: string) {
      if (!render) return null;
      const base = hostId ? await hostById(hostId) : undefined;
      if (base && base.ownerId !== userId) throw new AttuneError("HOST_NOT_FOUND", 404);
      const values = cleanHostInput({ ...(base ?? {}), name: "x", ...input }, true, await cfg());
      return render.quote({ ...(base ?? ({ id: "00000000-0000-0000-0000-000000000000", ownerId: userId } as Host)), ...values } as Host);
    },

    // ================= coin 钱包 =================
    async coinBalance(userId: string) {
      const now = new Date().toISOString();
      const [r] = await db.select({
        available: sql<number>`coalesce(sum(${coinLedger.deltaMilli}) filter (where ${coinLedger.availableAt} <= ${now}),0)::bigint`,
        frozen: sql<number>`coalesce(sum(${coinLedger.deltaMilli}) filter (where ${coinLedger.availableAt} > ${now}),0)::bigint`,
        earned: sql<number>`coalesce(sum(${coinLedger.deltaMilli}) filter (where ${coinLedger.type} = 'gift_income'),0)::bigint`,
      }).from(coinLedger).where(eq(coinLedger.userId, userId));
      const usd = await coinUsdCents();
      const availableMilli = Number(r?.available ?? 0);
      return {
        availableCoins: availableMilli / 1000, frozenCoins: Number(r?.frozen ?? 0) / 1000, earnedCoins: Number(r?.earned ?? 0) / 1000,
        coinUsdCents: usd, availableUsdCents: Math.floor((availableMilli / 1000) * usd + 1e-6),
      };
    },
    async coinHistory(userId: string) {
      return db.select().from(coinLedger).where(eq(coinLedger.userId, userId)).orderBy(desc(coinLedger.createdAt)).limit(50);
    },

    /** coin 提现 USDT:BEP20 最低 10、免手续费;TRC20 最低 20、每笔 1.5(均可在后台改) */
    async withdrawCoins(userId: string, network: "bep20" | "trc20", usdCents: number, requestId: string) {
      const c = await cfg();
      const rule = c.coinWithdraw[network];
      if (!rule) throw new AttuneError("INVALID_NETWORK");
      if (!Number.isInteger(usdCents) || usdCents < rule.minUsdCents) throw new AttuneError("BELOW_MINIMUM", 400, { minUsdCents: rule.minUsdCents });
      if (usdCents <= rule.feeUsdCents) throw new AttuneError("BELOW_MINIMUM", 400, { minUsdCents: rule.minUsdCents });
      const [p] = await db.select().from(affiliateProfiles).where(eq(affiliateProfiles.userId, userId));
      const address = network === "bep20" ? p?.bep20Address : p?.trc20Address;
      if (!address) throw new AttuneError("ADDRESS_REQUIRED");
      const cooldown = (await settings.get("affiliate")).addressCooldownHours;
      if (p?.addressUpdatedAt && Date.now() - p.addressUpdatedAt.getTime() < cooldown * 3600_000) throw new AttuneError("ADDRESS_COOLDOWN");
      const coinsMilli = Math.ceil((usdCents / (await coinUsdCents())) * 1000 - 1e-6);
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"coin:" + userId}))`).catch(() => {});
        const [dup] = await tx.select().from(coinLedger).where(eq(coinLedger.requestId, `cwd:${requestId}`));
        if (dup) return (await tx.select().from(withdrawals).where(eq(withdrawals.id, dup.refId!)))[0]!;
        const [r] = await tx.select({ s: sql<number>`coalesce(sum(${coinLedger.deltaMilli}) filter (where ${coinLedger.availableAt} <= now()),0)::bigint` }).from(coinLedger).where(eq(coinLedger.userId, userId));
        if (Number(r?.s ?? 0) < coinsMilli) throw new AttuneError("INSUFFICIENT_COINS");
        const [w] = await tx.insert(withdrawals).values({
          userId, source: "coins", network, address, amountCents: usdCents, feeCents: rule.feeUsdCents, netCents: usdCents - rule.feeUsdCents, coinsMilli,
          eta: new Date(Date.now() + DAY),
        }).returning();
        await tx.insert(coinLedger).values({ userId, requestId: `cwd:${requestId}`, type: "withdraw", deltaMilli: -coinsMilli, availableAt: new Date(), refType: "withdrawal", refId: w!.id });
        return w!;
      });
    },

    // ================= 后台 =================
    async adminHosts(kind: "official" | "user") {
      return db.select({
        host: attuneHosts, ownerEmail: users.email,
        sessions: sql<number>`(select count(*) from attune_sessions s where s.host_id = ${attuneHosts.id})::int`,
        liveMinutes: sql<number>`coalesce((select sum(extract(epoch from (coalesce(s.ended_at, now()) - s.started_at)))/60 from attune_sessions s where s.host_id = ${attuneHosts.id}),0)::int`,
        giftCredits: sql<number>`coalesce((select sum(s.gift_credits) from attune_sessions s where s.host_id = ${attuneHosts.id}),0)::int`,
      }).from(attuneHosts).leftJoin(users, eq(users.id, attuneHosts.ownerId))
        .where(kind === "official" ? isNull(attuneHosts.ownerId) : isNotNull(attuneHosts.ownerId)).orderBy(asc(attuneHosts.sort), desc(attuneHosts.createdAt));
    },
    async adminSaveHost(input: Partial<Host>, id?: string) {
      const values = cleanHostInput(input, false, await cfg());
      const extra = { isActive: input.isActive ?? true, sort: Number(input.sort ?? 0) };
      if (id) {
        const h = await hostById(id);
        if (!h) throw new AttuneError("HOST_NOT_FOUND", 404);
        const u = (await db.update(attuneHosts).set({ ...values, ...extra }).where(eq(attuneHosts.id, id)).returning())[0]!;
        await render?.ensureHost(u);
        return u;
      }
      const slug = String(input.slug ?? "").trim() || `o-${crypto.randomBytes(4).toString("hex")}`;
      if (!/^[a-z0-9-]{2,40}$/.test(slug)) throw new AttuneError("INVALID_SLUG");
      const created = (await db.insert(attuneHosts).values({ ...values, ...extra, slug }).returning())[0]!;
      await render?.ensureHost(created);
      return created;
    },
    async adminBanHost(id: string, banned: boolean) {
      const h = await hostById(id);
      if (!h) throw new AttuneError("HOST_NOT_FOUND", 404);
      if (banned && h.status === "live") await api.stopLive(id, "admin");
      await db.update(attuneHosts).set({ status: banned ? "banned" : "offline" }).where(eq(attuneHosts.id, id));
    },
    async setCreatorLimit(userId: string, maxHosts: number | null, note: string) {
      if (maxHosts === null) { await db.delete(attuneCreatorLimits).where(eq(attuneCreatorLimits.userId, userId)); return; }
      await db.insert(attuneCreatorLimits).values({ userId, maxHosts, note }).onConflictDoUpdate({ target: attuneCreatorLimits.userId, set: { maxHosts, note, updatedAt: new Date() } });
    },
    async creatorLimits() {
      return db.select({ userId: attuneCreatorLimits.userId, maxHosts: attuneCreatorLimits.maxHosts, note: attuneCreatorLimits.note, email: users.email })
        .from(attuneCreatorLimits).leftJoin(users, eq(users.id, attuneCreatorLimits.userId));
    },
    async sessions(limit = 200) {
      return db.select({ s: attuneSessions, name: attuneHosts.name, slug: attuneHosts.slug, ownerEmail: users.email })
        .from(attuneSessions).leftJoin(attuneHosts, eq(attuneHosts.id, attuneSessions.hostId)).leftJoin(users, eq(users.id, attuneSessions.ownerId))
        .orderBy(desc(attuneSessions.startedAt)).limit(limit);
    },
    async overview() {
      const today = new Date(); today.setUTCHours(0, 0, 0, 0);
      const c = await cfg();
      const [live] = await db.select({ official: sql<number>`count(*) filter (where ${attuneHosts.ownerId} is null)::int`, user: sql<number>`count(*) filter (where ${attuneHosts.ownerId} is not null)::int` })
        .from(attuneHosts).where(eq(attuneHosts.status, "live"));
      const [t] = await db.select({
        gifts: sql<number>`coalesce(sum(${attuneEvents.credits}) filter (where ${attuneEvents.type} = 'gift'),0)::int`,
        msgs: sql<number>`count(*) filter (where ${attuneEvents.type} = 'chat')::int`,
        replies: sql<number>`count(*) filter (where ${attuneEvents.type} = 'reply')::int`,
      }).from(attuneEvents).where(gte(attuneEvents.createdAt, today));
      const [bill] = await db.select({ credits: sql<number>`coalesce(sum(${attuneSessions.creditsCharged}),0)::int` }).from(attuneSessions).where(gte(attuneSessions.startedAt, today));
      const [coins] = await db.select({
        issued: sql<number>`coalesce(sum(${coinLedger.deltaMilli}) filter (where ${coinLedger.type} = 'gift_income'),0)::bigint`,
        outstanding: sql<number>`coalesce(sum(${coinLedger.deltaMilli}),0)::bigint`,
      }).from(coinLedger);
      const [userGifts] = await db.select({ s: sql<number>`coalesce(sum(${attuneEvents.credits}),0)::int` }).from(attuneEvents)
        .innerJoin(attuneHosts, eq(attuneHosts.id, attuneEvents.hostId)).where(and(eq(attuneEvents.type, "gift"), isNotNull(attuneHosts.ownerId), gte(attuneEvents.createdAt, today)));
      const usd = await coinUsdCents();
      let viewersNow = 0;
      for (const id of viewers.keys()) viewersNow += viewerCount(id);
      return {
        enabled: c.enabled, liveOfficial: Number(live?.official ?? 0), liveUser: Number(live?.user ?? 0), viewersNow,
        today: { giftCredits: Number(t?.gifts ?? 0), messages: Number(t?.msgs ?? 0), replies: Number(t?.replies ?? 0), billingCredits: Number(bill?.credits ?? 0), feeCredits: Math.floor((Number(userGifts?.s ?? 0) * c.platformFeePct) / 100) },
        coins: { issued: Number(coins?.issued ?? 0) / 1000, outstanding: Number(coins?.outstanding ?? 0) / 1000, outstandingUsdCents: Math.floor((Number(coins?.outstanding ?? 0) / 1000) * usd + 1e-6) },
      };
    },
    async libraries() {
      return {
        actions: await db.select().from(attuneActions).orderBy(asc(attuneActions.sort)),
        scenes: await db.select().from(attuneScenes).orderBy(asc(attuneScenes.sort)),
        gifts: await db.select().from(attuneGifts).orderBy(asc(attuneGifts.sort)),
      };
    },
    async saveAction(v: typeof attuneActions.$inferInsert) {
      if (!/^[a-z0-9_]{1,30}$/.test(v.key)) throw new AttuneError("INVALID_KEY");
      await db.insert(attuneActions).values(v).onConflictDoUpdate({ target: attuneActions.key, set: { labels: v.labels, anim: v.anim, videoUrl: v.videoUrl ?? null, isActive: v.isActive ?? true, sort: v.sort ?? 0 } });
    },
    async saveScene(v: typeof attuneScenes.$inferInsert) {
      if (!/^[a-z0-9_]{1,30}$/.test(v.key)) throw new AttuneError("INVALID_KEY");
      await db.insert(attuneScenes).values(v).onConflictDoUpdate({ target: attuneScenes.key, set: { labels: v.labels, imageUrl: v.imageUrl, isActive: v.isActive ?? true, sort: v.sort ?? 0 } });
    },
    async saveGift(v: typeof attuneGifts.$inferInsert, id?: string) {
      if (!(v.credits > 0)) throw new AttuneError("INVALID_PRICE");
      if (id) return (await db.update(attuneGifts).set(v).where(eq(attuneGifts.id, id)).returning())[0];
      return (await db.insert(attuneGifts).values(v).returning())[0];
    },
    /** 对账:coin 余额不应为负 */
    async reconcile() {
      const neg = await db.execute(sql`select user_id, sum(delta_milli)::bigint as bal from coin_ledger group by user_id having sum(delta_milli) < 0`);
      return { negativeCoinBalances: ((neg as any).rows ?? neg) as any[] };
    },
  };
  return api;
}

export type Attune = ReturnType<typeof createAttune>;
