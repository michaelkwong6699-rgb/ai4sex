import { ProviderError, type ImageModelInfo, type ImageProvider, type ImageResult } from "./providers.js";

/** 收费 = 上游成本 × 3 */
export const IMAGE_MARKUP = 3;
/** 一张图收多少积分(用整数算,避免 0.05 × 3 × 20 变成 3.0000001 再进位成 4) */
export const imageCredits = (usd: number, perUsd: number) => Math.ceil((Math.round(usd * 1_000_000) * IMAGE_MARKUP * perUsd) / 1_000_000);

/** 出错时要依次试的模型:从选中的开始往后排;没选就从第一个开始。选了不存在的返回空 */
export function modelsFrom(models: ImageModelInfo[], key?: string) {
  const i = key ? models.findIndex((m) => m.key === key) : 0;
  return i < 0 ? [] : models.slice(i);
}
/** 只有上游出错才换下一个模型。被拦截的内容不换(不绕过审核);超时的不换(上游可能已经收了钱) */
export const canTryNext = (e: unknown) => e instanceof ProviderError && e.kind === "error";

/** 不向用户收费的出图(后台角色形象图):按顺序试,每个模型的失败交给 onFail 记录 */
export async function imageInOrder(p: ImageProvider, prompt: string, onFail: (model: string, e: unknown) => Promise<unknown>): Promise<ImageResult> {
  const queue: (string | undefined)[] = p.models?.length ? p.models.map((m) => m.key) : [undefined];
  for (const [i, key] of queue.entries()) {
    try { return await p.image(prompt, key); } catch (e) {
      await onFail(key ?? p.model ?? "-", e);
      if (i === queue.length - 1 || !canTryNext(e)) throw e;
    }
  }
  throw new ProviderError("error", "no image model");
}
