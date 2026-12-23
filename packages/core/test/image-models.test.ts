import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { eq, like } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { ProviderError, mockChat, mockImage, type ImageProvider } from "../src/providers.js";
import { imageCredits } from "../src/image-models.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { admins, canvasCreations, providerCalls } from "../src/db/schema.js";
import type { CanvasSpec } from "../src/canvas.js";

/** 有多个模型的出图服务:按优先顺序排,每个模型按成本 × 3 单独收费 */
const models = [{ key: "alpha", label: "Alpha", usd: 0.01 }, { key: "beta-v5", label: "Beta V5", usd: 0.03 }, { key: "gamma", label: "Gamma", usd: 0.05 }];
let fail: Record<string, "error" | "timeout" | "blocked">, asked: string[], prompts: string[];
const many: ImageProvider = {
  name: "many", model: "alpha", usdPerImage: 0.01, models,
  async image(prompt, model = "alpha") {
    asked.push(model); prompts.push(prompt);
    if (fail[model]) throw new ProviderError(fail[model]!, `${model} ${fail[model]}`);
    return { ...(await mockImage.image("ok")), provider: "many", model, costUsdMicros: models.find((m) => m.key === model)!.usd * 1e6 };
  },
};

let ctx: Awaited<ReturnType<typeof freshDb>>, core: ReturnType<typeof createCore>, uid: string, cid: string, k = 0;
const total = async () => (await core.ledger.balance(uid)).total;
beforeEach(async () => {
  fail = {}; asked = []; prompts = [];
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat: mockChat, image: many, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "image-models-test"), mediaBaseUrl: "/media", staticDir: path.resolve("../../apps/api/static") });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
  uid = (await core.accounts.register({ email: `m${++k}@t.io`, password: "password1", ageConfirmed: true, country: "US" })).id;
  cid = (await core.chars.listActive("en"))[0]!.id;
  await core.ledger.creditPurchased(uid, 100, `top-${uid}`);
});
afterEach(async () => { await ctx.close(); });
const person = { gender: "female", age: "a22_29", ethnicity: "east_asian", skin: "fair", hair_style: "long_straight", hair_color: "black", face: "oval", body: "slim", outfit: "casual" };
const spec = (n = 1): CanvasSpec => ({ persons: Array.from({ length: n }, () => person), era: "modern", scene: "cafe", action: n === 1 ? "smile" : "pose" });
const photo = (requestId: string, model?: string) => core.chat.photo({ userId: uid, characterId: cid, requestId, channel: "web", model });

describe("价格", () => {
  it("成本 × 3,换算成积分后向上取整", () => {
    expect([0.01, 0.03, 0.05, 0.1].map((usd) => imageCredits(usd, 20))).toEqual([1, 2, 3, 6]);
  });
  it("画布和聊天照片都列出全部模型和各自的积分,顺序就是优先顺序", async () => {
    const list = [{ key: "alpha", label: "Alpha", credits: 1 }, { key: "beta-v5", label: "Beta V5", credits: 2 }, { key: "gamma", label: "Gamma", credits: 3 }];
    const o = await core.canvas.options(uid, "en");
    expect(o.imageModels).toEqual(list);
    expect(o.prices.image).toEqual({ single: 1, duo: 1, trio: 1, group: 1 }); // 上游按张收费,和人数无关
    const c = await core.chat.options(uid);
    expect(c.imageModels).toEqual(list);
    expect(c.imageFallback).toBe(true);
  });
});

describe("画布", () => {
  it("不选时用第一个;选了就用选的那个,按它的价格收", async () => {
    let before = await total();
    expect(await core.canvas.createImage(uid, spec(), "c-1")).toMatchObject({ status: "done", creditsCost: 1 });
    expect(before - (await total())).toBe(1);
    before = await total();
    expect(await core.canvas.createImage(uid, spec(3), "c-2", "gamma")).toMatchObject({ status: "done", creditsCost: 3 });
    expect(before - (await total())).toBe(3);
    expect(asked).toEqual(["alpha", "gamma"]);
    await expect(core.canvas.createImage(uid, spec(), "c-3", "nope")).rejects.toMatchObject({ code: "MODEL_NOT_AVAILABLE" });
  });
  it("第一个出错自动换下一个,只收实际用的那个;重发同一个请求不再生成", async () => {
    fail = { alpha: "error" };
    const before = await total();
    const c = await core.canvas.createImage(uid, spec(), "c-4");
    expect(c).toMatchObject({ status: "done", creditsCost: 2 });
    expect(before - (await total())).toBe(2);
    expect((await core.canvas.createImage(uid, spec(), "c-4")).id).toBe(c.id);
    expect(asked).toEqual(["alpha", "beta-v5"]);
    expect((await ctx.db.select().from(providerCalls).where(like(providerCalls.requestId, "c-4%"))).map((x) => [x.model, x.status]).sort()).toEqual([["alpha", "error"], ["beta-v5", "ok"]]);
  });
  it("全部出错:全额退还", async () => {
    fail = { alpha: "error", "beta-v5": "error", gamma: "error" };
    const before = await total();
    await expect(core.canvas.createImage(uid, spec(), "c-5")).rejects.toMatchObject({ code: "UPSTREAM_ERROR", extra: { refunded: true } });
    expect(await total()).toBe(before);
    expect(asked).toEqual(["alpha", "beta-v5", "gamma"]);
    expect((await ctx.db.select().from(canvasCreations).where(eq(canvasCreations.requestId, "c-5")))[0]).toMatchObject({ status: "failed" });
  });
  it("内容被拦截或超时:不换模型(不绕过审核;超时的可能已经花了钱),退还积分", async () => {
    for (const [kind, code] of [["blocked", "CONTENT_BLOCKED"], ["timeout", "UPSTREAM_TIMEOUT"]] as const) {
      fail = { alpha: kind }; asked = [];
      const before = await total();
      await expect(core.canvas.createImage(uid, spec(), `c-${kind}`)).rejects.toMatchObject({ code });
      expect([asked, await total()]).toEqual([["alpha"], before]);
    }
  });
  it("余额只够第一个:它出错后不硬换更贵的,退还并提示出错", async () => {
    const b = await total();
    await core.ledger.hold(uid, b - 1, "spend", "test"); await core.ledger.confirm("spend");
    fail = { alpha: "error" };
    await expect(core.canvas.createImage(uid, spec(), "c-6")).rejects.toMatchObject({ code: "UPSTREAM_ERROR" });
    expect([asked, await total()]).toEqual([["alpha"], 1]);
  });
});

describe("聊天照片", () => {
  it("默认第一个,出错换下一个,按实际用的收,并记下是哪个模型", async () => {
    fail = { alpha: "error" };
    const before = await total();
    const r = await photo("p-1");
    expect(r.price).toBe(2);
    expect(before - (await total())).toBe(2);
    expect(r.message).toMatchObject({ creditsCost: 2, meta: { model: "beta-v5", modelLabel: "Beta V5" } });
    expect((await photo("p-1")).message.id).toBe(r.message.id);
    expect(asked).toEqual(["alpha", "beta-v5"]);
    expect(prompts[0]).not.toMatch(/reference photo/i); // 这些模型不看参考图
  });
  it("可以指定模型;被拦截不换", async () => {
    expect((await photo("p-2", "gamma")).price).toBe(3);
    fail = { "beta-v5": "blocked" }; asked = [];
    const before = await total();
    await expect(photo("p-3", "beta-v5")).rejects.toMatchObject({ code: "CONTENT_BLOCKED" });
    expect([asked, await total()]).toEqual([["beta-v5"], before]);
    await expect(photo("p-4", "seedream")).rejects.toMatchObject({ code: "MODEL_NOT_AVAILABLE" });
  });
});

it("后台角色形象图:同样按顺序,出错换下一个,每次都记下成本", async () => {
  fail = { alpha: "error" };
  const [admin] = await ctx.db.select().from(admins);
  await core.admin.generatePortrait(admin!.id, cid);
  expect(asked).toEqual(["alpha", "beta-v5"]);
  expect((await ctx.db.select().from(providerCalls).where(eq(providerCalls.feature, "character_portrait"))).map((x) => [x.model, x.status, x.costUsdMicros]).sort()).toEqual([["alpha", "error", 0], ["beta-v5", "ok", 30_000]]);
});
