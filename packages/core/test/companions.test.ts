import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { seedCompanions, COMPANION_SEEDS } from "../src/seed-companions.js";
import { characters, characterCategories } from "../src/db/schema.js";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
let adminId = "";
beforeEach(async () => {
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "companions-test"), mediaBaseUrl: "/media" });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
  adminId = (await core.admin.login("a@a.io", "password1")).id;
});
afterEach(async () => { await ctx.close(); });
const cat = async (slug: string) => (await ctx.db.select().from(characterCategories).where(eq(characterCategories.slug, slug)))[0]!;

describe("大众情人:预设角色库", () => {
  it("首次启动:女 / 男 / 跨性别 + 1 个示例栏目,12 个官方角色,每个都有年龄、性格、知识库、8 种语言简介和开场白", async () => {
    const { categories, characters: list } = await core.chars.catalog("en");
    expect(categories.map((c) => c.slug)).toEqual(["female", "male", "trans", "listeners"]);
    expect(categories.find((c) => c.slug === "female")!.count).toBe(6);
    expect(categories.find((c) => c.slug === "male")!.count).toBe(4);
    expect(categories.find((c) => c.slug === "trans")!.count).toBe(2);
    expect(list).toHaveLength(12);
    expect(list.every((c) => c.age! >= 18)).toBe(true);
    expect(list.slice(0, 4).every((c) => c.featured)).toBe(true); // 热门排在前面
    const rows = await ctx.db.select().from(characters);
    for (const r of rows) {
      expect(r.personality.length, r.slug).toBeGreaterThan(20);
      expect(r.knowledge.split("\n").length, r.slug).toBeGreaterThanOrEqual(4);
      for (const l of ["en", "es", "ar", "hi", "ja", "ko", "zh-CN", "zh-TW"]) {
        expect(r.tagline[l], `${r.slug} tagline ${l}`).toBeTruthy();
        expect(r.greeting[l], `${r.slug} greeting ${l}`).toBeTruthy();
      }
    }
    // 分类名按语言
    expect((await core.chars.catalog("zh-CN")).categories.map((c) => c.name)).toEqual(["女生", "男生", "跨性别", "倾听陪伴"]);
  });

  it("只在第一次写入:后台改过、下架的角色,重启后不会被改回去", async () => {
    const luna = await core.chars.bySlug("luna");
    await ctx.db.update(characters).set({ personality: "admin edited", isActive: false }).where(eq(characters.id, luna!.id));
    await seedCompanions(ctx.db);
    const again = await core.chars.bySlug("luna");
    expect(again!.personality).toBe("admin edited");
    expect(again!.isActive).toBe(false);
    expect((await ctx.db.select().from(characters)).length).toBe(COMPANION_SEEDS.length);
  });

  it("老数据升级:原来只有 4 个角色、没有分类时,补齐分类和空字段,不覆盖已有内容", async () => {
    await ctx.db.delete(characterCategories);
    await ctx.db.update(characters).set({ categoryIds: [], personality: "", knowledge: "", age: 0 });
    await ctx.db.update(characters).set({ persona: "custom persona by admin" }).where(eq(characters.slug, "kai"));
    await seedCompanions(ctx.db);
    const kai = await core.chars.bySlug("kai");
    expect(kai!.persona).toBe("custom persona by admin");
    expect(kai!.personality).not.toBe("");
    expect(kai!.categoryIds).toEqual([(await cat("male")).id]);
  });

  it("聊天时把性格和知识库发给模型;问到知识库里的事,角色按知识库回答", async () => {
    const luna = (await core.chars.bySlug("luna"))!;
    const p = core.chars.systemPrompt(luna);
    expect(p).toContain("[Personality]");
    expect(p).toContain("FACT: Lives alone in a small apartment in Vancouver");
    expect(p).toContain("Your age: 24");
    const u = await core.accounts.register({ email: "kb@t.io", password: "password1", ageConfirmed: true, country: "US" });
    const r = await core.chat.send({ userId: u.id, characterId: luna.id, text: "What is the name of your cat?", requestId: "kb1", channel: "web" });
    expect(r.message.content).toContain("Mochi");
    // 用的是注册赠送的免费积分
    expect((await core.ledger.balance(u.id)).reward).toBe((await core.settings.get("signup_bonus")).credits - (await core.settings.get("prices")).chat_message);
  });

  it("隐藏分类:网站和 Bot 都看不到;只属于这个分类的角色也看不到,同时属于其他分类的照常显示", async () => {
    const trans = await cat("trans");
    await core.admin.saveCategory(adminId, { slug: "trans", name: trans.name, icon: trans.icon, sort: trans.sort, isActive: false }, trans.id);
    const r = await core.chars.catalog("en");
    expect(r.categories.some((c) => c.slug === "trans")).toBe(false);
    expect(r.characters.some((c) => c.slug === "nova")).toBe(false);
    expect(r.characters.find((c) => c.slug === "rio")!.categories).toEqual(["listeners"]); // Rio 也在「倾听陪伴」
  });

  it("按地区隐藏分类:只对该国家生效", async () => {
    const trans = await cat("trans");
    await core.admin.saveCategory(adminId, { slug: "trans", name: trans.name, icon: trans.icon, sort: trans.sort, hiddenCountries: ["ae", "SA", "bad"] }, trans.id);
    expect((await cat("trans")).hiddenCountries).toEqual(["AE", "SA"]);
    expect((await core.chars.catalog("en", "AE")).characters.some((c) => c.slug === "nova")).toBe(false);
    expect((await core.chars.catalog("en", "US")).characters.some((c) => c.slug === "nova")).toBe(true);
    expect((await core.chars.catalog("en", null)).characters.some((c) => c.slug === "nova")).toBe(true);
  });

  it("后台:新建特殊栏目并加角色;内置分类不能删、标识不能改;删除栏目后角色还在", async () => {
    const anime = await core.admin.saveCategory(adminId, { slug: "anime", name: { en: "Anime", "zh-CN": "二次元" }, icon: "🌸", sort: 20 });
    expect(anime!.kind).toBe("special");
    await expect(core.admin.saveCategory(adminId, { slug: "anime", name: { en: "x" } })).rejects.toThrow("SLUG_TAKEN");
    const yuna = (await core.chars.bySlug("yuna"))!;
    await core.admin.saveCharacter(adminId, { ...yuna, categoryIds: [...yuna.categoryIds, anime!.id] }, yuna.id);
    expect((await core.chars.catalog("zh-CN")).categories.find((c) => c.slug === "anime")).toMatchObject({ name: "二次元", count: 1 });

    const female = await cat("female");
    await expect(core.admin.deleteCategory(adminId, female.id)).rejects.toThrow("BUILTIN_CATEGORY");
    await expect(core.admin.saveCategory(adminId, { slug: "women", name: female.name }, female.id)).rejects.toThrow("BUILTIN_CATEGORY_SLUG");

    await core.admin.deleteCategory(adminId, anime!.id);
    const y2 = (await core.chars.bySlug("yuna"))!;
    expect(y2.categoryIds).toEqual([female.id]);
    expect(y2.isActive).toBe(true);
  });

  it("后台:角色年龄必须满 18 岁;分类必须存在", async () => {
    const base = { slug: "teen-test", name: "X", persona: "You are X, an adult companion." };
    await expect(core.admin.saveCharacter(adminId, { ...base, age: 17 })).rejects.toThrow("AGE_UNDER_18");
    await expect(core.admin.saveCharacter(adminId, { ...base, categoryIds: ["00000000-0000-0000-0000-000000000000"] })).rejects.toThrow("CATEGORY_NOT_FOUND");
    const ok = await core.admin.saveCharacter(adminId, { ...base, age: 0 });
    expect(ok!.age).toBe(0);
    expect((await core.chars.catalog("en")).characters.find((c) => c.slug === "teen-test")!.age).toBeNull();
  });
});
