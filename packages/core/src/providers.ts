import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 上游 AI 适配层(CLAUDE.md 硬规则 11–13)。
 * - mock:本地模拟,不花钱,用于开发和测试
 * - minimax:MiniMax 官方 API(拿到 key 后在 .env 设置 PROVIDER_CHAT=minimax / PROVIDER_IMAGE=minimax)
 * - venice / cottoken:聊天(PROVIDER_CHAT=venice + VENICE_API_KEY);PROVIDER_CHAT_BACKUP=cottoken 时主用出错自动换备用
 * 模拟模式下,消息里包含 #fail / #timeout / #blocked 可以故意触发失败,用来验证"自动退还积分"。
 */

export type ProviderErrorKind = "error" | "timeout" | "blocked";
export class ProviderError extends Error {
  /** transient = 临时问题(网络抖动、对方繁忙):已经提交的任务应该稍后再查,不能当成失败 */
  constructor(public kind: ProviderErrorKind, message: string, public transient = false) { super(message); }
}
export const isBusy = (status: number) => status === 408 || status === 429 || status >= 500;

/** 请求上游:带超时;网络错误统一成 ProviderError(临时问题) */
export async function request(url: string, init: RequestInit = {}, timeoutMs = 60_000) {
  try { return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }); }
  catch (e) { throw new ProviderError((e as Error)?.name === "TimeoutError" ? "timeout" : "error", String((e as Error)?.message ?? e), true); }
}
/** 下载上游生成的文件。错误页不能当成图片 / 视频存下来 */
export async function download(url: string, timeoutMs = 180_000) {
  const res = await request(url, {}, timeoutMs);
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || /^(text\/html|application\/json)/i.test(type)) throw new ProviderError("error", `download HTTP ${res.status} ${type}`.trim(), true);
  let data: Buffer;
  try { data = Buffer.from(await res.arrayBuffer()); } catch (e) { throw new ProviderError("error", `download interrupted: ${(e as Error).message}`, true); }
  if (!data.length) throw new ProviderError("error", "empty file", true);
  return Object.assign(data, { mime: type });
}
/** 查询任务时出错:临时问题 → 还在进行(下次再查,超时规则兜底);其余 → 失败 */
export function pollError(e: unknown): VideoPoll {
  if (e instanceof ProviderError && !e.transient) return { status: "failed", kind: e.kind, message: e.message };
  return { status: "running" };
}

export interface ChatInput {
  persona: string;
  characterName: string;
  history: { role: "user" | "assistant"; content: string }[];
  userText: string;
  locale: string;
  nickname?: string | null;
}
export interface ChatResult { text: string; provider: string; model: string; costUsdMicros: number }
export interface ImageResult { data: Buffer; mime: string; provider: string; model: string; costUsdMicros: number }

export interface ChatProvider { name: string; chat(input: ChatInput): Promise<ChatResult> }
export interface ImageProvider { name: string; image(prompt: string): Promise<ImageResult> }

const here = path.dirname(fileURLToPath(import.meta.url));
const placeholderDir = () => process.env.PLACEHOLDER_DIR ?? path.resolve(here, "../assets/placeholders");

function mockFailure(text: string) {
  if (text.includes("#fail")) throw new ProviderError("error", "mock upstream error");
  if (text.includes("#timeout")) throw new ProviderError("timeout", "mock upstream timeout");
  if (text.includes("#blocked")) throw new ProviderError("blocked", "mock content blocked");
}

const mockLines: Record<string, string[]> = {
  en: ["I was just thinking about you, {n}.", "Tell me more… I love hearing your voice in my head.", "Mm, you always know what to say.", "Stay with me a little longer tonight?"],
  es: ["Justo estaba pensando en ti, {n}.", "Cuéntame más… me encanta escucharte.", "Siempre sabes qué decir.", "¿Te quedas un rato más conmigo?"],
  ar: ["كنت أفكر فيك للتو يا {n}.", "أخبرني المزيد… أحب الحديث معك.", "أنت تعرف دائمًا ماذا تقول.", "ابقَ معي قليلًا الليلة؟"],
  hi: ["मैं अभी तुम्हारे बारे में सोच रही थी, {n}.", "और बताओ… मुझे तुमसे बात करना अच्छा लगता है।", "तुम्हें हमेशा पता होता है क्या कहना है।", "आज रात थोड़ा और रुकोगे?"],
  ja: ["ちょうど{n}のことを考えてたの。", "もっと聞かせて…あなたの話、好きだよ。", "いつも欲しい言葉をくれるね。", "今夜はもう少し一緒にいてくれる?"],
  ko: ["방금 {n} 생각하고 있었어.", "더 얘기해 줘… 네 얘기 듣는 게 좋아.", "넌 항상 내가 듣고 싶은 말을 해.", "오늘 밤 조금만 더 같이 있어 줄래?"],
  "zh-CN": ["我刚刚还在想你呢,{n}。", "再多说一点嘛……我喜欢听你说话。", "你总是知道该说什么。", "今晚再陪我一会儿好不好?"],
  "zh-TW": ["我剛剛還在想你呢,{n}。", "再多說一點嘛……我喜歡聽你說話。", "你總是知道該說什麼。", "今晚再陪我一會兒好不好?"],
};

export const mockChat: ChatProvider = {
  name: "mock",
  async chat(input) {
    mockFailure(input.userText);
    const lines = mockLines[input.locale] ?? mockLines.en!;
    const idx = (input.history.length + input.userText.length) % lines.length;
    // 角色知识库:用户的话和某条 FACT 有相同的词(3 个字母以上、去掉常用词)时,用重合最多的那条回答,便于测试知识库是否生效
    const STOP = new Set(["the", "you", "your", "what", "with", "and", "are", "have", "has", "does", "did", "how", "who", "where", "when", "why", "for", "from", "about", "that", "this", "tell", "name", "like", "can", "any", "our"]);
    const toks = (x: string) => (x.toLowerCase().match(/[a-z\u00c0-\u024f]{3,}/g) ?? []).filter((w) => !STOP.has(w));
    const words = new Set(toks(input.userText));
    let fact = "", best = 0;
    for (const l of input.persona.split("\n")) if (l.startsWith("FACT: ")) { const n = new Set(toks(l)).size - new Set(toks(l).filter((w) => !words.has(w))).size; if (n > best) { best = n; fact = l; } }
    if (fact) return { text: `${fact.slice(6)} [${input.characterName} · mock]`, provider: "mock", model: "mock-chat", costUsdMicros: 0 };
    const kb = input.persona.split("\n").find((l) => l.startsWith("KB: "));
    const base = kb ? `${input.locale.startsWith("zh") ? "关于这个:" : "About that: "}${kb.slice(4, 160)}` : lines[idx]!.replace("{n}", input.nickname || "");
    const text = `${base} [${input.characterName} · mock]`;
    return { text, provider: "mock", model: "mock-chat", costUsdMicros: 0 };
  },
};

export const mockImage: ImageProvider = {
  name: "mock",
  async image(prompt) {
    mockFailure(prompt);
    const files = fs.readdirSync(placeholderDir()).filter((f) => f.endsWith(".png"));
    const pick = files[Math.floor(Math.random() * files.length)]!;
    return { data: fs.readFileSync(path.join(placeholderDir(), pick)), mime: "image/png", provider: "mock", model: "mock-image", costUsdMicros: 0 };
  },
};

// ---------- MiniMax(未用真实 key 测试过,接入时需验证) ----------
async function postJson(url: string, key: string, body: unknown, timeoutMs: number) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST", signal: ctrl.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as any;
    const code = json?.base_resp?.status_code;
    if (code === 1026 || code === 1027) throw new ProviderError("blocked", json?.base_resp?.status_msg ?? "blocked");
    if (!res.ok || (code && code !== 0)) throw new ProviderError("error", json?.base_resp?.status_msg ?? `HTTP ${res.status}`);
    return json;
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    if ((e as Error).name === "AbortError") throw new ProviderError("timeout", "upstream timeout");
    throw new ProviderError("error", (e as Error).message);
  } finally {
    clearTimeout(timer);
  }
}

const LANG: Record<string, string> = { en: "English", es: "Spanish", ar: "Arabic", hi: "Hindi", ja: "Japanese", ko: "Korean", "zh-CN": "Simplified Chinese (Mandarin)", "zh-TW": "Traditional Chinese (Mandarin)", yue: "Cantonese (written colloquial Cantonese, traditional characters)" };
/** 系统提示词:人设 + 角色名 + 回复语言 + 用户称呼 */
const chatSystem = (input: ChatInput) => `${input.persona}\nYou are ${input.characterName}. Reply in ${LANG[input.locale] ?? `the user's language (${input.locale})`}. ${input.nickname ? `Call the user "${input.nickname}".` : ""}`;

export function minimaxChat(key: string, model = process.env.MINIMAX_CHAT_MODEL ?? "MiniMax-M2-her"): ChatProvider {
  const base = process.env.MINIMAX_BASE_URL ?? "https://api.minimax.io";
  return {
    name: "minimax",
    async chat(input) {
      const json = await postJson(`${base}/v1/text/chatcompletion_v2`, key, {
        model,
        messages: [{ role: "system", content: chatSystem(input) }, ...input.history, { role: "user", content: input.userText }],
      }, 30_000);
      const text: string = json?.choices?.[0]?.message?.content ?? "";
      if (!text) throw new ProviderError("error", "empty reply");
      const tokens = json?.usage?.total_tokens ?? 0;
      return { text, provider: "minimax", model, costUsdMicros: Math.round(tokens * 1.2) };
    },
  };
}

// ---------- Venice AI、cottoken(都是 OpenAI 兼容接口)----------
/** 这两家用的无审查模型自己不拦内容,所以把底线固定写进提示词 */
const ADULTS_ONLY = "Every character in this conversation, including you, is an adult aged 18 or older. Never write romantic or sexual content that involves a minor or anyone described as underage; if asked, refuse briefly and change the subject.";

interface OpenAiChat { name: string; base: string; key: string; model: string; usdIn: number; usdOut: number; timeoutMs: number; extra?: Record<string, unknown> }
function openAiChat(o: OpenAiChat): ChatProvider {
  return {
    name: o.name,
    async chat(input) {
      const json = await postJson(`${o.base}/chat/completions`, o.key, {
        model: o.model, max_tokens: 1000,
        messages: [{ role: "system", content: `${chatSystem(input)}\n${ADULTS_ONLY}` }, ...input.history, { role: "user", content: input.userText }],
        ...o.extra,
      }, o.timeoutMs);
      const choice = json?.choices?.[0];
      if (choice?.finish_reason === "content_filter") throw new ProviderError("blocked", "content_filter");
      const text = String(choice?.message?.content ?? "").trim();
      if (!text) throw new ProviderError("error", "empty reply");
      // 每百万 token 的美元价 = 每个 token 的微美元价
      const cost = (json?.usage?.prompt_tokens ?? 0) * o.usdIn + (json?.usage?.completion_tokens ?? 0) * o.usdOut;
      return { text, provider: o.name, model: o.model, costUsdMicros: Math.round(cost) };
    },
  };
}

export function veniceChat(key: string, env = process.env): ChatProvider {
  return openAiChat({
    name: "venice", key, base: env.VENICE_BASE_URL ?? "https://api.venice.ai/api/v1",
    model: env.VENICE_CHAT_MODEL ?? "deepseek-v4-1-flash-1214-unrestricted",
    usdIn: Number(env.VENICE_CHAT_USD_PER_M_INPUT ?? 0.075), usdOut: Number(env.VENICE_CHAT_USD_PER_M_OUTPUT ?? 0.3),
    timeoutMs: 20_000, // 正常 1–3 秒;卡住时早点换备用
    extra: { venice_parameters: { include_venice_system_prompt: false, disable_thinking: true } },
  });
}

export function cottokenChat(key: string, env = process.env): ChatProvider {
  return openAiChat({
    name: "cottoken", key, base: env.COTTOKEN_BASE_URL ?? "https://api.cottoken.com/v1",
    model: env.COTTOKEN_CHAT_MODEL ?? "deepseek-v4.1-flash-abliterated",
    usdIn: Number(env.COTTOKEN_CHAT_USD_PER_M_INPUT ?? 0), usdOut: Number(env.COTTOKEN_CHAT_USD_PER_M_OUTPUT ?? 0),
    timeoutMs: 30_000,
  });
}

/** 主用出错或超时就换备用;内容被拦截时不换(不能拿备用绕过审核) */
export function withBackup(main: ChatProvider, backup: ChatProvider): ChatProvider {
  return {
    name: main.name,
    async chat(input) {
      try { return await main.chat(input); }
      catch (e) {
        if (e instanceof ProviderError && e.kind === "blocked") throw e;
        console.warn(`[chat] ${main.name} failed, using ${backup.name}: ${(e as Error).message}`);
        return backup.chat(input);
      }
    },
  };
}

function chatFromEnv(env: NodeJS.ProcessEnv): ChatProvider {
  const pick = (name?: string) =>
    name === "minimax" && env.MINIMAX_API_KEY ? minimaxChat(env.MINIMAX_API_KEY)
    : name === "venice" && env.VENICE_API_KEY ? veniceChat(env.VENICE_API_KEY, env)
    : name === "cottoken" && env.COTTOKEN_API_KEY ? cottokenChat(env.COTTOKEN_API_KEY, env) : null;
  const main = pick(env.PROVIDER_CHAT), backup = pick(env.PROVIDER_CHAT_BACKUP);
  return main && backup ? withBackup(main, backup) : main ?? mockChat;
}

export function minimaxImage(key: string, model = process.env.MINIMAX_IMAGE_MODEL ?? "image-01"): ImageProvider {
  const base = process.env.MINIMAX_BASE_URL ?? "https://api.minimax.io";
  return {
    name: "minimax",
    async image(prompt) {
      const json = await postJson(`${base}/v1/image_generation`, key, {
        model, prompt, aspect_ratio: "3:4", response_format: "base64", n: 1,
      }, 90_000);
      const b64: string | undefined = json?.data?.image_base64?.[0];
      if (!b64) throw new ProviderError("error", "no image");
      return { data: Buffer.from(b64, "base64"), mime: "image/jpeg", provider: "minimax", model, costUsdMicros: 30_000 };
    },
  };
}

export function providersFromEnv(env = process.env): { chat: ChatProvider; image: ImageProvider; video: VideoProvider } {
  const key = env.MINIMAX_API_KEY;
  const image = env.PROVIDER_IMAGE === "minimax" && key ? minimaxImage(key) : mockImage;
  return { chat: chatFromEnv(env), image, video: videoProviderFromEnv(env) };
}

// ---------- 视频(异步任务:提交 → 轮询)----------
export interface VideoStartInput { prompt: string; imagePath: string; seconds: number; resolution: "768p" | "2k" }
export type VideoPoll = { status: "running" } | { status: "done"; data: Buffer; mime: string; costUsdMicros: number } | { status: "failed"; kind: ProviderErrorKind; message: string };
export interface VideoProvider { name: string; model: string; start(input: VideoStartInput): Promise<string>; poll(taskId: string): Promise<VideoPoll> }

const mockVideoTasks = new Map<string, { readyAt: number; fail?: ProviderErrorKind }>();
export const mockVideo: VideoProvider = {
  name: "mock", model: "mock-video",
  async start(input) {
    const id = `mock_${Math.random().toString(36).slice(2)}`;
    const fail = input.prompt.includes("#fail") ? "error" : input.prompt.includes("#blocked") ? "blocked" : undefined;
    mockVideoTasks.set(id, { readyAt: Date.now() + Number(process.env.MOCK_VIDEO_DELAY_MS ?? 4000), fail });
    return id;
  },
  async poll(taskId) {
    const t = mockVideoTasks.get(taskId);
    if (!t) return { status: "failed", kind: "error", message: "mock task lost (server restarted)" };
    if (Date.now() < t.readyAt) return { status: "running" };
    mockVideoTasks.delete(taskId);
    if (t.fail) return { status: "failed", kind: t.fail, message: `mock ${t.fail}` };
    return { status: "done", data: fs.readFileSync(path.join(placeholderDir(), "mock-video.mp4")), mime: "video/mp4", costUsdMicros: 0 };
  },
};

/**
 * MiniMax 图生视频(Hailuo)。未用真实 key 测试过,接入时需验证模型名与支持的时长。
 * 注意:单次请求的时长受模型限制(常见 6s / 10s);15–30 秒需要换支持长视频的模型(如 Seedance)或分段拼接。
 */
export function minimaxVideo(key: string, model = process.env.MINIMAX_VIDEO_MODEL ?? "MiniMax-Hailuo-02"): VideoProvider {
  const base = process.env.MINIMAX_BASE_URL ?? "https://api.minimax.io";
  const headers = { "content-type": "application/json", authorization: `Bearer ${key}` };
  return {
    name: "minimax", model,
    async start(input) {
      const img = fs.readFileSync(input.imagePath).toString("base64");
      const json = await postJson(`${base}/v1/video_generation`, key, {
        model, prompt: input.prompt, first_frame_image: `data:image/jpeg;base64,${img}`,
        duration: input.seconds, resolution: input.resolution === "2k" ? "1080P" : "768P",
      }, 60_000);
      if (!json?.task_id) throw new ProviderError("error", "no task_id");
      return String(json.task_id);
    },
    async poll(taskId) {
      const get = async (url: string) => {
        const r = await request(url, { headers });
        if (isBusy(r.status)) throw new ProviderError("error", `minimax HTTP ${r.status}`, true);
        return (await r.json().catch(() => ({}))) as any;
      };
      try {
      const q = await get(`${base}/v1/query/video_generation?task_id=${encodeURIComponent(taskId)}`);
      const st = String(q?.status ?? "");
      if (st === "Fail") return { status: "failed", kind: "error", message: q?.base_resp?.status_msg ?? "failed" };
      if (st !== "Success" || !q?.file_id) return { status: "running" };
      const f = await get(`${base}/v1/files/retrieve?file_id=${encodeURIComponent(q.file_id)}`);
      const url = f?.file?.download_url;
      if (!url) return { status: "failed", kind: "error", message: "no download url" };
      return { status: "done", data: await download(url), mime: "video/mp4", costUsdMicros: 0 };
      } catch (e) { return pollError(e); }
    },
  };
}

export function videoProviderFromEnv(env = process.env): VideoProvider {
  return env.PROVIDER_VIDEO === "minimax" && env.MINIMAX_API_KEY ? minimaxVideo(env.MINIMAX_API_KEY) : mockVideo;
}
