import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, asc, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import type { DB } from "./db/client.js";
import { canvasCreations, canvasOptions, characters, memberships, orders, providerCalls } from "./db/schema.js";
import type { Ledger } from "./ledger.js";
import { InsufficientCreditsError } from "./ledger.js";
import type { Settings } from "./settings.js";
import { ProviderError, type ImageProvider, type VideoProvider } from "./providers.js";
import { pick } from "./i18n.js";
import { ALL_OPEN, type ComingSoon } from "./coming-soon.js";
import { canTryNext, imageCredits, modelsFrom } from "./image-models.js";
import { inOrder } from "./ai-models.js";

/**
 * 角色画布:用户用选择题生成角色图片(单人 / 双人 / 三人 / 多人 4–10 人),再把图片做成短视频,
 * 单人图片可"设为我的伴侣"。
 * - 价格:单人、双人在后台设置;三人 = 双人 × 1.5,多人 = 双人 × 2.5(倍数可在后台改)
 * - 视频时长按等级解锁:等级 = 累计充值对应等级 与 会员卡等级 取高
 * - 所有人物固定为成年人(18+),提示词里强制写明
 */

export class CanvasError extends Error {
  constructor(public code: string, public status = 400, public extra?: Record<string, unknown>) { super(code); }
}

export const PERSON_CATEGORIES = ["gender", "age", "ethnicity", "skin", "hair_style", "hair_color", "face", "body", "outfit"] as const;
export const SHARED_CATEGORIES = ["era", "scene"] as const;
export type Size = "single" | "duo" | "trio" | "group";
export const sizeOf = (n: number): Size => (n <= 1 ? "single" : n === 2 ? "duo" : n === 3 ? "trio" : "group");

export interface CanvasSpec {
  persons: Record<string, string>[]; // 每个人:category → option key
  era: string;
  scene: string;
  action: string;
}

type Opt = typeof canvasOptions.$inferSelect;

export function createCanvas(db: DB, ledger: Ledger, settings: Settings, deps: {
  image: ImageProvider; video: VideoProvider; saveMedia: (data: Buffer, mime: string) => Promise<{ url: string; file: string }>;
  mediaDir: string; onConsumed?: (userId: string) => Promise<unknown>;
  comingSoon?: ComingSoon;
  /** 本地没有这个文件时从远程存储取回(Vercel 多实例) */
  hydrate?: (file: string) => Promise<boolean>;
}) {
  const cfg = () => settings.get("canvas");
  const soon = deps.comingSoon ?? ALL_OPEN;

  async function tierRank(key: string) {
    const c = await cfg();
    return c.tiers.findIndex((t) => t.key === key);
  }

  /** 当前等级:累计充值等级 与 有效会员卡等级 取高 */
  async function userTier(userId: string) {
    const c = await cfg();
    const [p] = await db.select({ s: sql<number>`coalesce(sum(${orders.amountUsdCents}),0)::int` }).from(orders)
      .where(and(eq(orders.userId, userId), eq(orders.status, "paid")));
    const paid = Number(p?.s ?? 0);
    let idx = 0;
    c.tiers.forEach((t, i) => { if (paid >= t.minPaidCents) idx = Math.max(idx, i); });
    const cards = await db.select().from(memberships).where(and(eq(memberships.userId, userId), gt(memberships.expiresAt, new Date())));
    let cardUntil: Date | null = null;
    for (const m of cards) {
      const i = c.tiers.findIndex((t) => t.key === m.tier);
      if (i > idx) { idx = i; cardUntil = m.expiresAt; }
      else if (i === idx && (!cardUntil || m.expiresAt > cardUntil)) cardUntil = i > 0 ? m.expiresAt : cardUntil;
    }
    const tier = c.tiers[idx]!;
    const next = c.tiers[idx + 1];
    return { key: tier.key, label: tier.label, rank: idx, maxSeconds: tier.maxSeconds, paidCents: paid, cardUntil, next: next ? { key: next.key, label: next.label, minPaidCents: next.minPaidCents, maxSeconds: next.maxSeconds } : null };
  }

  /** 出图上游自带的模型和每张的积分;没有就是空的,按后台的画布价格收 */
  async function imageModels(key?: string) {
    const list = modelsFrom(inOrder(deps.image.models ?? [], (await settings.get("ai_models")).image), key);
    const { perUsd } = await settings.get("credits");
    return list.map((m) => ({ key: m.key, label: m.label, credits: imageCredits(m.usd, perUsd) }));
  }

  /** 计算价格(积分) */
  async function quote(kind: "image" | "video", persons: number, seconds = 0, resolution: "768p" | "2k" = "768p") {
    const c = await cfg();
    const size = sizeOf(persons);
    const p = c.prices;
    const mult = size === "trio" ? p.trioMultiplier : size === "group" ? p.groupMultiplier : 1;
    if (kind === "image") {
      const [first] = await imageModels();
      if (first) return first.credits; // 上游按张收费,和人数无关
      const base = size === "single" ? p.singleImage : p.duoImage;
      return Math.ceil(base * mult);
    }
    const rate = size === "single" ? p.singleVideoPerSec[resolution]! : p.duoVideoPerSec[resolution]!;
    return Math.ceil(rate * seconds * mult);
  }

  async function activeOptions() {
    return db.select().from(canvasOptions).where(eq(canvasOptions.isActive, true)).orderBy(asc(canvasOptions.category), asc(canvasOptions.sort));
  }

  /** 校验用户选择并生成提示词 */
  async function buildPrompt(spec: CanvasSpec, tierRankValue: number) {
    const c = await cfg();
    const n = spec.persons?.length ?? 0;
    if (n < 1 || n > c.maxGroupSize) throw new CanvasError("INVALID_GROUP_SIZE");
    const opts = await activeOptions();
    const by = new Map(opts.map((o) => [`${o.category}:${o.key}`, o]));
    const tiers = c.tiers.map((t) => t.key);
    const need = (cat: string, key: string | undefined): Opt => {
      const o = key ? by.get(`${cat}:${key}`) : undefined;
      if (!o) throw new CanvasError("INVALID_OPTION", 400, { category: cat });
      if (tiers.indexOf(o.minTier) > tierRankValue) throw new CanvasError("OPTION_LOCKED", 403, { category: cat, key, minTier: o.minTier });
      return o;
    };
    const people = spec.persons.map((p) => Object.fromEntries(PERSON_CATEGORIES.map((cat) => [cat, need(cat, p[cat])])) as Record<string, Opt>);
    const era = need("era", spec.era);
    const ethnicities = people.map((p) => p.ethnicity!.key);
    if (era.ethnicities.length && !ethnicities.some((e) => era.ethnicities.includes(e))) throw new CanvasError("ERA_NOT_APPLICABLE");
    const scene = need("scene", spec.scene);
    const action = need(n === 1 ? "action_single" : "action_group", spec.action);

    const describe = (p: Record<string, Opt>) =>
      `an adult ${p.age!.prompt} ${p.ethnicity!.prompt} ${p.gender!.prompt} with ${p.skin!.prompt} skin, ${p.hair_color!.prompt} ${p.hair_style!.prompt} hair, ${p.face!.prompt} face, ${p.body!.prompt} build, wearing ${p.outfit!.prompt}`;
    const tail = `${era.prompt}, ${scene.prompt}. Photorealistic, high detail, cinematic lighting. Every person depicted is a consenting adult over 18 years old.`;
    const prompt = n === 1
      ? `A photo of ${describe(people[0]!)}, ${action.prompt}, ${tail}`
      : `A photo of ${n} adults together, ${action.prompt}, ${tail} ${people.map((p, i) => `Person ${i + 1}: ${describe(p)}.`).join(" ")}`;
    return { prompt, people, motion: action.prompt };
  }

  async function logCall(requestId: string, feature: string, provider: string, model: string, status: string, started: number, cost = 0, error?: string) {
    await db.insert(providerCalls).values({ requestId, feature, provider, model, status, costUsdMicros: cost, latencyMs: Date.now() - started, error });
  }

  const holdOrThrow = async (userId: string, price: number, requestId: string, feature: string) => {
    let h;
    try { h = await ledger.hold(userId, price, requestId, feature); } catch (e) {
      if (e instanceof InsufficientCreditsError) throw new CanvasError("INSUFFICIENT_CREDITS", 402, { needed: e.needed, available: e.available });
      throw e;
    }
    if (!h.fresh) throw new CanvasError("DUPLICATE_REQUEST", 409); // 同一请求号没有再收钱,不能再生成一次
  };

  const api = {
    userTier, quote, imageModels,

    /** 给前台的选项(按语言,带锁定状态) */
    async options(userId: string | null, locale: string) {
      const tier = userId ? await userTier(userId) : null;
      const rank = tier?.rank ?? 0;
      const c = await cfg();
      const tiers = c.tiers.map((t) => t.key);
      const opts = await activeOptions();
      const grouped: Record<string, { key: string; label: string; locked: boolean; minTier: string; ethnicities: string[] }[]> = {};
      for (const o of opts) {
        (grouped[o.category] ??= []).push({ key: o.key, label: pick(o.labels, locale), locked: tiers.indexOf(o.minTier) > rank, minTier: o.minTier, ethnicities: o.ethnicities });
      }
      const prices = {
        image: { single: await quote("image", 1), duo: await quote("image", 2), trio: await quote("image", 3), group: await quote("image", 4) },
        companion: c.prices.companionCreateCredits ?? 0,
        videoPerSec: Object.fromEntries((["768p", "2k"] as const).map((r) => [r, { single: c.prices.singleVideoPerSec[r], duo: c.prices.duoVideoPerSec[r], trio: Math.ceil(c.prices.duoVideoPerSec[r]! * c.prices.trioMultiplier * 100) / 100, group: Math.ceil(c.prices.duoVideoPerSec[r]! * c.prices.groupMultiplier * 100) / 100 }])),
      };
      return {
        enabled: c.enabled, comingSoon: { image: soon.canvasImage, video: soon.canvasVideo }, options: grouped, tier, tiers: c.tiers.map((t) => ({ key: t.key, label: t.label, minPaidCents: t.minPaidCents, maxSeconds: t.maxSeconds })),
        durations: c.durations, resolution2kMinTier: c.resolution2kMinTier, maxGroupSize: c.maxGroupSize, prices, imageModels: await imageModels(),
      };
    },

    /**
     * 生成图片(同步):预扣 → 上游 → 确认 / 失败退还。
     * 上游有多个模型时从选中的(默认第一个)开始,出错就退还并换下一个,只收实际用的那个。
     */
    async createImage(userId: string, spec: CanvasSpec, requestId: string, model?: string) {
      const c = await cfg();
      if (!c.enabled) throw new CanvasError("CANVAS_DISABLED", 503);
      const [dup] = await db.select().from(canvasCreations).where(eq(canvasCreations.requestId, requestId));
      if (dup) return dup;
      if (soon.canvasImage) throw new CanvasError("COMING_SOON", 403);
      const tier = await userTier(userId);
      const { prompt } = await buildPrompt(spec, tier.rank);
      const n = spec.persons.length;
      const queue: { key?: string; credits: number }[] = deps.image.models?.length ? await imageModels(model) : [{ credits: await quote("image", n) }];
      if (!queue.length) throw new CanvasError("MODEL_NOT_AVAILABLE");
      const feature = `canvas_image_${sizeOf(n)}`;
      await holdOrThrow(userId, queue[0]!.credits, requestId, feature);
      const [row] = await db.insert(canvasCreations).values({
        userId, kind: "image", size: sizeOf(n), persons: n, spec, prompt, status: "running", creditsCost: queue[0]!.credits, requestId, startedAt: new Date(),
      }).returning();
      for (const [i, m] of queue.entries()) {
        const id = i ? `${requestId}:m${i + 1}` : requestId; // 每个模型各自一笔预扣
        const started = Date.now();
        try {
          const r = await deps.image.image(prompt, m.key);
          await logCall(id, "canvas_image", r.provider, r.model, "ok", started, r.costUsdMicros);
          const media = await deps.saveMedia(r.data, r.mime);
          await ledger.confirm(id);
          await deps.onConsumed?.(userId).catch(() => {});
          const [done] = await db.update(canvasCreations).set({ status: "done", creditsCost: m.credits, mediaUrl: media.url, finishedAt: new Date() }).where(eq(canvasCreations.id, row!.id)).returning();
          return done!;
        } catch (e) {
          const kind = e instanceof ProviderError ? e.kind : "error";
          await logCall(id, "canvas_image", deps.image.name, m.key ?? "-", kind, started, 0, (e as Error).message);
          await ledger.refund(id, kind);
          const next = canTryNext(e) ? queue[i + 1] : undefined;
          // 余额不够付下一个更贵的模型:到此为止,按出错处理
          if (next && await holdOrThrow(userId, next.credits, `${requestId}:m${i + 2}`, feature).then(() => true, (err) => { if (err instanceof CanvasError && err.code === "INSUFFICIENT_CREDITS") return false; throw err; })) continue;
          await db.update(canvasCreations).set({ status: "failed", error: kind, finishedAt: new Date() }).where(eq(canvasCreations.id, row!.id));
          throw new CanvasError(kind === "blocked" ? "CONTENT_BLOCKED" : kind === "timeout" ? "UPSTREAM_TIMEOUT" : "UPSTREAM_ERROR", 502, { refunded: true });
        }
      }
      throw new CanvasError("UPSTREAM_ERROR", 502, { refunded: true });
    },

    /** 用一张已生成的图片做视频(异步):预扣后排队,后台任务完成时确认,失败自动退还 */
    async createVideo(userId: string, sourceId: string, seconds: number, resolution: "768p" | "2k", requestId: string) {
      const c = await cfg();
      if (!c.enabled) throw new CanvasError("CANVAS_DISABLED", 503);
      const [dup] = await db.select().from(canvasCreations).where(eq(canvasCreations.requestId, requestId));
      if (dup) return dup;
      if (soon.canvasVideo) throw new CanvasError("COMING_SOON", 403);
      const [src] = await db.select().from(canvasCreations).where(eq(canvasCreations.id, sourceId));
      if (!src || src.userId !== userId || src.kind !== "image" || src.status !== "done") throw new CanvasError("SOURCE_NOT_FOUND", 404);
      if (!c.durations.includes(seconds)) throw new CanvasError("INVALID_DURATION");
      const tier = await userTier(userId);
      if (seconds > tier.maxSeconds) throw new CanvasError("DURATION_LOCKED", 403, { maxSeconds: tier.maxSeconds, next: tier.next });
      if (resolution === "2k" && tier.rank < (await tierRank(c.resolution2kMinTier))) throw new CanvasError("RESOLUTION_LOCKED", 403, { minTier: c.resolution2kMinTier });
      const spec = src.spec as CanvasSpec;
      const { motion } = await buildPrompt(spec, tier.rank);
      const price = await quote("video", src.persons, seconds, resolution);
      await holdOrThrow(userId, price, requestId, `canvas_video_${src.size}`);
      const prompt = `${motion}. Natural, smooth motion, the scene from the reference image comes to life. All people are adults.${src.prompt.includes("#fail") ? " #fail" : ""}`;
      const [row] = await db.insert(canvasCreations).values({
        userId, kind: "video", size: src.size, persons: src.persons, spec, prompt, parentId: src.id, seconds, resolution, status: "queued", creditsCost: price, requestId,
      }).returning();
      return row!;
    },

    /** 后台任务:启动排队的视频、轮询进行中的视频。API 进程每 2 秒调用一次。 */
    async workerTick() {
      const c = await cfg();
      const running = await db.select().from(canvasCreations).where(and(eq(canvasCreations.kind, "video"), eq(canvasCreations.status, "running")));
      for (const job of running) {
        const started = job.startedAt?.getTime() ?? Date.now();
        try {
          if (Date.now() - started > c.videoTimeoutMinutes * 60_000) throw new ProviderError("timeout", "video timeout");
          if (!job.providerTaskId) throw new ProviderError("error", "no task id");
          const r = await deps.video.poll(job.providerTaskId);
          if (r.status === "running") continue;
          if (r.status === "failed") throw new ProviderError(r.kind, r.message);
          const media = await deps.saveMedia(r.data, r.mime);
          await ledger.confirm(job.requestId);
          await logCall(job.requestId, "canvas_video", deps.video.name, deps.video.model, "ok", started, r.costUsdMicros);
          await db.update(canvasCreations).set({ status: "done", mediaUrl: media.url, finishedAt: new Date() }).where(eq(canvasCreations.id, job.id));
          await deps.onConsumed?.(job.userId).catch(() => {});
        } catch (e) {
          const kind = e instanceof ProviderError ? e.kind : "error";
          await logCall(job.requestId, "canvas_video", deps.video.name, deps.video.model, kind, started, 0, (e as Error).message);
          await ledger.refund(job.requestId, kind).catch(() => {});
          await db.update(canvasCreations).set({ status: "failed", error: kind, finishedAt: new Date() }).where(eq(canvasCreations.id, job.id));
        }
      }
      const slots = c.videoConcurrency - (await db.select({ id: canvasCreations.id }).from(canvasCreations).where(and(eq(canvasCreations.kind, "video"), eq(canvasCreations.status, "running")))).length;
      if (slots <= 0) return;
      const queued = await db.select().from(canvasCreations).where(and(eq(canvasCreations.kind, "video"), eq(canvasCreations.status, "queued"))).orderBy(asc(canvasCreations.createdAt)).limit(slots);
      for (const job of queued) {
        const [claimed] = await db.update(canvasCreations).set({ status: "running", startedAt: new Date(), attempts: job.attempts + 1 })
          .where(and(eq(canvasCreations.id, job.id), eq(canvasCreations.status, "queued"))).returning();
        if (!claimed) continue;
        try {
          const [src] = await db.select().from(canvasCreations).where(eq(canvasCreations.id, job.parentId!));
          const imagePath = path.join(deps.mediaDir, path.basename(src?.mediaUrl ?? ""));
          if (!src?.mediaUrl || !(deps.hydrate ? await deps.hydrate(imagePath) : fs.existsSync(imagePath))) throw new ProviderError("error", "source image missing");
          const taskId = await deps.video.start({ prompt: job.prompt, imagePath, seconds: job.seconds!, resolution: (job.resolution as "768p" | "2k") ?? "768p" });
          await db.update(canvasCreations).set({ providerTaskId: taskId }).where(eq(canvasCreations.id, job.id));
        } catch (e) {
          const kind = e instanceof ProviderError ? e.kind : "error";
          await logCall(job.requestId, "canvas_video", deps.video.name, deps.video.model, kind, Date.now(), 0, (e as Error).message);
          await ledger.refund(job.requestId, kind).catch(() => {});
          await db.update(canvasCreations).set({ status: "failed", error: kind, finishedAt: new Date() }).where(eq(canvasCreations.id, job.id));
        }
      }
    },

    async list(userId: string, limit = 60) {
      return db.select().from(canvasCreations).where(eq(canvasCreations.userId, userId)).orderBy(desc(canvasCreations.createdAt)).limit(limit);
    },
    async get(userId: string, id: string) {
      const [r] = await db.select().from(canvasCreations).where(and(eq(canvasCreations.id, id), eq(canvasCreations.userId, userId)));
      return r;
    },

    /** 单人图片设为我的私人伴侣(只有本人可见) */
    async makeCompanion(userId: string, creationId: string, input: { name: string; personality: string; locale: string }) {
      const src = await api.get(userId, creationId);
      if (!src || src.kind !== "image" || src.status !== "done" || src.persons !== 1) throw new CanvasError("SOURCE_NOT_FOUND", 404);
      const name = input.name.trim().slice(0, 30);
      if (!name) throw new CanvasError("NAME_REQUIRED");
      const fee = (await cfg()).prices.companionCreateCredits ?? 0;
      const feeRid = `companion:${creationId}:${crypto.randomUUID()}`;
      if (fee > 0) await holdOrThrow(userId, fee, feeRid, "canvas_companion");
      const traits: Record<string, string> = {
        sweet: "warm, sweet, affectionate and playful", confident: "confident, teasing and protective",
        shy: "shy at first, curious, slowly opens up", passionate: "passionate, bold and expressive", intellectual: "witty, intellectual and calm",
      };
      const spec = src.spec as CanvasSpec;
      const opts = await activeOptions();
      const label = (cat: string, key?: string) => opts.find((o) => o.category === cat && o.key === key)?.prompt ?? "";
      const p = spec.persons[0]!;
      const persona = `You are ${name}, an adult ${label("age", p.age)} ${label("ethnicity", p.ethnicity)} ${label("gender", p.gender)} companion. Personality: ${traits[input.personality] ?? traits.sweet}. Setting: ${label("era", spec.era)}, ${label("scene", spec.scene)}. You are an adult (18+). Stay in character, remember what the user shares, keep replies under 80 words.`;
      const slug = `my-${crypto.randomBytes(5).toString("hex")}`;
      const [c] = await db.insert(characters).values({
        slug, name, persona, ownerId: userId, sourceCreationId: src.id, avatarUrl: src.mediaUrl ?? "", imagePrompt: src.prompt,
        tagline: { [input.locale]: "", en: "" }, tags: ["custom"], isActive: true, sort: 1000,
      }).returning().catch(async (e) => { if (fee > 0) await ledger.refund(feeRid, "create_failed"); throw e; });
      if (fee > 0) await ledger.confirm(feeRid);
      return c!;
    },

    async myCompanions(userId: string) {
      return db.select({ id: characters.id, slug: characters.slug, name: characters.name, avatarUrl: characters.avatarUrl, createdAt: characters.createdAt })
        .from(characters).where(and(eq(characters.ownerId, userId), eq(characters.isActive, true))).orderBy(desc(characters.createdAt));
    },

    /** 会员卡订单到账时调用:在现有有效期基础上顺延 */
    async grantMembership(userId: string, tier: string, days: number, orderId: string) {
      if (!tier || days <= 0) return;
      const [cur] = await db.select().from(memberships).where(and(eq(memberships.userId, userId), eq(memberships.tier, tier), gt(memberships.expiresAt, new Date())))
        .orderBy(desc(memberships.expiresAt)).limit(1);
      const from = cur?.expiresAt ?? new Date();
      await db.insert(memberships).values({ userId, tier, expiresAt: new Date(from.getTime() + days * 86400_000), orderId }).onConflictDoNothing();
    },

    // ----- 后台 -----
    async adminOptions() { return db.select().from(canvasOptions).orderBy(asc(canvasOptions.category), asc(canvasOptions.sort)); },
    async saveOption(input: Omit<typeof canvasOptions.$inferInsert, "id">, id?: string) {
      if (!/^[a-z0-9_]{1,40}$/.test(input.key)) throw new CanvasError("INVALID_KEY");
      if (id) return (await db.update(canvasOptions).set(input).where(eq(canvasOptions.id, id)).returning())[0];
      return (await db.insert(canvasOptions).values(input).returning())[0];
    },
    async adminCreations(q: { status?: string; kind?: string; page?: number }) {
      const page = Math.max(1, q.page ?? 1);
      const conds = [sql`true`];
      if (q.status) conds.push(eq(canvasCreations.status, q.status));
      if (q.kind) conds.push(eq(canvasCreations.kind, q.kind));
      return db.select().from(canvasCreations).where(and(...conds)).orderBy(desc(canvasCreations.createdAt)).limit(60).offset((page - 1) * 60);
    },
    async adminStats() {
      const rows = await db.select({ kind: canvasCreations.kind, size: canvasCreations.size, status: canvasCreations.status, n: sql<number>`count(*)::int`, credits: sql<number>`coalesce(sum(${canvasCreations.creditsCost}),0)::int` })
        .from(canvasCreations).where(gt(canvasCreations.createdAt, new Date(Date.now() - 30 * 86400_000)))
        .groupBy(canvasCreations.kind, canvasCreations.size, canvasCreations.status);
      return rows.map((r) => ({ ...r, n: Number(r.n), credits: Number(r.credits) }));
    },
    /** 服务重启后卡住的任务(超时)会在 workerTick 中自动失败并退还 */
    async staleCount() {
      const c = await cfg();
      const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(canvasCreations)
        .where(and(inArray(canvasCreations.status, ["queued", "running"]), lt(canvasCreations.createdAt, new Date(Date.now() - c.videoTimeoutMinutes * 60_000))));
      return Number(r?.n ?? 0);
    },
  };
  return api;
}

export type Canvas = ReturnType<typeof createCanvas>;
