import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import os from "node:os";
import http from "node:http";
import path from "node:path";
import { eq } from "drizzle-orm";
import { GrammyError } from "grammy";
import { connectDb, createCore, mockChat, mockImage, mockPayments, schema, seed } from "@ai4sex/core";
import { createBot } from "@ai4sex/bot";
import { STRINGS } from "../../bot/src/strings.js";

/** Telegram Bot 全面测试:每个用例用不同的 Telegram 账号,互不影响 */
let close: () => Promise<void>;
let core: ReturnType<typeof createCore>;
let b: ReturnType<typeof createBot>;
let calls: { method: string; payload: any }[] = [];
const blocked = new Set<number>(); // 模拟"用户屏蔽了 Bot"
let uid = 1000;
let adminId = "";

const user = (id: number, lang = "en") => {
  const from = { id, is_bot: false, first_name: `U${id}`, username: `u${id}`, language_code: lang };
  const chat = { id, type: "private" as const, first_name: from.first_name };
  const msg = (text: string) => ({ update_id: uid++, message: { message_id: uid, date: 0, chat, from, text, ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }] } : {}) } });
  const cb = (data: string) => ({ update_id: uid++, callback_query: { id: String(uid), from, chat_instance: "x", data, message: { message_id: 1, date: 0, chat, text: "x" } } });
  const send = (u: any) => b.bot.handleUpdate(u as any);
  return {
    id, from, chat,
    text: (t: string) => send(msg(t)), tap: (d: string) => send(cb(d)),
    pay: (p: any) => send({ update_id: uid++, message: { message_id: uid, date: 0, chat, from, successful_payment: p } }),
    voice: (fileId: string, duration = 3) => send({ update_id: uid++, message: { message_id: uid, date: 0, chat, from, voice: { file_id: fileId, file_unique_id: fileId, duration, mime_type: "audio/ogg" } } }),
    precheck: (q: any) => send({ update_id: uid++, pre_checkout_query: { id: `pc${uid}`, from, ...q } }),
    last: (m = "sendMessage") => [...calls].reverse().find((c) => c.method === m && (c.payload.chat_id === id || c.payload.chat_id === String(id)))?.payload,
    async account() { return (await core.accounts.upsertTelegram({ id })).user; },
    async ready() { await this.text("/start"); await this.tap("gate:ok"); },
  };
};

// 模拟 Telegram 的文件下载地址(语音消息)
const files = new Map<string, Buffer>();
let fileServer: http.Server; let fileRoot = "";
beforeAll(async () => {
  process.env.MOCK_VIDEO_DELAY_MS = "0";
  fileServer = http.createServer((req, res) => { const f = files.get(String(req.url).split("/").pop()!); if (!f) { res.statusCode = 404; res.end(); return; } res.end(f); });
  await new Promise<void>((ok) => fileServer.listen(0, "127.0.0.1", () => ok()));
  fileRoot = `http://127.0.0.1:${(fileServer.address() as any).port}`;
  const c = await connectDb({ url: "", pgliteDir: "memory" });
  close = c.close;
  core = createCore({ db: c.db, chat: mockChat, image: mockImage, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "ai4sex-bot-full"), mediaBaseUrl: "/media", staticDir: path.resolve("static") });
  await seed(core, { adminEmail: "a@t.io", adminPassword: "password1" });
  adminId = (await core.admin.login("a@t.io", "password1")).id;
  const mockApi = async (_prev: any, method: string, payload: any) => {
    calls.push({ method, payload });
    if (method === "getFile") return { ok: true, result: { file_id: payload.file_id, file_unique_id: payload.file_id, file_path: `voice/${payload.file_id}` } } as any;
    if (blocked.has(Number(payload?.chat_id))) throw new GrammyError("Forbidden: bot was blocked by the user", { ok: false, error_code: 403, description: "Forbidden" }, method, payload);
    return { ok: true, result: method === "sendMessage" || method === "sendPhoto" ? { message_id: 1, date: 0, chat: { id: payload.chat_id, type: "private" } } : true } as any;
  };
  b = createBot(core, { token: "1:test", webUrl: "http://web", log: () => {}, apiRoot: fileRoot, apiTransformers: [mockApi as any], botInfo: { id: 1, is_bot: true, first_name: "Ai4Sex", username: "ai4sex_test_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false } as any });
});
afterAll(async () => { await close(); fileServer.close(); });
beforeEach(() => { calls = []; });

describe("文案与按钮", () => {
  it("8 种语言都有全部文案、占位符一致,而且都已翻译(不是英文)", () => {
    const en = STRINGS.en!;
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
    for (const [loc, d] of Object.entries(STRINGS)) {
      for (const k of Object.keys(en)) {
        expect(d[k], `${loc}.${k}`).toBeTruthy();
        expect(vars(d[k]!), `${loc}.${k} 占位符`).toBe(vars(en[k]!));
        if (loc !== "en") expect(d[k], `${loc}.${k} 未翻译`).not.toBe(en[k]);
      }
    }
  });

  it("所有按钮:没有空行,回调数据不超过 Telegram 的 64 字节", async () => {
    const u = user(2001);
    await u.ready();
    await u.tap("pick:luna"); await u.text("/balance"); await u.tap("topup"); await u.text("/language");
    const kbs = calls.map((c) => c.payload?.reply_markup?.inline_keyboard).filter(Boolean);
    expect(kbs.length).toBeGreaterThan(4);
    for (const kb of kbs) for (const row of kb) {
      expect(row.length).toBeGreaterThan(0);
      for (const btn of row) expect(Buffer.byteLength(btn.callback_data ?? "")).toBeLessThanOrEqual(64);
    }
  });
});

describe("18+ 确认与语言", () => {
  it("按 Telegram 语言显示;未确认时所有功能都先要求确认", async () => {
    const u = user(2101, "ja");
    await u.text("/start");
    expect(u.last().text).toContain("成人向け");
    for (const step of [() => u.text("/photo"), () => u.text("/balance"), () => u.text("/topup"), () => u.tap("chars"), () => u.tap("pick:luna"), () => u.text("こんにちは")]) {
      calls = [];
      await step();
      expect(u.last().text).toContain("成人向け");
    }
    expect((await u.account()).ageConfirmedAt).toBeNull();
    await u.tap("gate:ok");
    expect((await u.account()).ageConfirmedAt).not.toBeNull();
  });

  it("/language 切换 8 种语言,之后的回复用新语言", async () => {
    const u = user(2102);
    await u.ready();
    await u.text("/language");
    const btns = u.last().reply_markup.inline_keyboard.flat();
    expect(btns.map((x: any) => x.callback_data).sort()).toEqual(Object.keys(STRINGS).map((k) => `lang:${k}`).sort());
    await u.tap("lang:es");
    expect(u.last().text).toBe(STRINGS.es!.lang_ok);
    await u.text("/help");
    expect(u.last().text).toContain("compañías");
    await u.tap("lang:ko"); await u.text("/balance");
    expect(u.last().text).toContain("잔액");
  });

  it("已确认的用户再次 /start:欢迎语 + 角色列表,不重复送积分", async () => {
    const u = user(2103, "zh-hans");
    await u.ready();
    const before = (await core.ledger.balance((await u.account()).id)).total;
    calls = [];
    await u.text("/start");
    // 大众情人:4 个热门角色 + 分类按钮(女 / 男 / 跨性别 / 倾听陪伴)
    const btns = u.last().reply_markup.inline_keyboard.flat().map((x: any) => x.callback_data);
    expect(btns.filter((d: string) => d.startsWith("pick:"))).toEqual(["pick:luna", "pick:kai", "pick:sofia", "pick:priya"]);
    expect(btns.filter((d: string) => d.startsWith("cat:"))).toEqual(["cat:female", "cat:male", "cat:trans", "cat:listeners"]);
    await u.tap("gate:ok");
    expect((await core.ledger.balance((await u.account()).id)).total).toBe(before);
  });
});

describe("聊天、照片、余额", () => {
  it("没选角色时先让选;聊天 1 积分、照片先选模型(Seedream 6 积分);余额显示正确", async () => {
    const u = user(2201, "zh-hans");
    await u.ready();
    await u.text("你好");
    expect(calls.some((c) => c.payload.text === STRINGS["zh-CN"]!.pick_first)).toBe(true);
    await u.tap("pick:sofia");
    await u.text("你好");
    expect(u.last().text).toContain("Sofía · mock");
    await u.tap("photo");
    expect(u.last().reply_markup.inline_keyboard.flat().map((x: any) => x.callback_data)).toEqual(["ph:seedream", "ph:gpt-image", "ph:grok"]);
    await u.tap("ph:seedream");
    expect(u.last("sendPhoto").has_spoiler).toBe(true);
    await u.text("/balance");
    expect(u.last().text).toContain("23"); // 30 - 1 - 6
  });

  it("即将开放的照片、视频和语音:直接说明,不出模型菜单,也不扣积分", async () => {
    const u = user(2209, "zh-hans");
    await u.ready();
    await u.tap("pick:sofia");
    const original = core.chat.options.bind(core.chat);
    const spy = vi.spyOn(core.chat, "options").mockImplementation(async (id) => ({ ...(await original(id)), comingSoon: { photo: true, video: true, voice: true } }));
    try {
      for (const b of ["photo", "video", "voice", "ph:seedream", "vm:minimax-h3"]) {
        await u.tap(b);
        expect(u.last().text, b).toBe(STRINGS["zh-CN"]!.coming_soon);
        expect(u.last().reply_markup?.inline_keyboard?.flat().some((x: any) => /^(ph|vm):/.test(x.callback_data)) ?? false).toBe(false);
      }
    } finally { spy.mockRestore(); }
  });

  it("上游失败 / 超时 / 被拒都提示并退还积分", async () => {
    const u = user(2202, "en");
    await u.ready(); await u.tap("pick:luna");
    const acc = await u.account();
    const b0 = (await core.ledger.balance(acc.id)).total;
    await u.text("hello #fail"); expect(u.last().text).toBe(STRINGS.en!.err_upstream);
    await u.text("hello #timeout"); expect(u.last().text).toBe(STRINGS.en!.err_upstream);
    await u.text("hello #blocked"); expect(u.last().text).toBe(STRINGS.en!.err_blocked);
    expect((await core.ledger.balance(acc.id)).total).toBe(b0);
  });

  it("积分不够:聊天和照片都提示充值并带充值按钮", async () => {
    const u = user(2203, "en");
    await u.ready(); await u.tap("pick:luna");
    const p = await core.settings.get("prices");
    const m = await core.settings.get("companion_media");
    await core.settings.set("prices", { ...p, chat_message: 999 });
    await core.settings.set("companion_media", { ...m, imageModels: m.imageModels.map((x) => ({ ...x, credits: 999 })) });
    try {
      await u.text("hi");
      expect(u.last().text).toBe(STRINGS.en!.no_credits);
      expect(u.last().reply_markup.inline_keyboard[0][0].callback_data).toBe("topup");
      await u.tap("ph:grok");
      expect(u.last().text).toBe(STRINGS.en!.no_credits);
    } finally { await core.settings.set("prices", p); await core.settings.set("companion_media", m); }
  });

  it("下架的角色:提示重新选择", async () => {
    const u = user(2204, "en");
    await u.ready(); await u.tap("pick:mei");
    await core.db.update(schema.characters).set({ isActive: false }).where(eq(schema.characters.slug, "mei"));
    try {
      await u.text("hi");
      expect(calls.some((c) => c.payload.text === STRINGS.en!.pick_first)).toBe(true);
    } finally { await core.db.update(schema.characters).set({ isActive: true }).where(eq(schema.characters.slug, "mei")); }
  });

  it("私人伴侣:只出现在主人的列表里,别人选不了", async () => {
    const owner = user(2205, "en"); const other = user(2206, "en");
    await owner.ready(); await other.ready();
    const ownerAcc = await owner.account();
    const [luna] = await core.db.select().from(schema.characters).where(eq(schema.characters.slug, "luna"));
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = luna as any;
    await core.db.insert(schema.characters).values({ ...rest, slug: "my-nova-2205", name: "Nova", ownerId: ownerAcc.id });
    calls = [];
    await owner.tap("chars");
    expect(JSON.stringify(owner.last().reply_markup)).toContain("pick:my-nova-2205");
    await other.tap("chars");
    expect(JSON.stringify(other.last().reply_markup)).not.toContain("my-nova-2205");
    calls = [];
    await other.tap("pick:my-nova-2205");
    expect(calls.filter((c) => c.method === "sendMessage")).toHaveLength(0);
    await owner.tap("pick:my-nova-2205"); await owner.text("hi");
    expect(owner.last().text).toContain("Nova");
  });
});

describe("Telegram Stars 充值", () => {
  async function invoice(u: ReturnType<typeof user>) {
    await u.tap("topup");
    const buy = u.last().reply_markup.inline_keyboard[0][0].callback_data as string;
    await u.tap(buy);
    return u.last("sendInvoice");
  }

  it("付款前检查:金额不对、币种不对、订单不存在、已支付的订单都拒绝", async () => {
    const u = user(2301, "en");
    await u.ready();
    const inv = await invoice(u);
    await u.precheck({ currency: "XTR", total_amount: inv.prices[0].amount + 1, invoice_payload: inv.payload });
    expect(u.last("answerPreCheckoutQuery")?.ok ?? calls.at(-1)!.payload.ok).toBe(false);
    await u.precheck({ currency: "USD", total_amount: inv.prices[0].amount, invoice_payload: inv.payload });
    expect(calls.at(-1)!.payload.ok).toBe(false);
    await u.precheck({ currency: "XTR", total_amount: inv.prices[0].amount, invoice_payload: "00000000-0000-0000-0000-000000000000" });
    expect(calls.at(-1)!.payload.ok).toBe(false);
    await u.precheck({ currency: "XTR", total_amount: inv.prices[0].amount, invoice_payload: inv.payload });
    expect(calls.at(-1)!.payload.ok).toBe(true);
    const pay = { currency: "XTR", total_amount: inv.prices[0].amount, invoice_payload: inv.payload, telegram_payment_charge_id: "chg_2301", provider_payment_charge_id: "" };
    await u.pay(pay); await u.pay(pay); // 重复通知只到账一次
    expect((await core.ledger.balance((await u.account()).id)).purchased).toBe(100);
    await u.precheck({ currency: "XTR", total_amount: inv.prices[0].amount, invoice_payload: inv.payload });
    expect(calls.at(-1)!.payload.ok).toBe(false);
    // 订单记为 Telegram 渠道
    const o = await core.billing.orderById(inv.payload);
    expect(o).toMatchObject({ status: "paid", channel: "telegram", provider: "telegram_stars" });
  });

  it("后台关掉某个积分包的 Stars 价格后,Bot 里不再显示", async () => {
    const u = user(2302, "en");
    await u.ready();
    await u.tap("topup");
    const n0 = u.last().reply_markup.inline_keyboard.length;
    const [p] = await core.db.select().from(schema.creditPackages).where(eq(schema.creditPackages.name, "Starter"));
    await core.db.update(schema.creditPackages).set({ starsPrice: 0 }).where(eq(schema.creditPackages.id, p!.id));
    try {
      await u.tap("topup");
      expect(u.last().reply_markup.inline_keyboard.length).toBe(n0 - 1);
      calls = [];
      await u.tap(`buy:${p!.id}`); // 直接点旧按钮也不会开账单
      expect(calls.some((c) => c.method === "sendInvoice")).toBe(false);
    } finally { await core.db.update(schema.creditPackages).set({ starsPrice: p!.starsPrice }).where(eq(schema.creditPackages.id, p!.id)); }
  });
});

describe("绑定网站账号", () => {
  it("格式不对提示用法;码错了给出具体原因;正确的码合并到网站账号", async () => {
    const u = user(2401, "zh-hans");
    await u.ready(); await u.tap("pick:luna"); await u.text("你好");
    await u.text("/link 12"); expect(u.last().text).toBe(STRINGS["zh-CN"]!.link_usage);
    await u.text("/link 000000"); expect(u.last().text).toBe(STRINGS["zh-CN"]!.link_e_LINK_CODE_INVALID);
    const web = await core.accounts.register({ email: "tg2401@t.io", password: "password1", ageConfirmed: true, country: "US" });
    const code = await core.accounts.createLinkCode(web.id);
    await u.text(`/link ${code}`);
    expect(u.last().text).toBe(STRINGS["zh-CN"]!.link_ok);
    const acc = await u.account();
    expect(acc.id).toBe(web.id); // 现在 Telegram 就是网站账号
    await u.text("/balance");
    expect(u.last().text).toContain(String((await core.ledger.balance(web.id)).total));
  });

  it("Telegram 账号充过值就不能合并", async () => {
    const u = user(2402, "en");
    await u.ready();
    const acc = await u.account();
    await core.ledger.creditPurchased(acc.id, 50, "test-purchase-2402", { type: "test", id: "x" });
    const web = await core.accounts.register({ email: "tg2402@t.io", password: "password1", ageConfirmed: true, country: "US" });
    const code = await core.accounts.createLinkCode(web.id);
    await u.text(`/link ${code}`);
    expect(u.last().text).toBe(STRINGS.en!.link_e_LINK_HAS_PURCHASES);
  });
});

describe("后台控制", () => {
  it("维护模式:所有消息都回维护提示;关闭后恢复", async () => {
    const u = user(2501, "en");
    await u.ready();
    const tg = await core.settings.get("telegram");
    await core.settings.set("telegram", { ...tg, enabled: false });
    try {
      await u.text("/start"); expect(u.last().text).toBe(STRINGS.en!.maintenance);
      await u.text("hello"); expect(u.last().text).toBe(STRINGS.en!.maintenance);
    } finally { await core.settings.set("telegram", tg); }
    calls = [];
    await u.text("/start");
    expect(u.last().text).not.toBe(STRINGS.en!.maintenance);
  });

  it("封号:提示账号已停用,不能聊天", async () => {
    const u = user(2502, "en");
    await u.ready(); await u.tap("pick:luna");
    await core.admin.setUserStatus(adminId, (await u.account()).id, "banned");
    await u.text("hi");
    expect(u.last().text).toBe(STRINGS.en!.banned);
  });

  it("公告推送:按用户语言、转义 HTML、跳过屏蔽了 Bot 的用户、不重复推送", async () => {
    const zh = user(2601, "zh-hans"); const en = user(2602, "en"); const gone = user(2603, "en");
    for (const x of [zh, en, gone]) await x.ready();
    blocked.add(gone.id);
    await core.admin.saveAnnouncement(adminId, { type: "event", title: { "zh-CN": "周末活动 <b>", en: "Weekend <script>" }, body: { "zh-CN": "充值送双倍 & 更多", en: "Double credits & more" }, placements: ["telegram"] });
    calls = [];
    await b.broadcastTick();
    expect(zh.last().text).toContain("周末活动 &lt;b&gt;");
    expect(zh.last().text).toContain("&amp;");
    expect(en.last().text).toContain("Weekend &lt;script&gt;");
    expect(gone.last()).toBeTruthy(); // 尝试过,但失败不影响其他人
    const n = calls.length;
    await b.broadcastTick();
    expect(calls.length).toBe(n);
    blocked.delete(gone.id);
  });
});

describe("合规与推广(PRD P0)", () => {
  it("/start ref_推广码:新用户记到推广人名下;老用户再点不改变归属;乱码忽略", async () => {
    const ref = user(2901); await ref.ready();
    const refProfile = await core.affiliate.ensureProfile((await ref.account()).id);
    const n = user(2902); await n.text(`/start ref_${refProfile.code}`);
    expect((await core.affiliate.ensureProfile((await n.account()).id)).referrerId).toBe((await ref.account()).id);
    const other = user(2903); await other.ready();
    const otherProfile = await core.affiliate.ensureProfile((await other.account()).id);
    await n.text(`/start ref_${otherProfile.code}`); // 已经是老用户
    expect((await core.affiliate.ensureProfile((await n.account()).id)).referrerId).toBe((await ref.account()).id);
    const junk = user(2904); await junk.text("/start ref_<script>");
    expect((await core.affiliate.ensureProfile((await junk.account()).id)).referrerId).toBeNull();
  });

  it("Bot 发出的消息全部带 protect_content(禁止转发/保存)", async () => {
    const u = user(2911); await u.ready(); await u.tap("pick:luna"); await u.text("hi"); await u.text("/balance");
    const sends = calls.filter((c) => ["sendMessage", "sendPhoto", "sendInvoice"].includes(c.method));
    expect(sends.length).toBeGreaterThan(3);
    for (const c of sends) expect(c.payload.protect_content, c.method).toBe(true);
  });

  it("/support /paysupport /privacy 有回复;后台设置的客服联系方式会显示", async () => {
    const u = user(2921, "zh-hans"); await u.ready();
    await u.text("/paysupport"); expect(u.last().text).toContain("http://web/legal");
    await core.settings.set("telegram", { ...(await core.settings.get("telegram")), supportContact: "@ai4sex_help" });
    await u.text("/support"); expect(u.last().text).toContain("@ai4sex_help");
    await u.text("/paysupport"); expect(u.last().text).toContain("@ai4sex_help"); expect(u.last().text).toContain("订单号");
    await u.text("/privacy"); expect(u.last().text).toContain("http://web/legal");
  });

  it("防刷屏:超过每分钟上限只提醒一次,不扣积分", async () => {
    await core.settings.set("telegram", { ...(await core.settings.get("telegram")), maxMessagesPerMinute: 5 });
    const u = user(2931); await u.ready(); await u.tap("pick:luna");
    const before = (await core.ledger.balance((await u.account()).id)).total;
    for (let i = 0; i < 8; i++) await u.text(`m${i}`);
    const after = (await core.ledger.balance((await u.account()).id)).total;
    const warns = calls.filter((c) => c.method === "sendMessage" && c.payload.chat_id === u.id && /too fast/.test(c.payload.text));
    expect(warns.length).toBe(1);
    expect(before - after).toBe(4); // 上限 5 条:/start 占 1 条,之后 4 条聊天扣费,其余被拦下不扣费
    await core.settings.set("telegram", { ...(await core.settings.get("telegram")), maxMessagesPerMinute: 20 });
  });
});

describe("大众情人分类(Bot)", () => {
  it("点分类列出该分类全部角色(带年龄),有返回按钮;选中后可以直接聊天", async () => {
    const u = user(3001, "zh-hans"); await u.ready();
    await u.tap("cat:male");
    const m = u.last();
    expect(m.text).toContain("男生");
    const rows = m.reply_markup.inline_keyboard.flat();
    expect(rows.filter((x: any) => x.callback_data.startsWith("pick:")).map((x: any) => x.callback_data)).toEqual(["pick:kai", "pick:mateo", "pick:ren", "pick:arjun"]);
    expect(rows.find((x: any) => x.callback_data === "pick:kai").text).toContain("(28)");
    expect(rows.at(-1).callback_data).toBe("chars");
    await u.tap("pick:ren"); await u.text("Do you have a dog?");
    expect(u.last().text).toContain("Kuma"); // 按知识库回答
  });

  it("后台隐藏的分类,Bot 里也不显示", async () => {
    const [trans] = await core.db.select().from(schema.characterCategories).where(eq(schema.characterCategories.slug, "trans"));
    await core.db.update(schema.characterCategories).set({ isActive: false }).where(eq(schema.characterCategories.id, trans!.id));
    try {
      const u = user(3002); await u.ready();
      const btns = u.last().reply_markup.inline_keyboard.flat().map((x: any) => x.callback_data);
      expect(btns).not.toContain("cat:trans");
      await u.tap("cat:trans");
      expect(u.last().reply_markup.inline_keyboard.flat().filter((x: any) => x.callback_data.startsWith("pick:"))).toHaveLength(0);
    } finally { await core.db.update(schema.characterCategories).set({ isActive: true }).where(eq(schema.characterCategories.id, trans!.id)); }
  });
});

describe("语音和视频(Bot)", () => {
  const vbuf = (lang: string, text: string) => Buffer.from(`MOCKSTT:${lang}:${text}\n${" ".repeat(64)}`, "utf8");
  it("发语音(西班牙语):角色回文字 + 语音条;扣 识别 1 + 聊天 1 + 语音 2", async () => {
    const u = user(3101, "es"); await u.ready(); await u.tap("pick:sofia");
    const b0 = (await core.ledger.balance((await u.account()).id)).total;
    files.set("f3101", vbuf("es", "Hola, ¿qué tal tu día?"));
    calls = [];
    await u.voice("f3101");
    expect(calls.some((c) => c.method === "getFile")).toBe(true);
    expect(u.last().text).toContain("Sofía · mock");
    expect(u.last("sendVoice")).toBeTruthy();
    expect(u.last("sendVoice").protect_content).toBe(true);
    expect(b0 - (await core.ledger.balance((await u.account()).id)).total).toBe(4);
  });

  it("听不懂的语言:角色用英语文字 + 语音说明;不扣积分", async () => {
    const u = user(3102, "zh-hans"); await u.ready(); await u.tap("pick:luna");
    const b0 = (await core.ledger.balance((await u.account()).id)).total;
    files.set("f3102", vbuf("ru", "Привет"));
    calls = [];
    await u.voice("f3102");
    expect(u.last().text).toContain("couldn't understand");
    expect(u.last("sendVoice")).toBeTruthy();
    expect((await core.ledger.balance((await u.account()).id)).total).toBe(b0);
  });

  it("语音太长:直接提示,不下载不扣费", async () => {
    const u = user(3103, "en"); await u.ready(); await u.tap("pick:luna");
    calls = [];
    await u.voice("f-long", 120);
    expect(u.last().text).toBe(STRINGS.en!.voice_too_long.replace("{n}", "60"));
    expect(calls.some((c) => c.method === "getFile")).toBe(false);
  });

  it("/voice 打开语音回复后,文字聊天也回语音条;再点一次关闭", async () => {
    const u = user(3104, "en"); await u.ready(); await u.tap("pick:kai");
    await u.text("/voice");
    expect(u.last().text).toContain("Voice replies are ON");
    calls = [];
    await u.text("hey");
    expect(u.last("sendVoice")).toBeTruthy();
    await u.tap("voice");
    expect(u.last().text).toContain("OFF");
    calls = [];
    await u.text("hey again");
    expect(u.last("sendVoice")).toBeUndefined();
  });

  it("视频:选模型 → 时长按会员等级显示 🔒;免费会员选 10 秒提示升级;5 秒排队,完成后发到 Telegram", async () => {
    const u = user(3105, "zh-hans"); await u.ready(); await u.tap("pick:luna");
    await u.tap("video");
    expect(u.last().reply_markup.inline_keyboard.flat().map((x: any) => x.callback_data)).toEqual(["vm:minimax-h3", "vm:wan-2.7", "vm:wan-3.0", "vm:seedance-2.5"]);
    await u.tap("vm:wan-2.7");
    const btns = u.last().reply_markup.inline_keyboard.flat();
    expect(btns.map((x: any) => x.text)).toEqual(["5s · 20 💎", "🔒 10s", "🔒 15s"]); // Wan 2.7 最长 15 秒
    await u.tap("vd:wan-2.7:10");
    expect(u.last().text).toContain("标准");
    await u.tap("vd:wan-2.7:5");
    expect(u.last().text).toContain("5 秒");
    await core.chat.videoTick();
    const done = await core.chat.videoTick();
    const myId = (await u.account()).id;
    const mine = done.find((d) => d.userId === myId);
    expect(mine).toBeTruthy();
    calls = [];
    await b.notifyVideo(mine!);
    expect(u.last("sendVideo").caption).toContain("Luna");
  });
});

describe("角色互动记忆(Telegram)", () => {
  const age = async (userId: string, days: number) => {
    await core.db.update(schema.conversations).set({ lastInteractionAt: new Date(Date.now() - days * 86400_000) }).where(eq(schema.conversations.userId, userId));
  };
  it("快到期:角色发「快要忘记你了」提醒,带「和 TA 聊天」按钮,只发一次", async () => {
    const u = user(9101, "zh-hans");
    await u.ready(); await u.tap("pick:luna"); await u.text("你好");
    const acc = await u.account();
    await age(acc.id, 6.5);
    calls = [];
    const r = await core.chat.memoryTick();
    const mine = r.reminders.filter((x) => x.userId === acc.id);
    expect(mine).toHaveLength(1);
    expect(await b.notifyMemory(mine[0]!)).toBe(true);
    const p = u.last()!;
    expect(p.text).toContain("Luna");
    expect(p.text).toContain("忘记");
    expect(p.reply_markup.inline_keyboard[0][0].callback_data).toBe("pick:luna");
    expect((await core.chat.memoryTick()).reminders.filter((x) => x.userId === acc.id)).toHaveLength(0);
  });
  it("超过 7 天再发消息:先提示角色已经忘记了你,再正常回复", async () => {
    const u = user(9102, "en");
    await u.ready(); await u.tap("pick:luna"); await u.text("my name is Sam");
    const acc = await u.account();
    await age(acc.id, 8);
    calls = [];
    await u.text("remember me?");
    const texts = calls.filter((c) => c.method === "sendMessage").map((c) => c.payload.text as string);
    expect(texts[0]).toContain("forgotten everything");
    expect(texts.length).toBe(2);
    expect(await core.chat.history(acc.id, (await core.chars.bySlug("luna"))!.id)).toHaveLength(2);
  });
  it("屏蔽了 Bot 的用户:提醒发送失败不报错", async () => {
    const u = user(9103, "en");
    await u.ready(); await u.tap("pick:luna"); await u.text("hi");
    const acc = await u.account();
    await age(acc.id, 6.5);
    blocked.add(9103);
    const r = (await core.chat.memoryTick()).reminders.find((x) => x.userId === acc.id)!;
    expect(await b.notifyMemory(r)).toBe(false);
    blocked.delete(9103);
  });
});

describe("亲密度(Telegram)", () => {
  it("选角色时显示当前关系;升级时角色回复后发升级提示", async () => {
    const u = user(9201, "zh-hans");
    await u.ready(); await u.tap("pick:mei");
    expect(u.last()!.text).toContain("陌生人");
    await u.text("你好");
    const acc = await u.account();
    await core.db.update(schema.conversations).set({ intimacy: 19 }).where(eq(schema.conversations.userId, acc.id));
    calls = [];
    await u.text("再聊一句");
    const texts = calls.filter((c) => c.method === "sendMessage").map((c) => c.payload.text as string);
    expect(texts.at(-1)).toContain("关系升级了");
    expect(texts.at(-1)).toContain("朋友");
    calls = [];
    await u.tap("pick:mei");
    expect(u.last()!.text).toContain("💛 朋友 · 亲密度 20");
  });
});
