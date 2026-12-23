import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { chatChain } from "../src/ai-models.js";
import { ProviderError, mockChat, mockImage, type ChatProvider, type ImageProvider } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { admins } from "../src/db/schema.js";

/** 后台决定用哪些模型、按什么顺序用:文字回复和图片都一样 */
let asked: string[], down: Record<string, "error" | "blocked">;
const bot = (key: string): ChatProvider => ({
  name: "up", model: key,
  async chat() { asked.push(key); if (down[key]) throw new ProviderError(down[key]!, key); return { text: `from ${key}`, provider: "up", model: key, costUsdMicros: 0 }; },
  async complete() { asked.push(`small:${key}`); if (down[key]) throw new ProviderError(down[key]!, key); return { text: "scene", provider: "up", model: key, costUsdMicros: 0 }; },
});
const chat = chatChain([
  { key: "best", label: "Best", usdIn: 1, usdOut: 5, use: bot("best"), heavy: true },
  { key: "fast", label: "Fast", usdIn: 0.1, usdOut: 0.3, use: bot("fast") },
  { key: "spare", label: "Spare", usdIn: 0, usdOut: 0, use: bot("spare") },
]);
const image: ImageProvider = {
  name: "pics", model: "a", models: [{ key: "a", label: "A", usd: 0.01 }, { key: "b", label: "B", usd: 0.03 }, { key: "c", label: "C", usd: 0.05 }],
  async image(_p, model = "a") { asked.push(`img:${model}`); return { ...(await mockImage.image("ok")), provider: "pics", model }; },
};

let ctx: Awaited<ReturnType<typeof freshDb>>, core: ReturnType<typeof createCore>, uid: string, cid: string, adminId: string, n = 0;
async function boot(c: ChatProvider = chat) {
  core = createCore({ db: ctx.db, chat: c, image, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "ai-models-test"), mediaBaseUrl: "/media", staticDir: path.resolve("../../apps/api/static") });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
  adminId = (await ctx.db.select().from(admins))[0]!.id;
  uid = (await core.accounts.register({ email: `m${++n}@t.io`, password: "password1", ageConfirmed: true, country: "US" })).id;
  cid = (await core.chars.bySlug("luna"))!.id;
  await core.ledger.creditPurchased(uid, 100, `top-${uid}`);
}
beforeEach(async () => { asked = []; down = {}; ctx = await freshDb(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(async () => { vi.restoreAllMocks(); await ctx.close(); });
const say = async () => (await core.chat.send({ userId: uid, characterId: cid, text: "hi", requestId: `s${++n}`, channel: "web" })).message.content;
const set = async (value: { chat: string[]; image: string[] }) => core.admin.saveSetting(adminId, "ai_models", core.aiModels.check(value));

describe("文字回复模型", () => {
  it("没设置过:按预设顺序,出错自动换下一个", async () => {
    await boot();
    expect(await say()).toBe("from best");
    down = { best: "error" };
    expect(await say()).toBe("from fast");
    down = { best: "error", fast: "error" };
    expect(await say()).toBe("from spare");
  });
  it("后台改了顺序、关掉某个:立即生效,关掉的不会再用", async () => {
    await boot();
    await set({ chat: ["spare", "best"], image: [] });
    expect(await say()).toBe("from spare");
    down = { spare: "error", best: "error" };
    asked = [];
    await expect(say()).rejects.toMatchObject({ code: "UPSTREAM_ERROR" });
    expect(asked).toEqual(["spare", "best"]);
  });
  it("内容被拦截:不换下一个模型绕过去", async () => {
    await boot();
    down = { best: "blocked" };
    await expect(say()).rejects.toMatchObject({ code: "CONTENT_BLOCKED" });
    expect(asked).toEqual(["best"]);
  });
  it("改写提示词这类小任务:先用便宜的,贵的排最后", async () => {
    await boot();
    await core.chat.photo({ userId: uid, characterId: cid, requestId: "p1", channel: "web", prompt: "red dress" });
    expect(asked[0]).toBe("small:fast");
  });
});

describe("图片模型", () => {
  it("顺序和开关同时作用于聊天照片、画布和角色形象图", async () => {
    await boot();
    expect((await core.chat.options(uid)).imageModels.map((m) => m.key)).toEqual(["a", "b", "c"]);
    await set({ chat: [], image: ["c", "a"] });
    expect((await core.chat.options(uid)).imageModels).toEqual([{ key: "c", label: "C", credits: 3 }, { key: "a", label: "A", credits: 1 }]);
    expect((await core.canvas.options(uid, "en")).imageModels.map((m) => m.key)).toEqual(["c", "a"]);
    await core.chat.photo({ userId: uid, characterId: cid, requestId: "p2", channel: "web" });
    await core.admin.previewPortrait({ imagePrompt: "a woman", age: 25 });
    expect(asked).toEqual(["img:c", "img:c"]);
    expect(await core.admin.portraitStatus()).toMatchObject({ live: true, model: "c", usdPerImage: 0.05 });
    await expect(core.chat.photo({ userId: uid, characterId: cid, requestId: "p3", channel: "web", model: "b" })).rejects.toMatchObject({ code: "MODEL_NOT_AVAILABLE" });
  });
});

describe("后台读取和保存", () => {
  it("列出全部模型、成本和现在的顺序", async () => {
    await boot();
    await set({ chat: ["fast"], image: ["b", "a"] });
    const s = await core.aiModels.status();
    expect(s.chat).toEqual({ provider: "up", models: [{ key: "best", label: "Best", usdIn: 1, usdOut: 5 }, { key: "fast", label: "Fast", usdIn: 0.1, usdOut: 0.3 }, { key: "spare", label: "Spare", usdIn: 0, usdOut: 0 }], order: ["fast"] });
    expect(s.image.order).toEqual(["b", "a"]);
    expect(s.image.models[2]).toEqual({ key: "c", label: "C", usd: 0.05, credits: 3 });
  });
  it("不存在的、重复的模型不能保存", async () => {
    await boot();
    await expect(set({ chat: ["nope"], image: [] })).rejects.toMatchObject({ code: "MODEL_NOT_AVAILABLE" });
    await expect(set({ chat: ["fast", "fast"], image: [] })).rejects.toMatchObject({ code: "DUPLICATE_MODEL_KEY" });
  });
  it("模拟模式没有可选模型:照常能聊", async () => {
    await boot(mockChat);
    expect((await core.aiModels.status()).chat).toMatchObject({ provider: "mock", models: [], order: [] });
    expect(await say()).toContain("mock");
  });
});
