import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { attuneEvents } from "../src/db/schema.js";

// 公开昵称:全站不重复;直播间只显示昵称,绝不显示注册名或邮箱前缀
let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
beforeEach(async () => {
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "ai4sex-nick-test"), mediaBaseUrl: "/media" });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
});
afterEach(async () => { await ctx.close(); });
const reg = (email: string, nickname?: string) => core.accounts.register({ email, password: "password1", nickname, ageConfirmed: true, country: "US", locale: "en" });

describe("公开昵称", () => {
  it("不分大小写、空格、全角半角、隐形字符,都算同一个昵称", async () => {
    await reg("a1@y.io", "Night Owl");
    for (const same of ["night owl", "  NIGHT  OWL ", "NightOwl", "Ｎｉｇｈｔ Ｏｗｌ", "Night\u200b Owl"]) {
      await expect(reg(`b${Math.random()}@y.io`, same)).rejects.toMatchObject({ code: "NICKNAME_TAKEN", status: 409 });
    }
    expect((await reg("a2@y.io", "Night Owl 2")).nickname).toBe("Night Owl 2");
  });

  it("太短、太长、像邮箱、只有符号或隐形字符的昵称不收", async () => {
    const u = await reg("c@y.io");
    for (const bad of ["", " ", "a", "x".repeat(21), "me@y.io", "me＠y.io", "\u200b\u200b\u200b", "...", "\u3164\u3164"]) {
      await expect(core.accounts.setNickname(u.id, bad)).rejects.toMatchObject({ code: "NICKNAME_INVALID" });
    }
    for (const ok of ["小月", "شمس", "नीला", "ねこ🐱"]) expect((await core.accounts.setNickname(u.id, ok)).nickname).toBe(ok);
  });

  it("两个人同时抢同一个昵称,只有一个成功", async () => {
    const a = await reg("d1@y.io"), b = await reg("d2@y.io");
    const r = await Promise.allSettled([core.accounts.setNickname(a.id, "Rival"), core.accounts.setNickname(b.id, "rival")]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ code: "NICKNAME_TAKEN" });
  });

  it("自己可以改大小写,换掉的旧昵称别人能用", async () => {
    const a = await reg("e1@y.io", "Moon"), b = await reg("e2@y.io");
    expect((await core.accounts.setNickname(a.id, "MOON")).nickname).toBe("MOON");
    await core.accounts.setNickname(a.id, "Sun");
    expect((await core.accounts.setNickname(b.id, "Moon")).nickname).toBe("Moon");
  });

  it("嵌入版知音只拿到昵称;没有昵称时是 member,不带邮箱前缀", async () => {
    const plain = await reg("zhang.wei1988@y.io"), named = await reg("f@y.io", "Comet");
    expect((await core.attuneBridge.access(plain.id)).name).toBe("member");
    expect((await core.attuneBridge.access(named.id)).name).toBe("Comet");
  });

  it("直播间里以前留下的邮箱前缀不再显示,换成昵称或 member", async () => {
    const plain = await reg("zhang.wei1988@y.io"), named = await reg("real.name@y.io", "Comet");
    const h = (await core.attune.liveHosts("en"))[0]!;
    const [r0] = await ctx.db.select().from(attuneEvents).limit(1);
    const before = await core.attune.room(h.slug, "en", "v");
    const sessionId = before.events[0]?.sessionId ?? r0?.sessionId ?? null;
    await ctx.db.insert(attuneEvents).values([
      { hostId: h.id, sessionId, type: "chat", userId: plain.id, name: "zhang.wei1988", text: "hi" },
      { hostId: h.id, sessionId, type: "gift", userId: named.id, name: "real.name", text: "rid:x" },
    ]);
    const ev = (await core.attune.events(h.id, 0, "v")).events.filter((e) => e.type === "chat" || e.type === "gift");
    expect(ev.map((e) => e.name)).toEqual(["member", "Comet"]);
    if (sessionId) expect(JSON.stringify((await core.attune.room(h.slug, "en", "v")).events)).not.toMatch(/zhang\.wei1988|real\.name/);
  });
});
