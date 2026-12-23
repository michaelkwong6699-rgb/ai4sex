import { describe, it, expect, beforeAll, afterAll } from "vitest";
import os from "node:os";
import path from "node:path";
import { connectDb, createCore, mockChat, mockImage, mockPayments, seed, signNowPaymentsForTest } from "@ai4sex/core";
import { buildApp } from "../src/app.js";

let close: () => Promise<void>;
let app: Awaited<ReturnType<typeof buildApp>>;
let core: ReturnType<typeof createCore>;

beforeAll(async () => {
  const c = await connectDb({ url: "", pgliteDir: "memory" });
  close = c.close;
  const mediaDir = path.join(os.tmpdir(), "ai4sex-api-test");
  core = createCore({ db: c.db, chat: mockChat, image: mockImage, payments: mockPayments("http://web"), mediaDir, mediaBaseUrl: "/media", staticDir: path.resolve("static") });
  await seed(core, { adminEmail: "admin@t.io", adminPassword: "password1" });
  app = await buildApp(core, {
    sessionSecret: "test-secret-test-secret-test-secret", production: false, paymentMode: "mock", nowpaymentsIpnSecret: "ipnsecret",
    mediaDir, staticDir: path.resolve("static"), adminRequire2fa: false,
  });
});
afterAll(async () => { await app.close(); await close(); });

function cookiesOf(res: { cookies: { name: string; value: string }[] }) {
  return Object.fromEntries(res.cookies.map((c) => [c.name, c.value]));
}

describe("网站 API", () => {
  let jar: Record<string, string> = {};

  it("未确认 18+ 不能注册;确认后注册成功并送积分", async () => {
    let r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: "a@b.io", password: "password1" } });
    expect(r.json().error).toBe("AGE_GATE_REQUIRED");
    r = await app.inject({ method: "POST", url: "/api/gate", payload: { age: true, terms: true } });
    jar = { ...jar, ...cookiesOf(r) };
    r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: "a@b.io", password: "password1" }, cookies: jar });
    expect(r.statusCode).toBe(200);
    jar = { ...jar, ...cookiesOf(r) };
    expect(r.json().user.balance.total).toBe(30);
  });

  it("中国大陆 IP 直接拒绝", async () => {
    const r = await app.inject({ method: "GET", url: "/api/characters", headers: { "cf-ipcountry": "CN" } });
    expect(r.statusCode).toBe(451);
  });

  it("聊天、照片、失败退还", async () => {
    let r = await app.inject({ method: "POST", url: "/api/chat/luna/messages", payload: { text: "hello", requestId: "req-00000001" }, cookies: jar });
    expect(r.json().balance.total).toBe(29);
    r = await app.inject({ method: "POST", url: "/api/chat/luna/messages", payload: { text: "hello", requestId: "req-00000001" }, cookies: jar });
    expect(r.json().balance.total).toBe(29); // 同一请求号不重复扣
    r = await app.inject({ method: "POST", url: "/api/chat/luna/messages", payload: { text: "x #timeout", requestId: "req-00000002" }, cookies: jar });
    expect(r.statusCode).toBe(502);
    expect(r.json()).toMatchObject({ error: "UPSTREAM_TIMEOUT", refunded: true });
    r = await app.inject({ method: "POST", url: "/api/chat/luna/photo", payload: { requestId: "req-00000003" }, cookies: jar }); // 不选模型 = 第一个(Seedream 6)
    expect(r.json().balance.total).toBe(23);
    const img = await app.inject({ method: "GET", url: r.json().message.mediaUrl });
    expect(img.statusCode).toBe(200);
    expect(img.headers["cache-control"]).toBe("private, max-age=2592000, immutable"); // 浏览器不用每次重新下载
  });

  it("模拟充值到账;NOWPayments 回调验签", async () => {
    const w = await app.inject({ method: "GET", url: "/api/wallet", cookies: jar });
    const pkg = w.json().packages[0];
    let r = await app.inject({ method: "POST", url: "/api/orders", payload: { packageId: pkg.id }, cookies: jar });
    const orderId = r.json().orderId;
    expect(r.json().payUrl).toContain(`/pay/mock/${orderId}`);
    r = await app.inject({ method: "POST", url: `/api/pay/mock/${orderId}/complete`, payload: { outcome: "paid" }, cookies: jar });
    expect(r.json().balance.purchased).toBe(100);

    const bad = await app.inject({ method: "POST", url: "/api/webhooks/nowpayments", payload: { order_id: orderId, payment_status: "finished" }, headers: { "x-nowpayments-sig": "bad" } });
    expect(bad.statusCode).toBe(401);
  });

  it("后台:登录、首页数据、调账需写原因、公告", async () => {
    let r = await app.inject({ method: "POST", url: "/admin-api/login", payload: { email: "admin@t.io", password: "password1" } });
    const aj = cookiesOf(r);
    r = await app.inject({ method: "GET", url: "/admin-api/dashboard", cookies: aj });
    expect(r.json().today.registrations).toBe(1);
    expect(r.json().today.paidAmountUsdCents).toBe(500);
    const users = (await app.inject({ method: "GET", url: "/admin-api/users", cookies: aj })).json();
    const uid = users.rows[0].id;
    r = await app.inject({ method: "POST", url: `/admin-api/users/${uid}/credits`, payload: { delta: 50, bucket: "purchased", reason: "", requestId: "adj-0000001" }, cookies: aj });
    expect(r.statusCode).toBe(400);
    r = await app.inject({ method: "POST", url: `/admin-api/users/${uid}/credits`, payload: { delta: 50, bucket: "purchased", reason: "客服补偿", requestId: "adj-0000001" }, cookies: aj });
    expect(r.json().balance.purchased).toBe(150);
    // 扣得比余额多:说清楚还有多少,一分不动;数量是 0 也不行
    for (const [bucket, available] of [["purchased", 150], ["reward", r.json().balance.reward]] as const) {
      const over = await app.inject({ method: "POST", url: `/admin-api/users/${uid}/credits`, payload: { delta: -99999, bucket, reason: "测试扣减", requestId: `adj-over-${bucket}` }, cookies: aj });
      expect([over.statusCode, over.json()]).toEqual([400, { error: "LEDGER_NEGATIVE_BALANCE", available }]);
    }
    expect((await app.inject({ method: "POST", url: `/admin-api/users/${uid}/credits`, payload: { delta: 0, bucket: "purchased", reason: "测试扣减", requestId: "adj-zero-01" }, cookies: aj })).statusCode).toBe(400);
    r = await app.inject({ method: "POST", url: "/admin-api/announcements", payload: { type: "maintenance", title: { en: "Maintenance tonight" }, body: { en: "02:00-03:00 UTC" }, placements: ["web_banner", "telegram"] }, cookies: aj });
    expect(r.statusCode).toBe(200);
    const pub = await app.inject({ method: "GET", url: "/api/announcements?placement=web_banner&locale=en" });
    expect(pub.json().announcements.map((a: any) => a.title)).toContain("Maintenance tonight");
    const logs = (await app.inject({ method: "GET", url: "/admin-api/audit-logs", cookies: aj })).json().logs;
    expect(logs.some((l: any) => l.action === "user.adjust_credits")).toBe(true);
    const rec = (await app.inject({ method: "GET", url: "/admin-api/reconcile", cookies: aj })).json();
    expect(rec.walletMismatches).toEqual([]);
  });

  it("未登录不能访问后台", async () => {
    const r = await app.inject({ method: "GET", url: "/admin-api/dashboard" });
    expect(r.statusCode).toBe(401);
  });

  it("NOWPayments 正确签名可入账", async () => {
    const u = (await app.inject({ method: "GET", url: "/api/me", cookies: jar })).json().user;
    const pkg = (await core.billing.packages())[0]!;
    // 直接创建一个 nowpayments 订单用于测试回调
    const [o] = await core.db.insert((await import("@ai4sex/core")).schema.orders).values({
      userId: u.id, packageId: pkg.id, channel: "web", provider: "nowpayments", amountUsdCents: 500, credits: 100,
    }).returning();
    const payload = { payment_id: 999, payment_status: "finished", order_id: o!.id, pay_currency: "usdttrc20", actually_paid: 5.2, pay_amount: 5.2 };
    const sig = signNowPaymentsForTest(payload, "ipnsecret");
    for (let i = 0; i < 2; i++) {
      const r = await app.inject({ method: "POST", url: "/api/webhooks/nowpayments", payload, headers: { "x-nowpayments-sig": sig } });
      expect(r.statusCode).toBe(200);
    }
    expect((await core.ledger.balance(u.id)).purchased).toBe(250);
  });
});

describe("推广联盟 API", () => {
  it("推荐链接 → 注册锁定推荐人 → 好友充值后推广中心看到佣金", async () => {
    // 推荐人:注册 + 充值 $50(取得一级资格)
    let r = await app.inject({ method: "POST", url: "/api/gate", payload: { age: true, terms: true } });
    let jarA = cookiesOf(r);
    r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: "ref@b.io", password: "password1" }, cookies: jarA, headers: { "x-forwarded-for": "8.8.8.8" } });
    jarA = { ...jarA, ...cookiesOf(r) };
    const ua = r.json().user.id;
    const pk = (await core.billing.packages()).find((p) => p.name === "Gold")!; // $50
    const { order } = await core.billing.createOrder({ userId: ua, packageId: pk.id, channel: "web" });
    await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: "x", orderId: order.id, status: "paid" });
    const center = (await app.inject({ method: "GET", url: "/api/affiliate", cookies: jarA })).json();
    expect(center.level).toBe(1);

    // 好友:带推荐码访问 → 注册 → 充值 $10
    r = await app.inject({ method: "POST", url: "/api/gate", payload: { age: true, terms: true } });
    let jarB = cookiesOf(r);
    r = await app.inject({ method: "POST", url: "/api/ref", payload: { code: center.code }, cookies: jarB });
    expect(r.json().ok).toBe(true);
    jarB = { ...jarB, ...cookiesOf(r) };
    r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: "friend@b.io", password: "password1" }, cookies: jarB, headers: { "x-forwarded-for": "9.9.9.9" } });
    jarB = { ...jarB, ...cookiesOf(r) };
    const w = (await app.inject({ method: "GET", url: "/api/wallet", cookies: jarB })).json();
    r = await app.inject({ method: "POST", url: "/api/orders", payload: { packageId: w.packages.find((p: any) => p.name === "Plus").id }, cookies: jarB });
    await app.inject({ method: "POST", url: `/api/pay/mock/${r.json().orderId}/complete`, payload: { outcome: "paid" }, cookies: jarB });
    const c2 = (await app.inject({ method: "GET", url: "/api/affiliate", cookies: jarA })).json();
    expect(c2.counts.l1).toBe(1);
    expect(c2.balances.frozenCents).toBe(200); // $10 × 20%
    const bad = await app.inject({ method: "POST", url: "/api/affiliate/withdraw", payload: { network: "trc20", cents: 2000, requestId: "wd-0000001" }, cookies: jarA });
    expect(bad.json().error).toBe("ADDRESS_REQUIRED");
  });

  it("后台:联盟看板、设置上限不能超过 35%", async () => {
    let r = await app.inject({ method: "POST", url: "/admin-api/login", payload: { email: "admin@t.io", password: "password1" } });
    const aj = cookiesOf(r);
    const ov = (await app.inject({ method: "GET", url: "/admin-api/affiliates/overview", cookies: aj })).json();
    expect(ov.total.commissionCashCents).toBeGreaterThan(0);
    const s = (await app.inject({ method: "GET", url: "/admin-api/settings", cookies: aj })).json().settings.affiliate;
    r = await app.inject({ method: "PUT", url: "/admin-api/settings/affiliate", payload: { value: { ...s, capBp: 4000 } }, cookies: aj });
    expect(r.statusCode).toBe(400);
    r = await app.inject({ method: "PUT", url: "/admin-api/settings/affiliate", payload: { value: { ...s, scheme: "B" } }, cookies: aj });
    expect(r.statusCode).toBe(200);
    const list = (await app.inject({ method: "GET", url: "/admin-api/affiliates?onlyPromoters=true", cookies: aj })).json();
    expect(list.rows.length).toBe(1);
  });
});

describe("大众情人 API", () => {
  it("/api/characters 返回分类和角色;按访问地区隐藏;后台新建栏目、上传头像、保存角色", async () => {
    let r = await app.inject({ method: "GET", url: "/api/characters", headers: { "accept-language": "zh-CN", "cf-ipcountry": "US" } });
    const body = r.json();
    expect(body.categories.map((c: any) => c.slug)).toEqual(["female", "male", "trans", "listeners"]);
    expect(body.characters).toHaveLength(12);
    expect(body.characters[0]).toMatchObject({ featured: true, categories: expect.any(Array) });
    expect(body.characters[0].persona).toBeUndefined(); // 人设和知识库不外泄
    expect(body.characters[0].knowledge).toBeUndefined();

    const aj = cookiesOf(await app.inject({ method: "POST", url: "/admin-api/login", payload: { email: "admin@t.io", password: "password1" } }));
    const cats = (await app.inject({ method: "GET", url: "/admin-api/character-categories", cookies: aj })).json().categories;
    const trans = cats.find((c: any) => c.slug === "trans");
    expect(trans.count).toBe(2);
    r = await app.inject({ method: "PUT", url: `/admin-api/character-categories/${trans.id}`, cookies: aj, payload: { slug: "trans", name: trans.name, icon: trans.icon, sort: trans.sort, isActive: true, hiddenCountries: ["AE"] } });
    expect(r.statusCode).toBe(200);
    const ae = (await app.inject({ method: "GET", url: "/api/characters", headers: { "cf-ipcountry": "AE" } })).json();
    expect(ae.categories.some((c: any) => c.slug === "trans")).toBe(false);
    r = await app.inject({ method: "DELETE", url: `/admin-api/character-categories/${trans.id}`, cookies: aj });
    expect(r.json().error).toBe("BUILTIN_CATEGORY");

    r = await app.inject({ method: "POST", url: "/admin-api/character-categories", cookies: aj, payload: { slug: "anime", name: { en: "Anime" }, icon: "🌸" } });
    const anime = r.json().category;
    // 1x1 PNG
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    r = await app.inject({ method: "POST", url: "/admin-api/upload-image", cookies: aj, payload: { dataUrl: png } });
    const url = r.json().url;
    expect(url).toMatch(/^\/media\/.+\.png$/);
    r = await app.inject({ method: "POST", url: "/admin-api/upload-image", cookies: aj, payload: { dataUrl: "data:image/png;base64,PHNjcmlwdD4=" } });
    expect(r.json().error).toBe("UNSUPPORTED_IMAGE");
    r = await app.inject({ method: "POST", url: "/admin-api/characters", cookies: aj, payload: { slug: "hana", name: "Hana", persona: "You are Hana, an adult anime fan.", age: 21, categoryIds: [anime.id], avatarUrl: url, personality: "Cheerful otaku", knowledge: "Loves cosplay.\nLives in Osaka." } });
    expect(r.statusCode).toBe(200);
    const after = (await app.inject({ method: "GET", url: "/api/characters" })).json();
    expect(after.categories.find((c: any) => c.slug === "anime").count).toBe(1);
    expect(after.characters.find((c: any) => c.slug === "hana")).toMatchObject({ age: 21, avatarUrl: url });
    // 普通用户不能调后台接口
    r = await app.inject({ method: "POST", url: "/admin-api/upload-image", payload: { dataUrl: png } });
    expect(r.statusCode).toBe(401);
  });

  it("后台生成形象图:能看到上游和单价,可预览或直接用上;要管理员权限;正式环境没接上游时拒绝,不拿占位图顶替", async () => {
    const login = { method: "POST" as const, url: "/admin-api/login", payload: { email: "admin@t.io", password: "password1" } };
    const aj = cookiesOf(await app.inject(login));
    expect((await app.inject({ method: "GET", url: "/admin-api/portraits/status", cookies: aj })).json()).toEqual({ provider: "mock", model: "mock-image", live: false, usdPerImage: 0, ready: true });
    const list = (await app.inject({ method: "GET", url: "/admin-api/characters", cookies: aj })).json().characters;
    const mei = list.find((c: any) => c.slug === "mei");
    let r = await app.inject({ method: "POST", url: "/admin-api/portraits", cookies: aj, payload: { imagePrompt: "a woman with red hair", age: 25 } });
    expect(r.json().url).toMatch(/^\/media\//);
    r = await app.inject({ method: "POST", url: `/admin-api/characters/${mei.id}/portrait`, cookies: aj });
    expect(r.json().character.avatarUrl).toMatch(/^\/media\//);
    expect((await app.inject({ method: "POST", url: `/admin-api/characters/${mei.id}/portrait` })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/admin-api/portraits", payload: { imagePrompt: "a woman", age: 25 } })).statusCode).toBe(401);
    const prod = await buildApp(core, { sessionSecret: "test-secret-test-secret-test-secret", production: true, paymentMode: "mock", mediaDir: path.join(os.tmpdir(), "ai4sex-api-test"), staticDir: path.resolve("static"), adminRequire2fa: false });
    const pj = cookiesOf(await prod.inject(login));
    expect((await prod.inject({ method: "GET", url: "/admin-api/portraits/status", cookies: pj })).json().ready).toBe(false);
    r = await prod.inject({ method: "POST", url: `/admin-api/characters/${mei.id}/portrait`, cookies: pj });
    expect([r.statusCode, r.json().error]).toEqual([503, "PORTRAIT_NOT_CONFIGURED"]);
    await prod.close();
  });
});

describe("大众情人:语音 / 照片 / 视频 API", () => {
  it("发语音、选模型拍照、生成视频、语音回复开关;后台改多媒体设置有校验", async () => {
    process.env.MOCK_VIDEO_DELAY_MS = "0";
    let r = await app.inject({ method: "POST", url: "/api/gate", payload: { age: true, terms: true } });
    const jar = cookiesOf(r);
    r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: "media@b.io", password: "password1" }, cookies: jar });
    Object.assign(jar, cookiesOf(r));
    const chat = (await app.inject({ method: "GET", url: "/api/chat/luna", cookies: jar })).json();
    expect(chat.media.imageModels).toHaveLength(3);
    expect(chat.media.tier.maxSeconds).toBe(5);
    expect(chat.media.voiceReply).toBe(false);

    const audio = `data:audio/webm;codecs=opus;base64,${Buffer.from(`MOCKSTT:ja:こんにちは\n${" ".repeat(64)}`).toString("base64")}`;
    r = await app.inject({ method: "POST", url: "/api/chat/luna/voice", cookies: jar, payload: { audio, requestId: "voice-0001" } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ understood: true, userMessage: { kind: "voice", content: "こんにちは", lang: "ja" } });
    expect(r.json().message.audioUrl).toMatch(/^\/media\//);
    expect((await app.inject({ method: "GET", url: r.json().message.audioUrl })).statusCode).toBe(200);
    expect(r.json().balance.total).toBe(30 - 4);
    r = await app.inject({ method: "POST", url: "/api/chat/luna/voice", cookies: jar, payload: { audio: "data:text/html;base64,PGgxPg==", requestId: "voice-0002" } });
    expect(r.json().error).toBe("UNSUPPORTED_AUDIO");

    r = await app.inject({ method: "POST", url: "/api/chat/luna/photo", cookies: jar, payload: { requestId: "photo-0001", model: "grok", prompt: "at a café" } });
    expect(r.json().message).toMatchObject({ kind: "image", model: "Grok Imagine" });
    expect(r.json().balance.total).toBe(26 - 4);

    r = await app.inject({ method: "POST", url: "/api/chat/luna/video", cookies: jar, payload: { model: "seedance-2.5", seconds: 10, requestId: "video-0001" } });
    expect(r.json()).toMatchObject({ error: "DURATION_LOCKED", maxSeconds: 5 });
    r = await app.inject({ method: "POST", url: "/api/chat/luna/video", cookies: jar, payload: { model: "wan-2.7", seconds: 5, requestId: "video-0002" } });
    const vid = r.json().message;
    expect(vid).toMatchObject({ kind: "video", status: "pending", seconds: 5 });
    await core.chat.videoTick(); await core.chat.videoTick();
    r = await app.inject({ method: "GET", url: `/api/chat/messages/${vid.id}`, cookies: jar });
    expect(r.json().message).toMatchObject({ status: "done" });
    expect(r.json().message.mediaUrl).toMatch(/\.mp4$/);
    expect(r.json().balance.total).toBe(22 - 20);

    r = await app.inject({ method: "POST", url: "/api/me/voice-reply", cookies: jar, payload: { on: true } });
    expect(r.json().voiceReply).toBe(true);
    expect((await app.inject({ method: "GET", url: "/api/chat/luna", cookies: jar })).json().media.voiceReply).toBe(true);

    const aj = cookiesOf(await app.inject({ method: "POST", url: "/admin-api/login", payload: { email: "admin@t.io", password: "password1" } }));
    const cur = (await app.inject({ method: "GET", url: "/admin-api/settings", cookies: aj })).json().settings.companion_media;
    r = await app.inject({ method: "PUT", url: "/admin-api/settings/companion_media", cookies: aj, payload: { value: { ...cur, imageModels: [{ ...cur.imageModels[0], endpoint: "https://evil.example/x?y" }] } } });
    expect(r.statusCode).toBe(400);
    r = await app.inject({ method: "PUT", url: "/admin-api/settings/companion_media", cookies: aj, payload: { value: { ...cur, videoModels: cur.videoModels.map((m: any) => (m.key === "wan-2.7" ? { ...m, creditsPerSec: 5 } : m)) } } });
    expect(r.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/chat/luna", cookies: jar })).json().media.videoModels.find((m: any) => m.key === "wan-2.7").creditsPerSec).toBe(5);
    expect((await app.inject({ method: "GET", url: "/admin-api/companion-media/status", cookies: aj })).json()).toEqual({ live: false, stt: "mock" });
  });
});
