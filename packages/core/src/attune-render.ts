import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, asc, eq, inArray, lt, sql } from "drizzle-orm";
import type { DB } from "./db/client.js";
import { attuneHosts, attuneRenders, providerCalls } from "./db/schema.js";
import type { Ledger } from "./ledger.js";
import { InsufficientCreditsError } from "./ledger.js";
import type { Settings } from "./settings.js";
import type { AvatarVideoProvider, TtsProvider } from "./media-providers.js";
import { estimateSpeechSeconds } from "./media-providers.js";
import { ProviderError, download } from "./providers.js";

/**
 * 知音 Attune 的语音 / 口型视频渲染。
 * - 主播保存或开播时,把循环口播的每一段排进渲染队列;后台任务先合成语音,再(需要时)生成口型视频
 * - 同一主播、同样的文字 + 音色 + 形象只渲染一次(缓存),改了哪段只重做哪段
 * - 官方主播不收费;用户主播按"每 100 字 X 积分 + 视频每秒 Y 积分"扣费(后台可设),失败自动退还
 * - 粉丝回复的语音是即时合成的(包含在开播费里),不做口型视频(实时口型需要流式数字人服务,下一步再接)
 */

type Host = typeof attuneHosts.$inferSelect;
type Render = typeof attuneRenders.$inferSelect;

export function createRenderer(db: DB, ledger: Ledger, settings: Settings, deps: {
  tts: TtsProvider; avatar: AvatarVideoProvider;
  /** 语音 / 口型视频有没有接真实服务(默认当作有)。没接的不把占位的假声音、假视频给观众,也不收费 */
  live?: { voice: boolean; video: boolean };
  saveMedia: (data: Buffer, mime: string) => Promise<{ url: string; file: string }>;
  resolveLocal: (url: string) => string | null;
  /** 本机没有这个文件时,从远程副本取回来;返回最后有没有 */
  hydrate?: (file: string) => Promise<boolean>;
}) {
  const cfg = () => settings.get("render");
  const live = deps.live ?? { voice: true, video: true };
  const versions = new Map<string, number>(); // hostId → 渲染进度版本号(观众端据此刷新直播间)
  const bump = (hostId: string) => versions.set(hostId, (versions.get(hostId) ?? 0) + 1);

  const voiceOf = (h: Host) => h.voice?.id ?? "";
  const speedOf = (h: Host) => Number(h.voice?.rate ?? 1) || 1;
  function cacheKey(h: Host, text: string) {
    return crypto.createHash("sha256").update([h.id, text, h.language, voiceOf(h), speedOf(h), h.avatarUrl, deps.tts.name, deps.avatar.name].join("|")).digest("hex");
  }
  function modeOf(h: Host, c: Awaited<ReturnType<typeof cfg>>) {
    if (!c.enabled || !live.voice) return "browser";
    if (h.renderMode === "video" && !live.video) return "tts";
    if (h.ownerId && h.renderMode === "video" && !c.allowUserVideo) return "tts";
    return h.renderMode;
  }
  const ttsCredits = (text: string, c: Awaited<ReturnType<typeof cfg>>) => Math.ceil((text.length / 100) * c.ttsCreditsPer100Chars);
  const videoCredits = (ms: number, c: Awaited<ReturnType<typeof cfg>>) => Math.ceil((ms / 1000) * c.videoCreditsPerSec);

  async function logCall(requestId: string, feature: string, provider: string, model: string, status: string, started: number, cost = 0, error?: string) {
    await db.insert(providerCalls).values({ requestId, provider, model, feature, status, costUsdMicros: cost, latencyMs: Date.now() - started, error: error?.slice(0, 500) }).catch(() => {});
  }

  /** 把一个本地或远程地址变成本地文件路径(远程的先下载到临时目录) */
  async function localFile(url: string, remote: boolean) {
    if (!url) return null;
    const p = deps.resolveLocal(url);
    if (p && (deps.hydrate ? await deps.hydrate(p) : fs.existsSync(p))) return { file: p, temp: false };
    if (remote && /^https?:/.test(url)) {
      const data = await download(url);
      const f = path.join(os.tmpdir(), `ai4sex-${crypto.randomUUID()}${path.extname(new URL(url).pathname) || ".jpg"}`);
      fs.writeFileSync(f, data);
      return { file: f, temp: true };
    }
    return null;
  }

  async function charge(row: Render, kind: "tts" | "video", amount: number) {
    if (!row.ownerId || amount <= 0) return null;
    const rid = `render:${kind}:${row.id}:${row.attempts}`;
    await ledger.hold(row.ownerId, amount, rid, `attune_render_${kind}`);
    return rid;
  }

  async function doTts(row: Render) {
    const c = await cfg();
    const started = Date.now();
    let rid: string | null = null;
    try {
      rid = await charge(row, "tts", ttsCredits(row.text, c));
    } catch (e) {
      if (e instanceof InsufficientCreditsError) {
        await db.update(attuneRenders).set({ status: "failed", error: "INSUFFICIENT_CREDITS", updatedAt: new Date() }).where(eq(attuneRenders.id, row.id));
        return;
      }
      throw e;
    }
    const [h] = await db.select().from(attuneHosts).where(eq(attuneHosts.id, row.hostId));
    try {
      const r = await deps.tts.synth({ text: row.text, voiceId: row.voiceId, speed: h ? speedOf(h) : 1, language: row.language });
      const saved = await deps.saveMedia(r.data, r.mime);
      if (rid) await ledger.confirm(rid);
      const credits = rid ? ttsCredits(row.text, c) : 0;
      await logCall(`render:${row.id}`, "attune_tts", r.provider, r.model, "ok", started, r.costUsdMicros);
      const [u] = await db.update(attuneRenders).set({
        audioUrl: saved.url, audioMs: r.ms, ttsProvider: `${r.provider}/${r.model}`, status: "queued", error: null,
        costUsdMicros: sql`${attuneRenders.costUsdMicros} + ${r.costUsdMicros}`, creditsCharged: sql`${attuneRenders.creditsCharged} + ${credits}`, updatedAt: new Date(),
      }).where(eq(attuneRenders.id, row.id)).returning();
      bump(row.hostId);
      return u;
    } catch (e) {
      if (rid) await ledger.refund(rid, "tts_failed").catch(() => {});
      const kind = e instanceof ProviderError ? e.kind : "error";
      await logCall(`render:${row.id}`, "attune_tts", deps.tts.name, deps.tts.model, kind, started, 0, (e as Error).message);
      await db.update(attuneRenders).set({ status: "failed", error: `TTS_${kind.toUpperCase()}: ${(e as Error).message}`.slice(0, 300), updatedAt: new Date() }).where(eq(attuneRenders.id, row.id));
    }
  }

  async function startVideo(row: Render) {
    const c = await cfg();
    const finish = async (note: string) => {
      await db.update(attuneRenders).set({ status: "done", videoNote: note, updatedAt: new Date() }).where(eq(attuneRenders.id, row.id));
      bump(row.hostId);
    };
    if ((row.audioMs ?? 0) > c.maxVideoSegmentSec * 1000) return finish("TOO_LONG");
    const img = await localFile(row.avatarUrl, !row.ownerId).catch(() => null); // 用户主播只用本站图片:不替用户去抓任意网址(可能指向内网)
    const audio = row.audioUrl ? deps.resolveLocal(row.audioUrl) : null;
    if (!img) return finish("NO_AVATAR");
    if (!audio || !fs.existsSync(audio)) return finish("NO_AUDIO");
    let rid: string | null = null;
    try {
      rid = await charge(row, "video", videoCredits(row.audioMs ?? 0, c));
    } catch (e) {
      if (img.temp) fs.rmSync(img.file, { force: true });
      if (e instanceof InsufficientCreditsError) return finish("INSUFFICIENT_CREDITS");
      throw e;
    }
    try {
      const taskId = await deps.avatar.start({ imagePath: img.file, imageUrl: row.avatarUrl, audioPath: audio, audioUrl: row.audioUrl!, seconds: (row.audioMs ?? 0) / 1000, prompt: "A friendly live-stream host talking naturally to the camera, subtle head movement" });
      await db.update(attuneRenders).set({ status: "video", videoTaskId: taskId, videoProvider: `${deps.avatar.name}/${deps.avatar.model}`, startedAt: new Date(), updatedAt: new Date() }).where(eq(attuneRenders.id, row.id));
    } catch (e) {
      if (rid) await ledger.refund(rid, "video_failed").catch(() => {});
      await logCall(`render:${row.id}`, "attune_avatar_video", deps.avatar.name, deps.avatar.model, e instanceof ProviderError ? e.kind : "error", Date.now(), 0, (e as Error).message);
      await finish(`VIDEO_FAILED: ${(e as Error).message}`.slice(0, 300));
    } finally {
      if (img.temp) setTimeout(() => fs.rmSync(img.file, { force: true }), 10 * 60_000).unref?.();
    }
  }

  async function pollVideo(row: Render) {
    const c = await cfg();
    const rid = row.ownerId ? `render:video:${row.id}:${row.attempts}` : null;
    const fail = async (note: string, kind = "error") => {
      if (rid) await ledger.refund(rid, "video_failed").catch(() => {});
      await logCall(`render:${row.id}`, "attune_avatar_video", deps.avatar.name, deps.avatar.model, kind, row.startedAt?.getTime() ?? Date.now(), 0, note);
      await db.update(attuneRenders).set({ status: "done", videoNote: note.slice(0, 300), updatedAt: new Date() }).where(eq(attuneRenders.id, row.id));
      bump(row.hostId);
    };
    if (row.startedAt && Date.now() - row.startedAt.getTime() > c.timeoutMinutes * 60_000) return fail("TIMEOUT", "timeout");
    const p = await deps.avatar.poll(row.videoTaskId!);
    if (p.status === "running") return;
    if (p.status === "failed") return fail(`VIDEO_${p.kind.toUpperCase()}: ${p.message}`, p.kind);
    const saved = await deps.saveMedia(p.data, p.mime);
    if (rid) await ledger.confirm(rid).catch(() => {});
    const credits = rid ? videoCredits(row.audioMs ?? 0, c) : 0;
    await logCall(`render:${row.id}`, "attune_avatar_video", deps.avatar.name, deps.avatar.model, "ok", row.startedAt?.getTime() ?? Date.now(), p.costUsdMicros);
    await db.update(attuneRenders).set({
      status: "done", videoUrl: saved.url, videoNote: null, costUsdMicros: sql`${attuneRenders.costUsdMicros} + ${p.costUsdMicros}`,
      creditsCharged: sql`${attuneRenders.creditsCharged} + ${credits}`, updatedAt: new Date(),
    }).where(eq(attuneRenders.id, row.id));
    bump(row.hostId);
  }

  const api = {
    version: (hostId: string) => versions.get(hostId) ?? 0,
    cacheKey,
    modeOf: async (h: Host) => modeOf(h, await cfg()),

    /** 主播保存 / 开播时调用:把需要的口播段排队(已有缓存的跳过) */
    async ensureHost(h: Host) {
      const c = await cfg();
      const mode = modeOf(h, c);
      if (mode === "browser") return { queued: 0 };
      const texts = [...new Set(h.script.map((s) => s.text.trim()).filter(Boolean))];
      let queued = 0;
      for (const text of texts) {
        const key = cacheKey(h, text);
        const [ex] = await db.select().from(attuneRenders).where(eq(attuneRenders.cacheKey, key));
        if (!ex) {
          await db.insert(attuneRenders).values({ cacheKey: key, hostId: h.id, ownerId: h.ownerId, text, language: h.language, voiceId: voiceOf(h), avatarUrl: h.avatarUrl, wantVideo: mode === "video" }).onConflictDoNothing();
          queued++;
        } else if (mode === "video" && !ex.wantVideo) {
          // 从"只要语音"升级到"口型视频":语音沿用,只补视频
          await db.update(attuneRenders).set({ wantVideo: true, videoNote: null, status: ex.status === "failed" ? "queued" : ex.audioUrl ? "queued" : ex.status, updatedAt: new Date() }).where(eq(attuneRenders.id, ex.id));
          queued++;
        }
      }
      if (queued) bump(h.id);
      return { queued };
    },

    /** 给直播间用:当前脚本每段对应的渲染结果 */
    async forHost(h: Host) {
      const c = await cfg();
      const mode = modeOf(h, c);
      if (mode === "browser" || !h.script.length) return new Map<string, Render>();
      const keys = h.script.map((s) => cacheKey(h, s.text.trim()));
      const rows = await db.select().from(attuneRenders).where(inArray(attuneRenders.cacheKey, keys));
      const byKey = new Map(rows.map((r) => [r.cacheKey, r]));
      const out = new Map<string, Render>();
      h.script.forEach((s, i) => { const r = byKey.get(keys[i]!); if (r) out.set(s.text.trim(), r); });
      return out;
    },

    /** 渲染进度(后台 / 创作者中心展示) */
    async hostRenders(h: Host) {
      const c = await cfg();
      const m = await api.forHost(h);
      const mode = modeOf(h, c);
      return {
        mode, enabled: c.enabled, ttsProvider: `${deps.tts.name}/${deps.tts.model}`, videoProvider: `${deps.avatar.name}/${deps.avatar.model}`,
        segments: h.script.map((s, i) => {
          const r = m.get(s.text.trim());
          return {
            index: i, text: s.text, status: mode === "browser" ? "browser" : r?.status ?? "missing", audioUrl: r?.audioUrl ?? null, audioMs: r?.audioMs ?? null,
            videoUrl: r?.videoUrl ?? null, videoNote: r?.videoNote ?? null, error: r?.error ?? null, creditsCharged: r?.creditsCharged ?? 0, costUsdMicros: r?.costUsdMicros ?? 0,
          };
        }),
      };
    },

    /** 预估用户主播的渲染费用(只算还没缓存的段) */
    async quote(h: Host) {
      const c = await cfg();
      const mode = modeOf(h, c);
      const m = await api.forHost(h);
      let tts = 0, video = 0, seconds = 0;
      for (const s of h.script) {
        const t = s.text.trim();
        if (!t || mode === "browser") continue;
        const r = m.get(t);
        const sec = r?.audioMs ? r.audioMs / 1000 : estimateSpeechSeconds(t);
        seconds += sec;
        if (!r?.audioUrl) tts += ttsCredits(t, c);
        if (mode === "video" && !r?.videoUrl && sec <= c.maxVideoSegmentSec) video += Math.ceil(sec * c.videoCreditsPerSec);
      }
      return { mode, ttsCredits: tts, videoCredits: video, totalCredits: tts + video, seconds: Math.round(seconds), ttsCreditsPer100Chars: c.ttsCreditsPer100Chars, videoCreditsPerSec: c.videoCreditsPerSec, maxVideoSegmentSec: c.maxVideoSegmentSec };
    },

    /** 重新渲染:默认只重做失败 / 没出视频的段;force=true(后台)全部重做 */
    async rerender(h: Host, force = false) {
      const m = await api.forHost(h);
      const ids = [...m.values()].filter((r) => force || r.status === "failed" || (r.wantVideo && !r.videoUrl && r.status === "done")).map((r) => r.id);
      if (ids.length) {
        if (force) await db.delete(attuneRenders).where(inArray(attuneRenders.id, ids));
        else await db.update(attuneRenders).set({ status: "queued", error: null, videoNote: null, videoTaskId: null, attempts: sql`${attuneRenders.attempts} + 1`, updatedAt: new Date() }).where(inArray(attuneRenders.id, ids));
      }
      await api.ensureHost(h);
      bump(h.id);
      return { requeued: ids.length };
    },

    /** 后台任务:每次最多推进 concurrency 个排队任务 + 查询进行中的视频 */
    async tick() {
      const c = await cfg();
      if (!c.enabled || !live.voice) return;
      for (const row of await db.select().from(attuneRenders).where(eq(attuneRenders.status, "video")).limit(50)) {
        try { await pollVideo(row); } catch (e) { console.error("[render] poll", e); }
      }
      const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(attuneRenders).where(eq(attuneRenders.status, "video"));
      const slots = Math.max(0, c.concurrency - Number(n));
      if (!slots) return;
      const queued = await db.select().from(attuneRenders).where(eq(attuneRenders.status, "queued")).orderBy(asc(attuneRenders.createdAt)).limit(slots);
      for (let row of queued) {
        // 抢占:避免多个进程重复处理
        const [claimed] = await db.update(attuneRenders).set({ status: "tts", updatedAt: new Date() }).where(and(eq(attuneRenders.id, row.id), eq(attuneRenders.status, "queued"))).returning();
        if (!claimed) continue;
        row = claimed;
        try {
          if (!row.audioUrl) {
            const u = await doTts(row);
            if (!u) continue;
            row = u;
          }
          if (row.wantVideo && !row.videoUrl && live.video) await startVideo(row);
          else { await db.update(attuneRenders).set({ status: "done", updatedAt: new Date() }).where(eq(attuneRenders.id, row.id)); bump(row.hostId); }
        } catch (e) {
          console.error("[render] tick", e);
          await db.update(attuneRenders).set({ status: "failed", error: String((e as Error).message).slice(0, 300), updatedAt: new Date() }).where(eq(attuneRenders.id, row.id));
        }
      }
      // 卡在 tts 状态太久(进程重启)的任务放回队列
      await db.update(attuneRenders).set({ status: "queued" }).where(and(eq(attuneRenders.status, "tts"), lt(attuneRenders.updatedAt, new Date(Date.now() - 10 * 60_000))));
    },

    /** 即时合成一句话(粉丝回复 / 开场白)。失败返回 null,前端改用浏览器朗读 */
    async speak(h: Host, text: string, language = h.language) {
      const c = await cfg();
      if (!c.enabled || !c.replyTts || modeOf(h, c) === "browser" || !text.trim()) return null;
      const started = Date.now();
      try {
        const r = await deps.tts.synth({ text, voiceId: voiceOf(h), speed: speedOf(h), language });
        const saved = await deps.saveMedia(r.data, r.mime);
        await logCall(`reply:${h.id}:${started}`, "attune_reply_tts", r.provider, r.model, "ok", started, r.costUsdMicros);
        return { audioUrl: saved.url, audioMs: r.ms };
      } catch (e) {
        await logCall(`reply:${h.id}:${started}`, "attune_reply_tts", deps.tts.name, deps.tts.model, e instanceof ProviderError ? e.kind : "error", started, 0, (e as Error).message);
        return null;
      }
    },

    async adminStats() {
      const [r] = await db.select({
        queued: sql<number>`count(*) filter (where ${attuneRenders.status} in ('queued','tts'))::int`,
        video: sql<number>`count(*) filter (where ${attuneRenders.status} = 'video')::int`,
        done: sql<number>`count(*) filter (where ${attuneRenders.status} = 'done')::int`,
        failed: sql<number>`count(*) filter (where ${attuneRenders.status} = 'failed')::int`,
        cost: sql<number>`coalesce(sum(${attuneRenders.costUsdMicros}),0)::bigint`,
        credits: sql<number>`coalesce(sum(${attuneRenders.creditsCharged}),0)::int`,
      }).from(attuneRenders);
      return { queued: Number(r?.queued ?? 0), video: Number(r?.video ?? 0), done: Number(r?.done ?? 0), failed: Number(r?.failed ?? 0), costUsd: Number(r?.cost ?? 0) / 1e6, credits: Number(r?.credits ?? 0), ttsProvider: `${deps.tts.name}/${deps.tts.model}`, videoProvider: `${deps.avatar.name}/${deps.avatar.model}` };
    },
  };
  return api;
}

export type Renderer = ReturnType<typeof createRenderer>;
