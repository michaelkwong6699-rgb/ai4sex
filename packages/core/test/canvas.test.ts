import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage, mockVideo } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { canvasCreations, canvasOptions, creditPackages } from "../src/db/schema.js";
import type { CanvasSpec } from "../src/canvas.js";

process.env.MOCK_VIDEO_DELAY_MS = "0";
let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
beforeEach(async () => {
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, video: mockVideo, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "canvas-test"), mediaBaseUrl: "/media" });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
});
afterEach(async () => { await ctx.close(); });

const person = (over: Record<string, string> = {}) => ({ gender: "female", age: "a22_29", ethnicity: "east_asian", skin: "fair", hair_style: "long_straight", hair_color: "black", face: "oval", body: "slim", outfit: "casual", ...over });
const spec = (n: number, over: Partial<CanvasSpec> = {}): CanvasSpec => ({ persons: Array.from({ length: n }, () => person()), era: "modern", scene: "cafe", action: n === 1 ? "smile" : "pose", ...over });
let k = 0;
async function user(paidUsd = 0) {
  const u = await core.accounts.register({ email: `c${++k}@t.io`, password: "password1", ageConfirmed: true, country: "US" });
  if (paidUsd) {
    const [p] = await ctx.db.insert(creditPackages).values({ name: `P${k}`, priceUsdCents: paidUsd * 100, credits: paidUsd * 20, sort: 50 }).returning();
    const { order } = await core.billing.createOrder({ userId: u.id, packageId: p!.id, channel: "web" });
    await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: `e${k}`, orderId: order.id, status: "paid" });
  }
  return u;
}

describe("角色画布", () => {
  it("价格:三人 = 双人 × 1.5,多人(4–10)= 双人 × 2.5;后台可改", async () => {
    const c = core.canvas;
    expect(await c.quote("image", 1)).toBe(10);
    expect(await c.quote("image", 2)).toBe(16);
    expect(await c.quote("image", 3)).toBe(24);
    expect(await c.quote("image", 4)).toBe(40);
    expect(await c.quote("image", 10)).toBe(40);
    expect(await c.quote("video", 2, 10, "768p")).toBe(120);
    expect(await c.quote("video", 3, 10, "768p")).toBe(180);
    expect(await c.quote("video", 7, 10, "768p")).toBe(300);
    const s = await core.settings.get("canvas");
    await core.settings.set("canvas", { ...s, prices: { ...s.prices, duoImage: 20, groupMultiplier: 3 } });
    expect(await c.quote("image", 5)).toBe(60);
  });

  it("单人出图扣 10 积分,提示词强调成年人;多人超过 10 人拒绝", async () => {
    const u = await user();
    const r = await core.canvas.createImage(u.id, spec(1), "img-1");
    expect(r.status).toBe("done");
    expect(r.prompt).toContain("adult");
    expect(r.prompt).toContain("over 18");
    expect((await core.ledger.balance(u.id)).total).toBe(20);
    await expect(core.canvas.createImage(u.id, spec(11), "img-2")).rejects.toMatchObject({ code: "INVALID_GROUP_SIZE" });
    // 重复请求号不重复扣
    await core.canvas.createImage(u.id, spec(1), "img-1");
    expect((await core.ledger.balance(u.id)).total).toBe(20);
  });

  it("钻石专属选项与时代-种族限制", async () => {
    const u = await user(20);
    await expect(core.canvas.createImage(u.id, spec(1, { era: "cyberpunk" }), "x1")).rejects.toMatchObject({ code: "OPTION_LOCKED" });
    await expect(core.canvas.createImage(u.id, spec(1, { era: "medieval" }), "x2")).rejects.toMatchObject({ code: "ERA_NOT_APPLICABLE" });
    const ok = await core.canvas.createImage(u.id, spec(1, { era: "tang" }), "x3");
    expect(ok.status).toBe("done");
    const rich = await user(100);
    expect((await core.canvas.createImage(rich.id, spec(1, { era: "cyberpunk" }), "x4")).status).toBe("done");
  });

  it("视频:时长按等级解锁;排队 → 完成后扣费;失败自动退还", async () => {
    const u = await user(30); // 白银:15 秒
    const img = await core.canvas.createImage(u.id, spec(2), "v-img");
    const before = (await core.ledger.balance(u.id)).total;
    await expect(core.canvas.createVideo(u.id, img.id, 20, "768p", "v0")).rejects.toMatchObject({ code: "DURATION_LOCKED" });
    await expect(core.canvas.createVideo(u.id, img.id, 10, "2k", "v0b")).rejects.toMatchObject({ code: "RESOLUTION_LOCKED" });
    const job = await core.canvas.createVideo(u.id, img.id, 15, "768p", "v1");
    expect(job.creditsCost).toBe(180); // 双人 12/秒 × 15
    expect((await core.ledger.balance(u.id)).total).toBe(before - 180); // 预扣
    await core.canvas.workerTick(); // 启动
    await core.canvas.workerTick(); // 完成
    const done = await core.canvas.get(u.id, job.id);
    expect(done!.status).toBe("done");
    expect(done!.mediaUrl).toMatch(/\.mp4$/);
    // 失败退还
    await ctx.db.update(canvasCreations).set({ prompt: "x #fail" }).where(eq(canvasCreations.id, img.id));
    const bad = await core.canvas.createVideo(u.id, img.id, 5, "768p", "v2");
    await core.canvas.workerTick(); await core.canvas.workerTick();
    expect((await core.canvas.get(u.id, bad.id))!.status).toBe("failed");
    expect((await core.ledger.balance(u.id)).total).toBe(before - 180);
  });

  it("会员卡:购买季卡获得白银等级 90 天", async () => {
    const u = await user();
    await ctx.db.update(creditPackages).set({ isActive: true }).where(eq(creditPackages.tierGrant, "silver"));
    const card = (await core.billing.packages()).find((p) => p.tierGrant === "silver")!;
    const { order } = await core.billing.createOrder({ userId: u.id, packageId: card.id, channel: "web" });
    await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: "card", orderId: order.id, status: "paid" });
    const t = await core.canvas.userTier(u.id);
    expect(t.key).toBe("silver");
    expect(t.maxSeconds).toBe(15);
  });

  it("单人图片设为私人伴侣:只有本人能聊,不出现在公共列表", async () => {
    const u = await user();
    const img = await core.canvas.createImage(u.id, spec(1), "comp-img");
    const c = await core.canvas.makeCompanion(u.id, img.id, { name: "Yuki", personality: "shy", locale: "en" });
    expect(c.persona).toContain("adult");
    expect((await core.chars.listActive("en")).some((x) => x.id === c.id)).toBe(false);
    expect((await core.canvas.myCompanions(u.id)).length).toBe(1);
    await core.chat.send({ userId: u.id, characterId: c.id, text: "hi", requestId: "cc1", channel: "web" });
    const other = await user();
    await expect(core.chat.send({ userId: other.id, characterId: c.id, text: "hi", requestId: "cc2", channel: "web" })).rejects.toMatchObject({ code: "CHARACTER_NOT_FOUND" });
    const duo = await core.canvas.createImage(u.id, spec(2), "duo-x");
    await expect(core.canvas.makeCompanion(u.id, duo.id, { name: "X", personality: "sweet", locale: "en" })).rejects.toMatchObject({ code: "SOURCE_NOT_FOUND" });
  });

  it("后台下架选项后不可再用", async () => {
    const u = await user();
    await ctx.db.update(canvasOptions).set({ isActive: false }).where(eq(canvasOptions.key, "cafe"));
    await expect(core.canvas.createImage(u.id, spec(1), "off-1")).rejects.toMatchObject({ code: "INVALID_OPTION" });
  });
});
