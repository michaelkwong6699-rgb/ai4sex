import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { admins, attuneHosts } from "../src/db/schema.js";

/** 官方数字人和大众情人的角色是同一个人:用同一张形象图,角色换图时数字人跟着换 */
let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
let adminId: string;
beforeEach(async () => {
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "host-look-test"), mediaBaseUrl: "/media" });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
  adminId = (await ctx.db.select().from(admins))[0]!.id;
});
afterEach(async () => { await ctx.close(); });
const lookOf = async (slug: string) => (await ctx.db.select().from(attuneHosts).where(eq(attuneHosts.slug, slug)))[0]!.avatarUrl;

describe("数字人的形象跟着角色走", () => {
  it("后台给角色生成写实图:用同一张图的数字人一起换,别的数字人不动", async () => {
    const luna = (await core.chars.bySlug("luna"))!;
    const xiaoyu = await lookOf("xiaoyu-live");
    const c = await core.admin.generatePortrait(adminId, luna.id);
    expect(c.avatarUrl).toMatch(/^\/media\//);
    expect(await lookOf("luna-live")).toBe(c.avatarUrl);
    expect(await lookOf("xiaoyu-live")).toBe(xiaoyu);
  });

  it("后台手动给角色换图:数字人也跟着换;只改别的内容时不动", async () => {
    const mei = (await core.chars.bySlug("mei"))!;
    await core.admin.saveCharacter(adminId, { ...mei, avatarUrl: "/media/new-mei.jpg" }, mei.id);
    expect(await lookOf("xiaoyu-live")).toBe("/media/new-mei.jpg");
    await core.admin.saveCharacter(adminId, { ...mei, avatarUrl: "/media/new-mei.jpg", name: "Mei Mei" }, mei.id);
    expect(await lookOf("xiaoyu-live")).toBe("/media/new-mei.jpg");
  });

  it("用户自己的主播、单独换过形象的数字人:不受影响", async () => {
    const luna = (await core.chars.bySlug("luna"))!;
    const u = await core.accounts.register({ email: "own@t.io", password: "password1", ageConfirmed: true, country: "US" });
    await ctx.db.update(attuneHosts).set({ ownerId: u.id }).where(eq(attuneHosts.slug, "luna-live"));
    await core.admin.generatePortrait(adminId, luna.id);
    expect(await lookOf("luna-live")).toBe(luna.avatarUrl);
    await ctx.db.update(attuneHosts).set({ ownerId: null, avatarUrl: "/media/special.jpg" }).where(eq(attuneHosts.slug, "luna-live"));
    await core.admin.generatePortrait(adminId, luna.id);
    expect(await lookOf("luna-live")).toBe("/media/special.jpg");
  });
});
