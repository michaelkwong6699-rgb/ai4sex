import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ProviderError, mockVideo, type ImageProvider, type ImageResult, type VideoPoll } from "./providers.js";

const run = promisify(execFile);

/**
 * 大众情人聊天用的多模型上游路由:
 * - 照片 / 视频:后台「聊天多媒体」里的模型列表(Seedream、GPT Image、Grok、MiniMax H3、Wan、Seedance…),
 *   provider = fal 时走 fal.ai 聚合 API(一个 FAL_KEY 调全部模型),endpoint 可在后台随新版本修改。
 * - 语音识别(STT):PROVIDER_STT = fal(fal-ai/whisper)或 openai(OpenAI 兼容接口,可接其他聚合平台);
 *   没配置时用模拟实现。
 * - 没有 FAL_KEY 时,所有 fal 模型自动用模拟实现(开发 / 测试用,不花钱)。
 * 真实上游都还没用真 key 测过,接入时需要逐个模型验证参数名(图片字段、时长字段)。
 */

export interface ImageModel { key: string; label: string; provider: string; endpoint: string; imageField: string; credits: number; enabled: boolean }
export interface VideoModel { key: string; label: string; provider: string; endpoint: string; imageField: string; durationType: "number" | "string"; creditsPerSec: number; maxSeconds: number; enabled: boolean }
export interface RefImage { path: string; mime: string }
export interface SttResult { text: string; language: string; provider: string; model: string; costUsdMicros: number }
export interface SttProvider { name: string; model: string; transcribe(audio: Buffer, mime: string): Promise<SttResult> }

export interface MediaRouter {
  live: boolean; // true = 已配置 FAL_KEY,fal 模型走真实上游
  image(model: ImageModel, prompt: string, ref: RefImage | null): Promise<ImageResult>;
  videoStart(model: VideoModel, input: { prompt: string; ref: RefImage; seconds: number }): Promise<string>;
  videoPoll(model: VideoModel, taskId: string): Promise<VideoPoll>;
  stt: SttProvider;
}

/** 语音识别返回的语言名统一成代码 */
const LANG_ALIASES: Record<string, string> = {
  english: "en", spanish: "es", castilian: "es", arabic: "ar", hindi: "hi", japanese: "ja", korean: "ko",
  chinese: "zh", mandarin: "zh", cantonese: "yue", "zh-cn": "zh", "zh-tw": "zh", "zh-hk": "yue", cmn: "zh",
};
export function normalizeLang(l: string | undefined | null) {
  const x = String(l ?? "").trim().toLowerCase();
  if (!x) return "";
  return LANG_ALIASES[x] ?? x.split(/[-_]/)[0]!;
}

const dataUri = (ref: RefImage) => `data:${ref.mime};base64,${fs.readFileSync(ref.path).toString("base64")}`;

// ---------------- fal.ai ----------------
function falClient(key: string) {
  const headers = { "content-type": "application/json", authorization: `Key ${key}` };
  const call = async (url: string, init?: RequestInit, timeoutMs = 60_000) => {
    const res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) }).catch((e) => {
      throw new ProviderError(e?.name === "TimeoutError" ? "timeout" : "error", String(e?.message ?? e));
    });
    const json = (await res.json().catch(() => ({}))) as any;
    const detail = JSON.stringify(json?.detail ?? json).slice(0, 300);
    if (res.status === 422 && /content|nsfw|safety|policy|moderation/i.test(detail)) throw new ProviderError("blocked", detail);
    if (!res.ok && res.status !== 202) throw new ProviderError("error", `fal HTTP ${res.status}: ${detail}`);
    return json;
  };
  return { call };
}

export function falMediaRouter(key: string, stt: SttProvider): MediaRouter {
  const { call } = falClient(key);
  return {
    live: true,
    async image(model, prompt, ref) {
      const body: Record<string, unknown> = { prompt };
      if (ref) body[model.imageField || "image_urls"] = model.imageField === "image_url" ? dataUri(ref) : [dataUri(ref)];
      const out = await call(`https://fal.run/${model.endpoint}`, { method: "POST", body: JSON.stringify(body) }, 180_000);
      const url: string | undefined = out?.images?.[0]?.url ?? out?.image?.url;
      if (!url) throw new ProviderError("error", `no image url: ${JSON.stringify(out).slice(0, 200)}`);
      if (out?.has_nsfw_concepts?.[0] === true) throw new ProviderError("blocked", "nsfw filter");
      const res = await fetch(url);
      return { data: Buffer.from(await res.arrayBuffer()), mime: res.headers.get("content-type") ?? "image/png", provider: "fal", model: model.endpoint, costUsdMicros: 0 };
    },
    async videoStart(model, input) {
      const body: Record<string, unknown> = { prompt: input.prompt, duration: model.durationType === "string" ? String(input.seconds) : input.seconds };
      body[model.imageField || "image_url"] = dataUri(input.ref);
      const json = await call(`https://queue.fal.run/${model.endpoint}`, { method: "POST", body: JSON.stringify(body) });
      if (!json?.request_id) throw new ProviderError("error", "no request_id");
      return JSON.stringify({ s: json.status_url, r: json.response_url });
    },
    async videoPoll(_model, taskId) {
      const t = JSON.parse(taskId) as { s: string; r: string };
      try {
        const st = await call(t.s);
        if (st?.status !== "COMPLETED") return { status: "running" };
        const out = await call(t.r);
        const url: string | undefined = out?.video?.url ?? out?.videos?.[0]?.url;
        if (!url) return { status: "failed", kind: "error", message: String(out?.detail ?? "no video url").slice(0, 200) };
        const data = Buffer.from(await (await fetch(url)).arrayBuffer());
        return { status: "done", data, mime: "video/mp4", costUsdMicros: 0 };
      } catch (e) {
        if (e instanceof ProviderError) return { status: "failed", kind: e.kind, message: e.message };
        return { status: "running" }; // 网络抖动:下次再查
      }
    },
    stt,
  };
}

// ---------------- 模拟 ----------------
export function mockMediaRouter(image: ImageProvider, stt: SttProvider): MediaRouter {
  return {
    live: false,
    async image(model, prompt) {
      const r = await image.image(prompt);
      return { ...r, model: `mock:${model.key}` };
    },
    async videoStart(_model, input) {
      return mockVideo.start({ prompt: input.prompt, imagePath: input.ref.path, seconds: input.seconds, resolution: "768p" });
    },
    async videoPoll(_model, taskId) { return mockVideo.poll(taskId); },
    stt,
  };
}

async function probeSeconds(audio: Buffer, mime: string) {
  const ext = mime.includes("ogg") ? "ogg" : mime.includes("webm") ? "webm" : mime.includes("mp4") || mime.includes("m4a") ? "m4a" : mime.includes("wav") ? "wav" : "mp3";
  const f = path.join(os.tmpdir(), `ai4sex-stt-${crypto.randomUUID()}.${ext}`);
  fs.writeFileSync(f, audio);
  try {
    const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]);
    const n = Number(stdout.trim());
    return Number.isFinite(n) ? n : 0;
  } catch { return 0; } finally { fs.rmSync(f, { force: true }); }
}
export { probeSeconds as audioSeconds };

/**
 * 模拟语音识别:
 * - 测试用:音频里带 `MOCKSTT:<语言>:<文字>`,按这个返回(语言填 xx 之类不支持的代码可以测「听不懂」);
 * - 真实录音(开发时在浏览器里录的):短于 0.5 秒当作听不懂,否则返回一句固定的英文。
 */
export const mockStt: SttProvider = {
  name: "mock", model: "mock-stt",
  async transcribe(audio, mime) {
    const s = audio.subarray(0, 4096).toString("utf8");
    const m = /MOCKSTT:([a-z-]*):([^\n\0]*)/.exec(s);
    if (m) {
      if (m[2]!.includes("#fail")) throw new ProviderError("error", "mock stt error");
      return { text: m[2]!.trim(), language: normalizeLang(m[1]), provider: "mock", model: "mock-stt", costUsdMicros: 0 };
    }
    const sec = await probeSeconds(audio, mime);
    if (sec < 0.5) return { text: "", language: "", provider: "mock", model: "mock-stt", costUsdMicros: 0 };
    return { text: "Hi, I missed you. How was your day?", language: "en", provider: "mock", model: "mock-stt", costUsdMicros: 0 };
  },
};

export function falStt(key: string, endpoint = process.env.FAL_STT_MODEL ?? "fal-ai/whisper"): SttProvider {
  const { call } = falClient(key);
  return {
    name: "fal", model: endpoint,
    async transcribe(audio, mime) {
      const out = await call(`https://fal.run/${endpoint}`, { method: "POST", body: JSON.stringify({ audio_url: `data:${mime};base64,${audio.toString("base64")}`, task: "transcribe", chunk_level: "segment" }) }, 120_000);
      const lang = Array.isArray(out?.inferred_languages) ? out.inferred_languages[0] : out?.language;
      return { text: String(out?.text ?? "").trim(), language: normalizeLang(lang), provider: "fal", model: endpoint, costUsdMicros: 0 };
    },
  };
}

/** OpenAI 兼容的语音识别接口(OpenAI 官方或其他聚合平台):POST {base}/v1/audio/transcriptions */
export function openaiStt(key: string, base = process.env.OPENAI_BASE_URL ?? "https://api.openai.com", model = process.env.OPENAI_STT_MODEL ?? "whisper-1"): SttProvider {
  return {
    name: "openai", model,
    async transcribe(audio, mime) {
      const ext = mime.includes("ogg") ? "ogg" : mime.includes("webm") ? "webm" : mime.includes("mp4") ? "m4a" : mime.includes("wav") ? "wav" : "mp3";
      const fd = new FormData();
      fd.append("file", new Blob([new Uint8Array(audio)], { type: mime }), `voice.${ext}`);
      fd.append("model", model);
      fd.append("response_format", "verbose_json");
      const res = await fetch(`${base.replace(/\/$/, "")}/v1/audio/transcriptions`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: fd, signal: AbortSignal.timeout(120_000) })
        .catch((e) => { throw new ProviderError(e?.name === "TimeoutError" ? "timeout" : "error", String(e?.message ?? e)); });
      const json = (await res.json().catch(() => ({}))) as any;
      if (!res.ok) throw new ProviderError("error", `stt HTTP ${res.status}: ${JSON.stringify(json).slice(0, 200)}`);
      return { text: String(json?.text ?? "").trim(), language: normalizeLang(json?.language), provider: "openai", model, costUsdMicros: 0 };
    },
  };
}

export function mediaRouterFromEnv(image: ImageProvider, env = process.env): MediaRouter {
  const stt = env.PROVIDER_STT === "fal" && env.FAL_KEY ? falStt(env.FAL_KEY)
    : env.PROVIDER_STT === "openai" && env.OPENAI_API_KEY ? openaiStt(env.OPENAI_API_KEY)
    : mockStt;
  return env.FAL_KEY ? falMediaRouter(env.FAL_KEY, stt) : mockMediaRouter(image, stt);
}

/** mp3 等 → Telegram 语音消息要求的 OGG/Opus */
export async function toOggOpus(file: string) {
  const out = path.join(os.tmpdir(), `ai4sex-voice-${crypto.randomUUID()}.ogg`);
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-c:a", "libopus", "-b:a", "48k", "-ac", "1", out]);
  return out;
}
