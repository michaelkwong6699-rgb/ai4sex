import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { freshDb } from "./helpers.js";
import { createCore, AppError } from "../src/services.js";
import { mockChat, mockImage } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
beforeEach(async () => {
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "ai4sex-test-media"), mediaBaseUrl: "/media" });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
});
afterEach(async () => { await ctx.close(); });

async function newUser(email = "x@y.io") {
  return core.accounts.register({ email, password: "password1", ageConfirmed: true, country: "US", locale: "en" });
}

describe("业务流程", () => {
  it("注册送 30 赠送积分;未勾选 18+ 不能注册;中国大陆 IP 拒绝注册", async () => {
    const u = await newUser();
    expect(await core.ledger.balance(u.id)).toEqual({ purchased: 0, reward: 30, total: 30 });
    await expect(core.accounts.register({ email: "b@y.io", password: "password1", ageConfirmed: false })).rejects.toMatchObject({ code: "AGE_GATE_REQUIRED" });
    await expect(core.accounts.register({ email: "c@y.io", password: "password1", ageConfirmed: true, country: "CN" })).rejects.toMatchObject({ code: "REGION_BLOCKED" });
  });

  it("没设昵称:注册名和邮箱前缀都不发给上游 AI;设了昵称才发昵称", async () => {
    const sent: any[] = [];
    const spy = { name: "spy", chat: async (i: any) => { sent.push(i); return { text: "ok", provider: "spy", model: "m", costUsdMicros: 0 }; } };
    const c = createCore({ db: ctx.db, chat: spy, image: mockImage, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "ai4sex-test-media"), mediaBaseUrl: "/media" });
    const luna = (await c.chars.bySlug("luna"))!;
    const say = async (userId: string, requestId: string) => { await c.chat.send({ userId, characterId: luna.id, text: "hi", requestId, channel: "web" }); return sent.at(-1); };
    const plain = await newUser("zhang.wei1988@y.io");
    expect(JSON.stringify(await say(plain.id, "p1"))).not.toContain("zhang.wei1988");
    const named = await c.accounts.register({ email: "n@y.io", password: "password1", displayName: "Real Name", ageConfirmed: true, country: "US", locale: "en" });
    expect(JSON.stringify(await say(named.id, "p2"))).not.toContain("Real Name");
    await c.accounts.updateProfile(plain.id, { nicknameForAi: "Max" });
    expect((await say(plain.id, "p3")).nickname).toBe("Max");
  });

  it("聊天扣 1 积分;上游失败自动退还", async () => {
    const u = await newUser();
    const luna = (await core.chars.bySlug("luna"))!;
    const r = await core.chat.send({ userId: u.id, characterId: luna.id, text: "hi", requestId: "m1", channel: "web" });
    expect(r.balance.total).toBe(29);
    await expect(core.chat.send({ userId: u.id, characterId: luna.id, text: "hi #fail", requestId: "m2", channel: "web" })).rejects.toMatchObject({ code: "UPSTREAM_ERROR" });
    await expect(core.chat.send({ userId: u.id, characterId: luna.id, text: "hi #blocked", requestId: "m3", channel: "web" })).rejects.toMatchObject({ code: "CONTENT_BLOCKED" });
    expect((await core.ledger.balance(u.id)).total).toBe(29);
    expect((await core.chat.history(u.id, luna.id)).length).toBe(2);
  });

  it("照片按默认模型(Seedream 6 积分)扣费并保存图片;积分不足返回 402", async () => {
    const u = await newUser();
    const luna = (await core.chars.bySlug("luna"))!;
    const r = await core.chat.photo({ userId: u.id, characterId: luna.id, requestId: "p1", channel: "web" });
    expect(r.message.mediaUrl).toMatch(/^\/media\//);
    expect(r.balance.total).toBe(24);
    for (const id of ["p2", "p3", "p4", "p5"]) await core.chat.photo({ userId: u.id, characterId: luna.id, requestId: id, channel: "web" });
    const e = await core.chat.photo({ userId: u.id, characterId: luna.id, requestId: "p6", channel: "web" }).catch((x) => x);
    expect(e).toBeInstanceOf(AppError);
    expect(e.status).toBe(402);
  });

  it("充值回调重复多次只到账一次,赠送部分记为奖励积分", async () => {
    const u = await newUser();
    const pkg = (await core.billing.packages()).find((p) => p.name === "Plus")!;
    const { order } = await core.billing.createOrder({ userId: u.id, packageId: pkg.id, channel: "web" });
    for (let i = 0; i < 3; i++) {
      await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: `e${i}`, orderId: order.id, status: "paid" });
    }
    expect(await core.ledger.balance(u.id)).toEqual({ purchased: 200, reward: 40, total: 240 });
    expect((await core.admin.reconcile()).paidOrdersWithoutCredit).toEqual([]);
  });

  it("少付在 1% 容差内视为付清,超出则不到账", async () => {
    const u = await newUser();
    const pkg = (await core.billing.packages())[0]!;
    const a = await core.billing.createOrder({ userId: u.id, packageId: pkg.id, channel: "web" });
    await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: "a", orderId: a.order.id, status: "partially_paid", paidAmount: 99.5, expectedAmount: 100 });
    expect((await core.billing.orderById(a.order.id))!.status).toBe("paid");
    const b = await core.billing.createOrder({ userId: u.id, packageId: pkg.id, channel: "web" });
    await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: "b", orderId: b.order.id, status: "partially_paid", paidAmount: 90, expectedAmount: 100 });
    expect((await core.billing.orderById(b.order.id))!.status).toBe("partially_paid");
    expect((await core.ledger.balance(u.id)).purchased).toBe(100);
  });

  it("Telegram 用户确认 18+ 前不能聊天;绑定码可并入网站账号", async () => {
    const { user: tg } = await core.accounts.upsertTelegram({ id: 12345, username: "tguser", languageCode: "zh-hans" });
    expect(tg.locale).toBe("zh-CN");
    const luna = (await core.chars.bySlug("luna"))!;
    await expect(core.chat.send({ userId: tg.id, characterId: luna.id, text: "hi", requestId: "t1", channel: "telegram" })).rejects.toMatchObject({ code: "AGE_GATE_REQUIRED" });
    await core.accounts.confirmTelegramGate(tg.id);
    await core.chat.send({ userId: tg.id, characterId: luna.id, text: "hi", requestId: "t2", channel: "telegram" });
    const web = await newUser("w@y.io");
    const code = await core.accounts.createLinkCode(web.id);
    const merged = await core.accounts.linkTelegram(code, tg.id);
    expect(merged.id).toBe(web.id);
    expect(merged.telegramId).toBe(12345);
    expect((await core.chat.history(web.id, luna.id)).length).toBe(2);
  });

  it("公告按投放位置和语言筛选;后台可看首页统计", async () => {
    const u = await newUser();
    const list = await core.notices.activeFor({ placement: "web_banner", user: { id: u.id, locale: "en", country: "US" }, locale: "en" });
    expect(list.length).toBe(1);
    const admin = await core.admin.login("a@a.io", "password1");
    await core.admin.saveAnnouncement(admin.id, { type: "policy", title: { ja: "規約更新" }, body: { ja: "..." }, placements: ["web_popup"], audience: { locales: ["ja"] }, requireAck: true });
    expect((await core.notices.activeFor({ placement: "web_popup", user: null, locale: "en" })).length).toBe(0);
    expect((await core.notices.activeFor({ placement: "web_popup", user: null, locale: "ja" })).length).toBe(1);
    const d = await core.admin.dashboard();
    expect(d.today.registrations).toBe(1);
    expect(d.total.registrations).toBe(1);
  });
});
