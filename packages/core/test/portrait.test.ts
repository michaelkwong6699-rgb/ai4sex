import { describe, it, expect, beforeAll, afterAll } from "vitest";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage, ProviderError, type ImageProvider } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { admins, auditLogs, providerCalls } from "../src/db/schema.js";
import { portraitPrompt } from "../src/portrait.js";
import { seed } from "../src/seed.js";

/** 后台给角色生成写实形象图。上游全部是替身,不花钱 */
let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
let adminId: string;
const prompts: string[] = [];
let fail: ProviderError | null = null;
const fake: ImageProvider = {
  name: "fake", model: "fake-photo", usdPerImage: 0.03,
  async image(prompt) {
    prompts.push(prompt);
    if (fail) throw fail;
    return { data: Buffer.from("jpg"), mime: "image/jpeg", provider: "fake", model: "fake-photo", costUsdMicros: 30_000 };
  },
};
beforeAll(async () => {
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, portrait: fake, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "ai4sex-test-media"), mediaBaseUrl: "/media" });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
  adminId = (await ctx.db.select().from(admins))[0]!.id;
});
afterAll(async () => { await ctx.close(); });
const calls = () => ctx.db.select().from(providerCalls).where(eq(providerCalls.feature, "character_portrait"));

describe("形象图提示词", () => {
  it("写实照片、单人、成年、衣着完整", () => {
    const p = portraitPrompt({ imagePrompt: "Luna, 24 year old woman, silver hair", age: 24 }).toLowerCase();
    for (const part of ["luna, 24 year old woman, silver hair", "photorealistic", "24 years old", "adult", "fully clothed", "one person"]) expect(p).toContain(part);
  });
  it("没填年龄也写明是成年人", () => { expect(portraitPrompt({ imagePrompt: "a woman with red hair", age: 0 })).toMatch(/adult/i); });
  it("没写外貌、年龄不满 18、描述像未成年人:拒绝", () => {
    expect(() => portraitPrompt({ imagePrompt: "  ", age: 24 })).toThrow("IMAGE_PROMPT_REQUIRED");
    expect(() => portraitPrompt({ imagePrompt: "a woman", age: 17 })).toThrow("AGE_UNDER_18");
    for (const bad of ["a teenage girl", "16 year old woman", "17-year-old", "a schoolgirl", "underage", "a child", "未成年", "15岁的女生", "萝莉"]) {
      expect(() => portraitPrompt({ imagePrompt: bad, age: 24 }), bad).toThrow("AGE_UNDER_18");
    }
  });
  it("12 个官方角色的外貌描述都能用", async () => {
    const list = await core.admin.listCharacters();
    expect(list).toHaveLength(12);
    for (const c of list) expect(portraitPrompt(c)).toContain(c.imagePrompt);
  });
});

describe("生成形象图", () => {
  it("预览:只返回图片地址,不改角色;记一笔上游费用", async () => {
    const before = await core.admin.listCharacters();
    const r = await core.admin.previewPortrait({ imagePrompt: "Hana, 25 year old woman", age: 25 });
    expect(r.url).toMatch(/^\/media\/.+\.jpg$/);
    expect(await core.admin.listCharacters()).toEqual(before);
    expect(await calls()).toMatchObject([{ provider: "fake", model: "fake-photo", status: "ok", costUsdMicros: 30_000 }]);
  });
  it("直接用到角色上:换头像,其他资料不动,操作记录里留着旧图地址", async () => {
    const luna = (await core.chars.bySlug("luna"))!;
    const c = await core.admin.generatePortrait(adminId, luna.id);
    expect(c.avatarUrl).toMatch(/^\/media\//);
    expect(c).toEqual({ ...luna, avatarUrl: c.avatarUrl });
    const [log] = await ctx.db.select().from(auditLogs).where(eq(auditLogs.action, "character.portrait"));
    expect(JSON.stringify(log)).toContain("/static/avatars/luna.png");
  });
  it("上游出错 / 超时 / 被拦截:旧头像还在,费用记 0,错误能看懂", async () => {
    const kai = (await core.chars.bySlug("kai"))!;
    for (const [kind, code] of [["error", "UPSTREAM_ERROR"], ["timeout", "UPSTREAM_TIMEOUT"], ["blocked", "CONTENT_BLOCKED"]] as const) {
      fail = new ProviderError(kind, "x");
      await expect(core.admin.generatePortrait(adminId, kai.id)).rejects.toMatchObject({ code });
    }
    fail = null;
    expect((await core.chars.bySlug("kai"))!.avatarUrl).toBe(kai.avatarUrl);
    expect((await calls()).filter((c) => c.status !== "ok").map((c) => [c.status, c.costUsdMicros])).toEqual([["error", 0], ["timeout", 0], ["blocked", 0]]);
  });
  it("找不到角色:不调用上游", async () => {
    const n = prompts.length;
    await expect(core.admin.generatePortrait(adminId, "00000000-0000-0000-0000-000000000000")).rejects.toMatchObject({ code: "CHARACTER_NOT_FOUND" });
    expect(prompts).toHaveLength(n);
  });
  it("24 小时内最多 60 张,防止误点把余额花光", async () => {
    const used = (await calls()).length;
    await ctx.db.insert(providerCalls).values(Array.from({ length: 60 - used }, (_, i) => ({ requestId: `x${i}`, feature: "character_portrait", provider: "fake", model: "m", status: "ok", latencyMs: 1 })));
    const n = prompts.length;
    await expect(core.admin.previewPortrait({ imagePrompt: "a woman", age: 25 })).rejects.toMatchObject({ code: "PORTRAIT_DAILY_LIMIT" });
    expect(prompts).toHaveLength(n);
  });
});

describe("新建角色", () => {
  it("网址标识重复:明确提示,不是服务器错误", async () => {
    await expect(core.admin.saveCharacter(adminId, { slug: "luna", name: "Luna 2", persona: "You are another Luna." })).rejects.toMatchObject({ code: "SLUG_TAKEN", status: 409 });
    const kai = (await core.chars.bySlug("kai"))!;
    await expect(core.admin.saveCharacter(adminId, { ...kai, slug: "luna" }, kai.id)).rejects.toMatchObject({ code: "SLUG_TAKEN" });
  });
});
