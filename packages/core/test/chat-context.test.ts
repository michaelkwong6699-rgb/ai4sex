import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { ProviderError, mockImage, type ChatInput, type ChatProvider, type ImageProvider } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { providerCalls } from "../src/db/schema.js";
import { seed } from "../src/seed.js";

/** 角色要看到顺序正确的聊天记录;要照片时,图里的内容要按用户写的来 */
const REWRITTEN = "24 year old woman, long silver hair, red dress, standing on a sunny beach";
let seen: ChatInput[], asked: string[], prompts: string[], rewrite: NonNullable<ChatProvider["complete"]>;
const answer = (text: string) => ({ text, provider: "t", model: "t-chat", costUsdMicros: 5 });
const chat: ChatProvider = {
  name: "t",
  async chat(input) { seen.push(input); return answer(`答:${input.userText}`); },
  complete: (system, text) => { asked.push(text); return rewrite(system, text); },
};
const image: ImageProvider = {
  name: "t", model: "a", models: [{ key: "a", label: "A", usd: 0.01 }],
  async image(prompt) { prompts.push(prompt); return { ...(await mockImage.image("ok")), provider: "t", model: "a" }; },
};

let ctx: Awaited<ReturnType<typeof freshDb>>, core: ReturnType<typeof createCore>, uid: string, cid: string, n = 0;
beforeEach(async () => {
  seen = []; asked = []; prompts = []; rewrite = async () => answer(REWRITTEN);
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat, image, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "chat-context-test"), mediaBaseUrl: "/media", staticDir: path.resolve("../../apps/api/static") });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
  uid = (await core.accounts.register({ email: `x${++n}@t.io`, password: "password1", ageConfirmed: true, country: "US" })).id;
  cid = (await core.chars.bySlug("luna"))!.id;
  await core.ledger.creditPurchased(uid, 100, `top-${uid}`);
});
afterEach(() => ctx.close());

const say = (text: string) => core.chat.send({ userId: uid, characterId: cid, text, requestId: `s-${++n}`, channel: "web" });
const photo = (prompt?: string) => core.chat.photo({ userId: uid, characterId: cid, requestId: `p-${++n}`, channel: "web", prompt });
const total = async () => (await core.ledger.balance(uid)).total;

describe("聊天记录的顺序", () => {
  it("永远是用户先说、角色再答:页面上和发给角色的都一样", async () => {
    // 一问一答是同时写入的,时间完全相同。数据少的时候数据库会不走索引、直接排序,这时最容易排反
    for (const o of ["enable_indexscan", "enable_bitmapscan", "enable_indexonlyscan"]) await ctx.db.execute(sql.raw(`set ${o} = off`));
    for (const t of ["一", "二", "三", "四"]) await say(t);
    const rows = await core.chat.history(uid, cid);
    expect(rows.map((m) => m.content)).toEqual(["一", "答:一", "二", "答:二", "三", "答:三", "四", "答:四"]);
    expect(seen.at(-1)!.history.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user", "assistant"]);
  });
});

describe("聊天照片按用户的要求来", () => {
  it("中文要求先改写成英文提示词,和角色外貌合在一起再出图;改写的花费记账", async () => {
    await photo("穿红裙子站在海边");
    expect(asked[0]).toContain("穿红裙子站在海边");
    expect(asked[0]).toContain("silver hair");
    expect(prompts[0]).toContain(REWRITTEN);
    expect(prompts[0]).not.toMatch(/apartment|穿红裙子/); // 原来写死的「晚上、公寓」不再和要求打架
    const calls = await ctx.db.select().from(providerCalls).where(eq(providerCalls.feature, "photo_prompt"));
    expect(calls).toHaveLength(1);
  });

  it("没写要求:用角色原来的描述,不多花一次改写", async () => {
    await photo();
    expect(asked).toEqual([]);
    expect(prompts[0]).toContain("cozy apartment");
  });

  it("改写失败:照样出图,用户的要求放在最前面", async () => {
    rewrite = async () => { throw new ProviderError("error", "down"); };
    await photo("red dress at the beach");
    expect(prompts[0]!.indexOf("red dress at the beach")).toBe(0);
    expect(prompts[0]).toContain("silver hair");
  });

  it("要求里有未成年内容:不出图、不扣积分", async () => {
    const before = await total();
    for (const t of ["穿高中生制服", "make her 15 years old", "as a schoolgirl"]) await expect(photo(t)).rejects.toMatchObject({ code: "CONTENT_BLOCKED" });
    expect([asked, prompts]).toEqual([[], []]);
    expect(await total()).toBe(before);
  });

  it("改写结果里才看出未成年,或改写时判定不能做:也不出图,积分退回", async () => {
    const before = await total();
    for (const t of ["a teenage girl on a beach", "BLOCKED"]) {
      rewrite = async () => answer(t);
      await expect(photo("换个别的说法")).rejects.toMatchObject({ code: "CONTENT_BLOCKED" });
    }
    expect(prompts).toEqual([]);
    expect(await total()).toBe(before);
  });
});
