import { imageCredits } from "./image-models.js";
import { ProviderError, type ChatModelInfo, type ChatProvider, type ChatResult, type ImageProvider } from "./providers.js";
import { AppError } from "./services.js";
import type { Settings } from "./settings.js";

/**
 * 文字回复和出图用哪些模型、按什么顺序用。
 * 有哪些模型由接入代码决定(要有密钥才有);后台只能开关和排顺序,存在设置 ai_models 里。没设置过就按接入时的预设顺序。
 */

/** 按后台的顺序取模型,没列出的 = 关掉。没设置过,或设置里的模型都已不存在:用全部,保持预设顺序 */
export function inOrder<T extends { key: string }>(list: T[], order: string[] = []): T[] {
  const picked = order.flatMap((k) => list.find((m) => m.key === k) ?? []);
  return picked.length ? picked : list;
}

/** heavy = 贵的模型:改写提示词这类小任务排到最后 */
export interface ChatEntry extends ChatModelInfo { use: ChatProvider; heavy?: boolean }

/** 多个聊天模型依次用:出错或超时换下一个;内容被拦截时不换(不能换个模型绕过审核) */
export function chatChain(entries: ChatEntry[]): ChatProvider {
  const nameOf = (e: ChatEntry) => [e.use.name, e.use.model].filter(Boolean).join(" ");
  async function run(list: ChatEntry[], ask: (p: ChatProvider) => Promise<ChatResult>) {
    for (const [i, e] of list.entries()) {
      try { return await ask(e.use); } catch (err) {
        const next = list[i + 1];
        if (!next || (err instanceof ProviderError && err.kind === "blocked")) throw err;
        console.warn(`[chat] ${nameOf(e)} failed, using ${nameOf(next)}: ${(err as Error).message}`);
      }
    }
    throw new ProviderError("error", "no chat model");
  }
  const small = (order?: string[]) => {
    const list = inOrder(entries, order).filter((e) => e.use.complete);
    return [...list.filter((e) => !e.heavy), ...list.filter((e) => e.heavy)];
  };
  return {
    name: entries[0]!.use.name, model: entries[0]!.use.model,
    models: entries.map(({ key, label, usdIn, usdOut }) => ({ key, label, usdIn, usdOut })),
    chat: (input, order) => run(inOrder(entries, order), (p) => p.chat(input)),
    ...(entries.some((e) => e.use.complete) ? { complete: (system: string, text: string, order?: string[]) => run(small(order), (p) => p.complete!(system, text)) } : {}),
  };
}

export function createAiModels(settings: Settings, chat: ChatProvider, image: ImageProvider) {
  const cfg = () => settings.get("ai_models");
  const chatModels = chat.models ?? [], imageModels = image.models ?? [];
  return {
    /** 每次调用都按后台现在的顺序 */
    chat: {
      ...chat,
      chat: async (input) => chat.chat(input, (await cfg()).chat),
      ...(chat.complete ? { complete: async (system: string, text: string) => chat.complete!(system, text, (await cfg()).chat) } : {}),
    } as ChatProvider,

    async status() {
      const c = await cfg();
      const { perUsd } = await settings.get("credits");
      return {
        chat: { provider: chat.name, models: chatModels, order: inOrder(chatModels, c.chat).map((m) => m.key) },
        image: { provider: image.name, models: imageModels.map((m) => ({ ...m, credits: imageCredits(m.usd, perUsd) })), order: inOrder(imageModels, c.image).map((m) => m.key) },
      };
    },
    /** 只能选接入了的模型,不能重复。空的 = 恢复预设 */
    check(value: { chat: string[]; image: string[] }) {
      for (const [keys, models] of [[value.chat, chatModels], [value.image, imageModels]] as const) {
        if (new Set(keys).size !== keys.length) throw new AppError("DUPLICATE_MODEL_KEY");
        if (keys.some((k) => !models.some((m) => m.key === k))) throw new AppError("MODEL_NOT_AVAILABLE");
      }
      return value;
    },
  };
}
