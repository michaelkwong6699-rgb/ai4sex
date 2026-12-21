import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { ProviderError, type ProviderErrorKind, type VideoPoll } from "./providers.js";

const run = promisify(execFile);

// Homebrew's ffmpeg (macOS) is built without flite; then every language uses the hum placeholder.
let fliteOk: boolean | undefined;
function hasFlite() {
  if (fliteOk === undefined) {
    try { fliteOk = /\bflite\b/.test(execFileSync("ffmpeg", ["-hide_banner", "-filters"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); }
    catch { fliteOk = false; }
  }
  return fliteOk;
}

/**
 * 语音合成(TTS)+ 数字人口型视频(图片 + 声音 → 说话视频)的上游适配层。
 * - mock:本地 ffmpeg 生成(英文用内置 flite 真实发音;中日韩等用"哼声"占位),不花钱
 * - minimax:MiniMax T2A v2 语音合成(PROVIDER_TTS=minimax)
 * - fal:fal.ai 上的口型视频模型,默认 OmniHuman v1.5(PROVIDER_AVATAR_VIDEO=fal),模型可用 FAL_AVATAR_MODEL 换
 * 真实上游都还没用真 key 测过,拿到 key 后先在后台对一个官方主播点"重新渲染"验证。
 */

export interface TtsInput { text: string; voiceId?: string; speed?: number; pitch?: number; language: string }
export interface TtsResult { data: Buffer; mime: string; ms: number; provider: string; model: string; costUsdMicros: number }
export interface TtsProvider { name: string; model: string; synth(input: TtsInput): Promise<TtsResult> }

export interface AvatarVideoInput { imagePath: string; imageUrl: string; audioPath: string; audioUrl: string; prompt?: string; seconds: number }
export interface AvatarVideoProvider { name: string; model: string; start(input: AvatarVideoInput): Promise<string>; poll(taskId: string): Promise<VideoPoll> }

const CJK = /[぀-ヿ㐀-鿿가-힯]/;

/** 音视频时长(秒)。有 ffprobe 用 ffprobe;没有时(例如 Vercel 只带了 ffmpeg)读 ffmpeg -i 输出里的 Duration */
export async function probeDurationSec(file: string): Promise<number> {
  try {
    const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
    return Number(stdout.trim());
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    const out: string = await run("ffmpeg", ["-hide_banner", "-i", file]).then((r) => r.stderr, (err: { stderr?: string }) => err.stderr ?? "");
    const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(out);
    if (!m) throw new Error("cannot read media duration");
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
}

async function probeMs(file: string) {
  return Math.round((await probeDurationSec(file)) * 1000);
}

function tmpFile(ext: string) {
  return path.join(os.tmpdir(), `ai4sex-${crypto.randomUUID()}.${ext}`);
}

/** 估算朗读时长(秒),中日韩按字、其他按词 */
export function estimateSpeechSeconds(text: string) {
  const cjk = (text.match(/[぀-ヿ㐀-鿿가-힯]/g) ?? []).length;
  const words = text.replace(/[぀-ヿ㐀-鿿가-힯]/g, " ").split(/\s+/).filter(Boolean).length;
  return Math.max(1.5, cjk * 0.26 + words * 0.4 + 0.6);
}

function mockFailure(text: string) {
  if (text.includes("#ttsfail")) throw new ProviderError("error", "mock tts error");
}

export const mockTts: TtsProvider = {
  name: "mock", model: "ffmpeg-flite",
  async synth(input) {
    mockFailure(input.text);
    const out = tmpFile("mp3");
    const textFile = tmpFile("txt");
    try {
      const female = !/^male|deep|man/i.test(input.voiceId ?? "");
      if (!CJK.test(input.text) && hasFlite()) {
        // 英文等拉丁文字:ffmpeg 内置 flite 真实发音(机器人音,仅用于开发)
        fs.writeFileSync(textFile, input.text.replace(/[^\p{L}\p{N}\s.,!?'-]/gu, " ").slice(0, 1500) || "hello");
        const rate = Math.max(0.6, Math.min(1.6, input.speed ?? 1));
        await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `flite=textfile=${textFile}:voice=${female ? "slt" : "kal16"}`,
          "-af", `aresample=24000,atempo=${rate.toFixed(2)}`, "-c:a", "libmp3lame", "-b:a", "64k", out]);
      } else {
        // 中日韩(或 ffmpeg 没有 flite):用按估算时长的"哼声"占位,接入 MiniMax 后就是真人声
        const sec = estimateSpeechSeconds(input.text) / Math.max(0.6, input.speed ?? 1);
        const f = female ? 330 : 180;
        await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${f}:duration=${sec.toFixed(2)}`,
          "-af", "volume='0.25*(0.55+0.45*sin(2*PI*3.3*t))':eval=frame,aresample=24000", "-c:a", "libmp3lame", "-b:a", "64k", out]);
      }
      const data = fs.readFileSync(out);
      return { data, mime: "audio/mpeg", ms: await probeMs(out), provider: "mock", model: "ffmpeg-flite", costUsdMicros: 0 };
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      throw new ProviderError("error", `mock tts: ${(e as Error).message}`);
    } finally {
      fs.rmSync(out, { force: true });
      fs.rmSync(textFile, { force: true });
    }
  },
};

/** MiniMax T2A v2(未用真实 key 测试过)。价格按 env MINIMAX_TTS_USD_PER_MCHARS 估算成本,默认 $100 / 百万字符 */
export function minimaxTts(key: string, model = process.env.MINIMAX_TTS_MODEL ?? "speech-2.8-hd"): TtsProvider {
  const base = process.env.MINIMAX_TTS_BASE_URL ?? process.env.MINIMAX_BASE_URL ?? "https://api.minimax.io";
  const usdPerM = Number(process.env.MINIMAX_TTS_USD_PER_MCHARS ?? 100);
  return {
    name: "minimax", model,
    async synth(input) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 60_000);
      try {
        const res = await fetch(`${base}/v1/t2a_v2`, {
          method: "POST", signal: ctrl.signal,
          headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model, text: input.text, stream: false, output_format: "hex", language_boost: "auto",
            voice_setting: { voice_id: input.voiceId || "English_expressive_narrator", speed: input.speed ?? 1, vol: 1, pitch: Math.round(input.pitch ?? 0) },
            audio_setting: { sample_rate: 32000, bitrate: 128000, format: "mp3", channel: 1 },
          }),
        });
        const json = (await res.json()) as any;
        const code = json?.base_resp?.status_code;
        if (code === 1026 || code === 1027) throw new ProviderError("blocked", json?.base_resp?.status_msg ?? "blocked");
        if (!res.ok || (code && code !== 0)) throw new ProviderError("error", json?.base_resp?.status_msg ?? `HTTP ${res.status}`);
        const hex: string | undefined = json?.data?.audio;
        if (!hex) throw new ProviderError("error", "no audio");
        const data = Buffer.from(hex, "hex");
        let ms = Number(json?.extra_info?.audio_length ?? 0);
        if (!ms) { const f = tmpFile("mp3"); fs.writeFileSync(f, data); try { ms = await probeMs(f); } finally { fs.rmSync(f, { force: true }); } }
        const chars = Number(json?.extra_info?.usage_characters ?? input.text.length);
        return { data, mime: "audio/mpeg", ms, provider: "minimax", model, costUsdMicros: Math.round(chars * usdPerM) };
      } catch (e) {
        if (e instanceof ProviderError) throw e;
        if ((e as Error).name === "AbortError") throw new ProviderError("timeout", "tts timeout");
        throw new ProviderError("error", (e as Error).message);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

// ---------- 口型视频 ----------
type MockOutcome = { ok: true; file: string } | { ok: false; kind: ProviderErrorKind; message: string };
const mockAvatarTasks = new Map<string, { settled?: MockOutcome }>();

/** 本地模拟:头像缓慢呼吸缩放 + 底部声波条,长度与音频一致 */
export const mockAvatarVideo: AvatarVideoProvider = {
  name: "mock", model: "ffmpeg-zoompan",
  async start(input) {
    const id = `mockav_${crypto.randomUUID()}`;
    const out = tmpFile("mp4");
    const fail = input.prompt?.includes("#videofail");
    const done = (async (): Promise<MockOutcome> => {
      if (fail) return { ok: false, kind: "error", message: "mock avatar video error" };
      try {
        await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-loop", "1", "-i", input.imagePath, "-i", input.audioPath, "-filter_complex",
          "[0:v]scale=540:720:force_original_aspect_ratio=increase,crop=540:720,zoompan=z='1.03+0.015*sin(2*PI*on/60)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=540x720:fps=25[bg];" +
          "[1:a]showwaves=s=540x70:mode=cline:colors=0xff6fa8,format=rgba,colorchannelmixer=aa=0.75[w];[bg][w]overlay=0:H-100,format=yuv420p[v]",
          "-map", "[v]", "-map", "1:a", "-c:v", "libx264", "-preset", "veryfast", "-crf", "27", "-c:a", "aac", "-b:a", "96k", "-shortest", "-movflags", "+faststart", out],
          { timeout: 5 * 60_000 });
        return { ok: true, file: out };
      } catch (e) {
        return { ok: false, kind: "error", message: `mock video: ${(e as Error).message.slice(0, 200)}` };
      }
    })();
    const t: { settled?: MockOutcome } = {};
    void done.then((r) => { t.settled = r; });
    mockAvatarTasks.set(id, t);
    return id;
  },
  async poll(taskId) {
    const t = mockAvatarTasks.get(taskId);
    if (!t) return { status: "failed", kind: "error", message: "mock task lost (server restarted)" };
    if (!t.settled) return { status: "running" };
    mockAvatarTasks.delete(taskId);
    if (!t.settled.ok) return { status: "failed", kind: t.settled.kind, message: t.settled.message };
    const data = fs.readFileSync(t.settled.file);
    fs.rmSync(t.settled.file, { force: true });
    return { status: "done", data, mime: "video/mp4", costUsdMicros: 0 };
  },
};

/**
 * fal.ai 口型视频(queue 接口:提交 → 查状态 → 取结果)。未用真实 key 测试过。
 * - 默认模型 fal-ai/bytedance/omnihuman/v1.5(约 $0.14/秒,音频需 < 30 秒)
 * - 便宜的替代:fal-ai/flashtalk(约 $0.02/秒)、fal-ai/infinitalk;只要输入是 image_url + audio_url 就能直接换
 * - 图片 / 音频地址:设置了 API_PUBLIC_URL 就用公网地址,否则以 data URI 内嵌上传
 */
export function falAvatarVideo(key: string, model = process.env.FAL_AVATAR_MODEL ?? "fal-ai/bytedance/omnihuman/v1.5", publicBase = process.env.API_PUBLIC_URL ?? ""): AvatarVideoProvider {
  const usdPerSec = Number(process.env.FAL_AVATAR_USD_PER_SEC ?? 0.14);
  const headers = { "content-type": "application/json", authorization: `Key ${key}` };
  const asInput = (url: string, file: string, mime: string) =>
    publicBase && url.startsWith("/") ? `${publicBase.replace(/\/$/, "")}${url}` : /^https?:/.test(url) ? url : `data:${mime};base64,${fs.readFileSync(file).toString("base64")}`;
  const call = async (url: string, init?: RequestInit) => {
    const res = await fetch(url, { ...init, headers });
    const json = (await res.json().catch(() => ({}))) as any;
    if (res.status === 422 || /content|nsfw|safety/i.test(String(json?.detail ?? ""))) throw new ProviderError("blocked", String(json?.detail ?? "blocked").slice(0, 200));
    if (!res.ok && res.status !== 202) throw new ProviderError("error", `fal HTTP ${res.status}: ${JSON.stringify(json?.detail ?? json).slice(0, 200)}`);
    return json;
  };
  return {
    name: "fal", model,
    async start(input) {
      const imgMime = input.imagePath.endsWith(".png") ? "image/png" : "image/jpeg";
      const body: Record<string, unknown> = { image_url: asInput(input.imageUrl, input.imagePath, imgMime), audio_url: asInput(input.audioUrl, input.audioPath, "audio/mpeg") };
      if (input.prompt) body.prompt = input.prompt;
      const json = await call(`https://queue.fal.run/${model}`, { method: "POST", body: JSON.stringify(body) });
      if (!json?.request_id) throw new ProviderError("error", "no request_id");
      return JSON.stringify({ s: json.status_url, r: json.response_url, sec: input.seconds });
    },
    async poll(taskId) {
      const t = JSON.parse(taskId) as { s: string; r: string; sec: number };
      try {
        const st = await call(t.s);
        if (st?.status !== "COMPLETED") return { status: "running" };
        const out = await call(t.r);
        const url: string | undefined = out?.video?.url;
        if (!url) return { status: "failed", kind: "error", message: String(out?.detail ?? "no video url").slice(0, 200) };
        const data = Buffer.from(await (await fetch(url)).arrayBuffer());
        const sec = Number(out?.duration ?? t.sec);
        return { status: "done", data, mime: "video/mp4", costUsdMicros: Math.round(sec * usdPerSec * 1_000_000) };
      } catch (e) {
        if (e instanceof ProviderError) return { status: "failed", kind: e.kind, message: e.message };
        return { status: "running" }; // 网络抖动:下次再查
      }
    },
  };
}

export function mediaProvidersFromEnv(env = process.env): { tts: TtsProvider; avatar: AvatarVideoProvider } {
  const tts = env.PROVIDER_TTS === "minimax" && env.MINIMAX_API_KEY ? minimaxTts(env.MINIMAX_API_KEY) : mockTts;
  const avatar = env.PROVIDER_AVATAR_VIDEO === "fal" && env.FAL_KEY ? falAvatarVideo(env.FAL_KEY) : mockAvatarVideo;
  return { tts, avatar };
}
