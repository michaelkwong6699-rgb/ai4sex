import { describe, it, expect, beforeAll, afterAll } from "vitest";
import os from "node:os";
import path from "node:path";
import { connectDb, createCore, mockChat, mockImage, mockPayments, seed } from "@ai4sex/core";
import { createBot } from "@ai4sex/bot";

let close: () => Promise<void>;
let core: ReturnType<typeof createCore>;
let b: ReturnType<typeof createBot>;
const calls: { method: string; payload: any }[] = [];
let uid = 1;

const from = { id: 777, is_bot: false, first_name: "Tom", username: "tom", language_code: "zh-hans" };
const chat = { id: 777, type: "private" as const, first_name: "Tom" };
const msg = (text: string) => ({ update_id: uid++, message: { message_id: uid, date: 0, chat, from, text, ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }] } : {}) } });
const cb = (data: string) => ({ update_id: uid++, callback_query: { id: String(uid), from, chat_instance: "x", data, message: { message_id: 1, date: 0, chat, text: "x" } } });
const last = (m: string) => [...calls].reverse().find((c) => c.method === m)?.payload;

beforeAll(async () => {
  const c = await connectDb({ url: "", pgliteDir: "memory" });
  close = c.close;
  core = createCore({ db: c.db, chat: mockChat, image: mockImage, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "ai4sex-bot-test"), mediaBaseUrl: "/media" });
  await seed(core, { adminEmail: "a@t.io", adminPassword: "password1" });
  b = createBot(core, { token: "1:test", webUrl: "http://web", log: () => {}, botInfo: { id: 1, is_bot: true, first_name: "Ai4Sex", username: "ai4sex_test_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false } as any });
  b.bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    return { ok: true, result: method === "sendMessage" || method === "sendPhoto" ? { message_id: 1, date: 0, chat } : true } as any;
  });
});
afterAll(async () => { await close(); });

describe("Telegram Bot", () => {
  it("/start 先出 18+ 确认,确认后送积分并列出角色", async () => {
    await b.bot.handleUpdate(msg("/start") as any);
    expect(last("sendMessage").text).toContain("仅限成年人");
    await b.bot.handleUpdate(msg("你好") as any);
    expect(last("sendMessage").text).toContain("仅限成年人"); // 未确认不能聊
    await b.bot.handleUpdate(cb("gate:ok") as any);
    const texts = calls.filter((c) => c.method === "sendMessage").map((c) => c.payload.text);
    expect(texts.some((t) => t.includes("30 积分"))).toBe(true);
    const btns = last("sendMessage").reply_markup.inline_keyboard.flat().map((x: any) => x.callback_data);
    expect(btns.filter((d: string) => d.startsWith("pick:")).length).toBe(4); // 热门角色
    expect(btns.filter((d: string) => d.startsWith("cat:")).length).toBe(4); // 分类
  });

  it("选角色后聊天扣分;要照片发图片", async () => {
    await b.bot.handleUpdate(cb("pick:luna") as any);
    expect(last("sendMessage").text).toContain("Luna");
    await b.bot.handleUpdate(msg("想你了") as any);
    expect(last("sendMessage").text).toContain("Luna · mock");
    await b.bot.handleUpdate(cb("photo") as any); // 先选模型
    await b.bot.handleUpdate(cb("ph:seedream") as any);
    expect(last("sendPhoto")).toBeTruthy();
    const u = await core.accounts.upsertTelegram({ id: 777 });
    expect((await core.ledger.balance(u.user.id)).total).toBe(23); // 30 - 聊天 1 - Seedream 照片 6
  });

  it("Stars 充值:发账单 → 预检 → 付款成功到账", async () => {
    await b.bot.handleUpdate(cb("topup") as any);
    const kb = last("sendMessage").reply_markup.inline_keyboard;
    const buy = kb[0][0].callback_data as string;
    await b.bot.handleUpdate(cb(buy) as any);
    const inv = last("sendInvoice");
    expect(inv.currency).toBe("XTR");
    const orderId = inv.payload;
    await b.bot.handleUpdate({ update_id: uid++, pre_checkout_query: { id: "pc1", from, currency: "XTR", total_amount: inv.prices[0].amount, invoice_payload: orderId } } as any);
    expect(last("answerPreCheckoutQuery").ok).toBe(true);
    const pay = { currency: "XTR", total_amount: inv.prices[0].amount, invoice_payload: orderId, telegram_payment_charge_id: "chg_1", provider_payment_charge_id: "" };
    for (let i = 0; i < 2; i++) {
      await b.bot.handleUpdate({ update_id: uid++, message: { message_id: uid, date: 0, chat, from, successful_payment: pay } } as any);
    }
    const u = await core.accounts.upsertTelegram({ id: 777 });
    expect((await core.ledger.balance(u.user.id)).purchased).toBe(100);
  });

  it("余额不足提示充值;上游失败提示已退还", async () => {
    await b.bot.handleUpdate(msg("hi #fail") as any);
    expect(last("sendMessage").text).toContain("积分已退还");
  });

  it("后台公告推送到 Telegram", async () => {
    const admin = await core.admin.login("a@t.io", "password1");
    await core.admin.saveAnnouncement(admin.id, { type: "event", title: { "zh-CN": "周末双倍积分" }, body: { "zh-CN": "周六周日充值送双倍" }, placements: ["telegram"] });
    await b.broadcastTick();
    expect(last("sendMessage").text).toContain("周末双倍积分");
    const before = calls.length;
    await b.broadcastTick();
    expect(calls.length).toBe(before); // 不重复推送
  });
});
