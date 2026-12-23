import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { connectDb, createCore, mockChat, mockImage, mockMailer, mockPayments, schema, seed } from "@ai4sex/core";
import { buildApp } from "../src/app.js";

// 登录注册:邮箱注册先进站、充值提现前验证邮箱、人机验证、Google 登录、推广链接 / 邀请码上下级
let close: () => Promise<void>;
let app: Awaited<ReturnType<typeof buildApp>>;
let prodApp: Awaited<ReturnType<typeof buildApp>>;
let core: ReturnType<typeof createCore>;
const mailer = mockMailer(false);

const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => Object.fromEntries(res.cookies.map((c) => [c.name, c.value]));
const lastCode = (email: string) => {
  const m = [...(mailer.outbox ?? [])].reverse().find((x) => x.to === email);
  return /\b(\d{6})\b/.exec(m?.text ?? "")?.[1] ?? "";
};
const profileOf = async (email: string) => {
  const [u] = await core.db.select().from(schema.users).where(eq(schema.users.email, email));
  const [p] = await core.db.select().from(schema.affiliateProfiles).where(eq(schema.affiliateProfiles.userId, u!.id));
  return { user: u!, profile: p! };
};

beforeAll(async () => {
  const c = await connectDb({ url: "", pgliteDir: "memory" });
  close = c.close;
  const mediaDir = path.join(os.tmpdir(), "ai4sex-auth-test");
  core = createCore({ db: c.db, chat: mockChat, image: mockImage, payments: mockPayments("http://web"), mediaDir, mediaBaseUrl: "/media", staticDir: path.resolve("static"), mailer });
  await seed(core, { adminEmail: "admin@t.io", adminPassword: "password1" });
  const base = { sessionSecret: "test-secret-test-secret-test-secret", paymentMode: "mock" as const, mediaDir, staticDir: path.resolve("static"), adminRequire2fa: false, webUrl: "http://web.test" };
  app = await buildApp(core, { ...base, production: false });
  prodApp = await buildApp(core, { ...base, production: true });
});
afterAll(async () => { await app.close(); await prodApp.close(); await close(); });

async function gate(extra: Record<string, string> = {}) {
  const r = await app.inject({ method: "POST", url: "/api/gate", payload: { age: true, terms: true } });
  return { ...extra, ...cookiesOf(r) };
}
let ipN = 10;
const nextIp = () => `10.0.${Math.floor(++ipN / 250)}.${ipN % 250}`; // 每次换一个 IP,避免撞上每分钟限流
let nickN = 0;
const signUp = (jar: Record<string, string>, body: Record<string, unknown>, ip = nextIp()) => // 注册必须带昵称,没指定就给一个不重复的
  app.inject({ method: "POST", url: "/api/auth/signup", payload: { nickname: `Guest ${++nickN}`, password: "Secret123", passwordConfirm: "Secret123", captchaToken: "dev-pass", ...body }, cookies: jar, headers: { "cf-connecting-ip": ip } });
/** 注册一个还没验证邮箱的账号,返回带登录状态的 cookie */
const member = async (email: string, body: Record<string, unknown> = {}) => {
  const jar = await gate();
  const r = await signUp(jar, { email, ...body });
  expect(r.statusCode).toBe(200);
  return { ...jar, ...cookiesOf(r) };
};
const post = (jar: Record<string, string>, url: string, payload: Record<string, unknown> = {}) =>
  app.inject({ method: "POST", url, payload, cookies: jar, headers: { "cf-connecting-ip": nextIp() } });
const sendCode = (jar: Record<string, string>, email?: string) => post(jar, "/api/me/email/start", email ? { email } : {});
const verifyCode = (jar: Record<string, string>, code: string) => post(jar, "/api/me/email/verify", { code });
const me = async (jar: Record<string, string>) => (await app.inject({ method: "GET", url: "/api/me", cookies: jar })).json().user;
const ageCodes = (email: string) => // 把发过的验证码时间往前拨 2 分钟,跳过 60 秒重发间隔
  core.db.update(schema.emailCodes).set({ createdAt: new Date(Date.now() - 120_000) }).where(eq(schema.emailCodes.email, email));

describe("邮箱注册", () => {
  let aliceCode = "";

  it("/api/config 告诉前端有哪些登录方式", async () => {
    const r = await app.inject({ method: "GET", url: "/api/config" });
    expect(r.json().auth).toMatchObject({ google: true, email: true, captcha: { provider: "mock", siteKey: null, onRegister: true, onLogin: true } });
  });

  it("人机验证、密码强度、两次密码不一致、未确认 18+ 都会被拦下,不建号", async () => {
    const jar = await gate();
    expect((await signUp(jar, { email: "a@t.io", captchaToken: undefined })).json().error).toBe("CAPTCHA_FAILED");
    expect((await signUp(jar, { email: "a@t.io", captchaToken: "wrong" })).json().error).toBe("CAPTCHA_FAILED");
    expect((await signUp(jar, { email: "a@t.io", password: "short1", passwordConfirm: "short1" })).json().error).toBe("PASSWORD_WEAK");
    expect((await signUp(jar, { email: "a@t.io", password: "onlyletters", passwordConfirm: "onlyletters" })).json().error).toBe("PASSWORD_WEAK");
    expect((await signUp(jar, { email: "a@t.io", passwordConfirm: "Secret124" })).json().error).toBe("PASSWORD_MISMATCH");
    expect((await signUp(jar, { email: "not-an-email" })).json().error).toBe("INVALID_EMAIL");
    expect((await signUp({}, { email: "a@t.io" })).json().error).toBe("AGE_GATE_REQUIRED");
    expect(await core.db.select().from(schema.users).where(eq(schema.users.email, "a@t.io"))).toHaveLength(0);
  });

  it("填完资料直接进站:自动登录、不发邮件、赠送积分先不给,邀请码 8 位大写字母 + 数字", async () => {
    const jar = await gate();
    const mails = mailer.outbox!.length;
    const r = await signUp(jar, { email: "Alice@T.io", nickname: "Alice", locale: "zh-CN" });
    expect(r.statusCode).toBe(200);
    expect(r.json().user).toMatchObject({ email: "alice@t.io", nickname: "Alice", locale: "zh-CN", needsEmailVerify: true, balance: { total: 0 } });
    expect(mailer.outbox!.length).toBe(mails);
    expect(await me(cookiesOf(r))).toMatchObject({ email: "alice@t.io", needsEmailVerify: true });
    const { user, profile } = await profileOf("alice@t.io");
    expect(user.emailVerifiedAt).toBeNull();
    expect(profile.code).toMatch(/^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{8}$/);
    expect(profile.referrerId).toBeNull();
    aliceCode = profile.code;
    // 没验证也能退出再登录
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "alice@t.io", password: "Secret123", captchaToken: "dev-pass" } })).statusCode).toBe(200);
    // 已注册的邮箱不能再注册
    expect((await signUp(jar, { email: "alice@t.io" })).json().error).toBe("EMAIL_TAKEN");
  });

  it("同一个邮箱同时注册两次:只建一个账号", async () => {
    const jar = await gate();
    const rs = await Promise.all([signUp(jar, { email: "same@t.io" }), signUp(jar, { email: "same@t.io" })]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(rs.find((r) => r.statusCode === 409)!.json().error).toBe("EMAIL_TAKEN");
  });

  it("打开推广链接 → 自动成为下级", async () => {
    let jar = await gate();
    let r = await app.inject({ method: "POST", url: "/api/ref", payload: { code: aliceCode.toLowerCase() }, cookies: jar });
    jar = { ...jar, ...cookiesOf(r) };
    r = await signUp(jar, { email: "bob@t.io" }, "2.2.2.2");
    expect(r.statusCode).toBe(200);
    expect(r.cookies.find((c) => c.name === "ref")?.value).toBe(""); // 用过就清掉
    const alice = await profileOf("alice@t.io");
    expect((await profileOf("bob@t.io")).profile.referrerId).toBe(alice.user.id);
  });

  it("手动填邀请码:不存在的码报错;填了以手动的为准", async () => {
    const jar = await gate();
    expect((await signUp(jar, { email: "carol@t.io", inviteCode: "ZZZZ9999" })).json().error).toBe("INVALID_INVITE_CODE");
    const bob = await profileOf("bob@t.io");
    // 同时有推广链接 cookie(alice)和手动填写(bob):以手动填写为准
    const r = await signUp({ ...jar, ref: aliceCode }, { email: "carol@t.io", inviteCode: ` ${bob.profile.code.toLowerCase()} ` }, "3.3.3.3");
    expect(r.statusCode).toBe(200);
    expect((await profileOf("carol@t.io")).profile.referrerId).toBe(bob.user.id);
  });

  it("推广链接里的码无效时直接忽略,不影响注册", async () => {
    const r = await signUp(await gate({ ref: "NOPE1234" }), { email: "dave@t.io" }, "4.4.4.4");
    expect(r.statusCode).toBe(200);
    expect((await profileOf("dave@t.io")).profile.referrerId).toBeNull();
  });

  it("登录要人机验证", async () => {
    let r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "alice@t.io", password: "Secret123" } });
    expect(r.json().error).toBe("CAPTCHA_FAILED");
    r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "alice@t.io", password: "Secret123", captchaToken: "dev-pass" } });
    expect(r.statusCode).toBe(200);
  });

});

describe("验证邮箱(充值、提现前)", () => {
  const BONUS = 30;
  const packageId = async (jar: Record<string, string>) => (await app.inject({ method: "GET", url: "/api/wallet", cookies: jar })).json().packages[0].id as string;
  const grants = async (email: string) => {
    const { user } = await profileOf(email);
    return (await core.db.select().from(schema.rewardGrants).where(eq(schema.rewardGrants.userId, user.id))).filter((g) => g.reason === "signup_bonus");
  };

  it("没验证时可以逛、可以看钱包,但不能充值、提现、改提现地址、绑定 Telegram,也不会留下订单", async () => {
    const jar = await member("unv@t.io");
    const pkg = await packageId(jar);
    const blocked: [string, Record<string, unknown>][] = [
      ["/api/orders", { packageId: pkg }],
      ["/api/affiliate/withdraw", { network: "bep20", cents: 5000, requestId: "unv-aff-wd-1" }],
      ["/api/coins/withdraw", { network: "bep20", usdCents: 5000, requestId: "unv-coin-wd-1" }],
      ["/api/affiliate/address", { network: "bep20", address: "0x" + "a".repeat(40) }],
      ["/api/me/link-code", {}],
    ];
    for (const [url, body] of blocked) {
      const r = await post(jar, url, body);
      expect([url, r.statusCode, r.json().error]).toEqual([url, 403, "EMAIL_NOT_VERIFIED"]);
    }
    const { user } = await profileOf("unv@t.io");
    expect(await core.db.select().from(schema.orders).where(eq(schema.orders.userId, user.id))).toHaveLength(0);
  });

  it("邮件发不出去:提示稍后再试,不占次数,马上可以重发", async () => {
    const jar = await member("mailfail@t.io");
    const send = vi.spyOn(mailer, "send").mockRejectedValueOnce(new Error("down"));
    const r = await sendCode(jar);
    expect([r.statusCode, r.json().error]).toEqual([502, "MAIL_FAILED"]);
    send.mockRestore();
    expect((await sendCode(jar)).statusCode).toBe(200);
  });

  it("要登录才能发验证码和验证", async () => {
    expect((await sendCode({})).statusCode).toBe(401);
    expect((await verifyCode({}, "123456")).statusCode).toBe(401);
  });

  it("发验证码 → 填错 → 填对:送积分、可以充值;再验证也不会重复送", async () => {
    const jar = await member("vera@t.io", { locale: "zh-CN" });
    let r = await sendCode(jar);
    expect(r.json()).toMatchObject({ email: "vera@t.io", expiresInSeconds: 600, resendInSeconds: 60 });
    const mail = mailer.outbox!.at(-1)!;
    expect(mail.to).toBe("vera@t.io");
    expect(mail.subject).toContain("验证码");
    r = await sendCode(jar); // 60 秒内不能重发
    expect([r.statusCode, r.json().error]).toEqual([429, "CODE_TOO_SOON"]);
    const code = lastCode("vera@t.io");
    expect(code).toMatch(/^\d{6}$/);
    r = await verifyCode(jar, code === "000000" ? "111111" : "000000");
    expect(r.json()).toMatchObject({ error: "CODE_INVALID", remaining: 4 });
    expect((await me(jar)).balance.total).toBe(0);
    r = await verifyCode(jar, code);
    expect(r.statusCode).toBe(200);
    expect(r.json().user).toMatchObject({ needsEmailVerify: false, balance: { total: BONUS } });
    expect((await profileOf("vera@t.io")).user.emailVerifiedAt).toBeTruthy();
    expect((await post(jar, "/api/orders", { packageId: await packageId(jar) })).statusCode).toBe(200);
    // 已经验证过:不再发邮件,也不能再领一次
    const mails = mailer.outbox!.length;
    expect((await sendCode(jar)).json().error).toBe("EMAIL_ALREADY_VERIFIED");
    expect((await verifyCode(jar, code)).json().error).toBe("EMAIL_ALREADY_VERIFIED");
    expect(mailer.outbox!.length).toBe(mails);
    expect(await grants("vera@t.io")).toHaveLength(1);
  });

  it("同一个验证码同时提交多次,只送一次积分", async () => {
    const jar = await member("twice@t.io");
    await sendCode(jar);
    const code = lastCode("twice@t.io");
    const rs = await Promise.all([1, 2, 3].map(() => verifyCode(jar, code)));
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(await grants("twice@t.io")).toHaveLength(1);
    expect((await me(jar)).balance.total).toBe(BONUS);
  });

  it("验证码输错 5 次锁定,要重新获取", async () => {
    const jar = await member("lock@t.io");
    await sendCode(jar);
    const code = lastCode("lock@t.io");
    const wrong = code === "123456" ? "654321" : "123456";
    for (let i = 0; i < 4; i++) expect((await verifyCode(jar, wrong)).json().error).toBe("CODE_INVALID");
    expect((await verifyCode(jar, wrong)).json().error).toBe("CODE_LOCKED");
    expect((await verifyCode(jar, code)).json().error).toBe("CODE_LOCKED");
  });

  it("验证码过期后不能用", async () => {
    const jar = await member("late@t.io");
    await sendCode(jar);
    await core.db.update(schema.emailCodes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.emailCodes.email, "late@t.io"));
    expect((await verifyCode(jar, lastCode("late@t.io"))).json().error).toBe("CODE_EXPIRED");
  });

  it("别人的验证码不能用,也不会消耗别人的次数", async () => {
    const a = await member("own-a@t.io");
    const b = await member("own-b@t.io");
    await sendCode(a);
    const code = lastCode("own-a@t.io");
    expect((await verifyCode(b, code)).json().error).toBe("CODE_INVALID");
    expect((await me(b)).needsEmailVerify).toBe(true);
    expect((await verifyCode(a, code)).statusCode).toBe(200);
  });

  it("注册时邮箱写错了:验证前可以换一个;换的邮箱已被注册就不行", async () => {
    const jar = await member("tpyo@t.io");
    expect((await sendCode(jar, "bad-address")).json().error).toBe("INVALID_EMAIL");
    expect((await sendCode(jar, "Alice@t.io")).json().error).toBe("EMAIL_TAKEN");
    const r = await sendCode(jar, " Typo@T.io ");
    expect(r.json()).toMatchObject({ email: "typo@t.io" });
    expect((await me(jar)).email).toBe("tpyo@t.io"); // 没填对验证码之前不改
    // 刷新页面后马上再点发送:告诉页面上一个验证码发到了哪个邮箱
    expect((await sendCode(jar)).json()).toMatchObject({ error: "CODE_TOO_SOON", email: "typo@t.io" });
    // 别的账号撞上同一个邮箱:只说要等,不说是谁的
    const other = (await sendCode(await member("other@t.io"), "typo@t.io")).json();
    expect(other.error).toBe("CODE_TOO_SOON");
    expect(other.email).toBeUndefined();
    expect((await verifyCode(jar, lastCode("typo@t.io"))).json().user).toMatchObject({ email: "typo@t.io", needsEmailVerify: false });
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "typo@t.io", password: "Secret123", captchaToken: "dev-pass" } })).statusCode).toBe(200);
  });

  it("两个账号抢同一个邮箱:只有一个能验证成功并领到积分", async () => {
    const a = await member("race-a@t.io");
    const b = await member("race-b@t.io");
    await sendCode(a, "shared@t.io");
    const codeA = lastCode("shared@t.io");
    await ageCodes("shared@t.io");
    await sendCode(b, "shared@t.io");
    const codeB = lastCode("shared@t.io");
    expect((await verifyCode(a, codeA)).statusCode).toBe(200);
    const r = await verifyCode(b, codeB);
    expect([r.statusCode, r.json().error]).toEqual([409, "EMAIL_TAKEN"]);
    expect(await me(b)).toMatchObject({ email: "race-b@t.io", needsEmailVerify: true, balance: { total: 0 } });
  });

  it("一个账号每小时最多发 5 次,换不同邮箱也算在一起(防止拿来骚扰别人)", async () => {
    const jar = await member("spam@t.io");
    for (let i = 0; i < 5; i++) { expect((await sendCode(jar, `victim${i}@t.io`)).statusCode).toBe(200); await ageCodes(`victim${i}@t.io`); }
    const r = await sendCode(jar, "victim9@t.io");
    expect([r.statusCode, r.json().error]).toEqual([429, "TOO_MANY_CODES"]);
  });

  it("用邮件重设密码也算验证了邮箱:送积分、可以充值", async () => {
    await member("reset-v@t.io");
    await post({}, "/api/auth/reset/start", { email: "reset-v@t.io", captchaToken: "dev-pass" });
    const r = await post({}, "/api/auth/reset/verify", { email: "reset-v@t.io", code: lastCode("reset-v@t.io"), password: "NewPass456", passwordConfirm: "NewPass456" });
    expect(r.json().user).toMatchObject({ needsEmailVerify: false, balance: { total: BONUS } });
    expect(await grants("reset-v@t.io")).toHaveLength(1);
  });

  it("以前没有验证标记、但已经领过注册积分的老账号:补验证不会再送一次", async () => {
    const jar = await member("old@t.io");
    const { user } = await profileOf("old@t.io");
    await core.ledger.grantReward(user.id, BONUS, `signup:${user.id}`, "signup_bonus", 30);
    await sendCode(jar);
    expect((await verifyCode(jar, lastCode("old@t.io"))).json().user.balance.total).toBe(BONUS);
    expect(await grants("old@t.io")).toHaveLength(1);
  });

  it("没有邮箱的 Telegram 用户不受影响,照样可以下单", async () => {
    const { user } = await core.accounts.upsertTelegram({ id: 990011, firstName: "Tg" });
    await core.accounts.confirmTelegramGate(user.id);
    const [pkg] = await core.billing.packages();
    expect((await core.billing.createOrder({ userId: user.id, packageId: pkg!.id, channel: "telegram", provider: "telegram_stars" })).order.status).toBe("pending");
  });

  it("测试用发件箱能读到验证码", async () => {
    const r = await app.inject({ method: "GET", url: "/api/dev/outbox?email=vera@t.io" });
    expect(r.json().last.code).toMatch(/^\d{6}$/);
  });
});

describe("公开昵称", () => {
  const live = async () => (await app.inject({ method: "GET", url: "/api/live" })).json().hosts[0];
  const patch = (jar: Record<string, string>, nickname: string) => app.inject({ method: "PATCH", url: "/api/me", payload: { nickname }, cookies: jar });

  it("邮箱注册必须填昵称,重复的不收,而且不会建号", async () => {
    const jar = await gate();
    expect((await signUp(jar, { email: "nn1@t.io", nickname: undefined })).json().error).toBe("NICKNAME_REQUIRED");
    expect((await signUp(jar, { email: "nn1@t.io", nickname: "  " })).json().error).toBe("NICKNAME_REQUIRED");
    expect((await signUp(jar, { email: "nn1@t.io", nickname: "nn1@t.io" })).json().error).toBe("NICKNAME_INVALID");
    const r = await signUp(jar, { email: "nn1@t.io", nickname: " ALICE " });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe("NICKNAME_TAKEN");
    expect(await core.db.select().from(schema.users).where(eq(schema.users.email, "nn1@t.io"))).toHaveLength(0);
  });

  it("两个人同时用同一个昵称注册:只有一个成功,另一个换个昵称就行", async () => {
    const jar = await gate();
    const rs = await Promise.all([signUp(jar, { email: "slow@t.io", nickname: "Racer" }), signUp(jar, { email: "fast@t.io", nickname: "racer" })]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const lost = rs[0]!.statusCode === 409 ? "slow@t.io" : "fast@t.io";
    expect(rs.find((r) => r.statusCode === 409)!.json().error).toBe("NICKNAME_TAKEN");
    expect((await signUp(jar, { email: lost, nickname: "Racer 2" })).json().user.nickname).toBe("Racer 2");
  });

  it("没有昵称的账号不能在直播间发言或送礼,也不扣积分;设好昵称就可以,别人看到的是昵称", async () => {
    let jar = await gate();
    const r0 = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: "private.name@t.io", password: "Secret123" }, cookies: jar, headers: { "cf-connecting-ip": nextIp() } });
    jar = { ...jar, ...cookiesOf(r0) };
    expect(r0.json().user.nickname).toBeNull();
    const h = await live();
    const room = (await app.inject({ method: "GET", url: `/api/live/${h.slug}` })).json();
    const say = (requestId: string) => app.inject({ method: "POST", url: `/api/live/${h.id}/messages`, payload: { text: "hello there", requestId }, cookies: jar });
    let r = await say("nick-msg-1");
    expect(r.statusCode).toBe(403);
    expect(r.json().error).toBe("NICKNAME_REQUIRED");
    r = await app.inject({ method: "POST", url: `/api/live/${h.id}/gifts`, payload: { giftId: room.gifts[0].id, requestId: "nick-gift-1" }, cookies: jar });
    expect(r.json().error).toBe("NICKNAME_REQUIRED");
    expect((await app.inject({ method: "GET", url: "/api/me", cookies: jar })).json().user.balance).toEqual(r0.json().user.balance);
    expect((await patch(jar, "alice")).json().error).toBe("NICKNAME_TAKEN");
    expect((await patch(jar, "Stargazer")).json().user.nickname).toBe("Stargazer");
    r = await say("nick-msg-2");
    expect(r.statusCode).toBe(200);
    expect(r.json().event.name).toBe("Stargazer");
    const ev = (await app.inject({ method: "GET", url: `/api/live/${h.id}/events` })).body;
    expect(ev).toContain("Stargazer");
    expect(ev).not.toContain("private.name");
  });

  it("昵称设好后不能清空", async () => {
    const l = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "private.name@t.io", password: "Secret123", captchaToken: "dev-pass" }, headers: { "cf-connecting-ip": nextIp() } });
    expect((await patch(cookiesOf(l), "")).json().error).toBe("NICKNAME_INVALID");
    expect((await app.inject({ method: "GET", url: "/api/me", cookies: cookiesOf(l) })).json().user.nickname).toBe("Stargazer");
  });
});

describe("Google 登录", () => {
  async function googleLogin(jar: Record<string, string>, email: string, next = "/") {
    let r = await app.inject({ method: "GET", url: `/api/auth/google?next=${encodeURIComponent(next)}`, cookies: jar });
    expect(r.statusCode).toBe(302);
    const loc = r.headers.location as string;
    expect(loc).toMatch(/^http:\/\/web\.test\/api\/auth\/google\/mock\?state=/);
    const state = new URL(loc).searchParams.get("state")!;
    const page = await app.inject({ method: "GET", url: `/api/auth/google/mock?state=${state}` });
    expect(page.body).toContain("mock-google-email");
    jar = { ...jar, ...cookiesOf(r) };
    r = await app.inject({ method: "GET", url: `/api/auth/google/callback?state=${state}&mock_email=${encodeURIComponent(email)}&mock_name=G`, cookies: jar });
    return r;
  }

  it("新用户用 Google 注册:不需要密码和验证码,推广链接照样生效", async () => {
    const alice = await profileOf("alice@t.io");
    const jar = await gate({ ref: alice.profile.code });
    const r = await googleLogin(jar, "gina@gmail.com", "/chat/luna");
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).toBe("http://web.test/chat/luna");
    expect(cookiesOf(r).sid).toBeTruthy();
    const g = await profileOf("gina@gmail.com");
    expect(g.user.googleSub).toMatch(/^mock-/);
    expect(g.user.passwordHash).toBeNull();
    expect(g.user.nickname).toBeNull(); // Google 的真名不当公开昵称,进直播间时再自己取
    expect(g.profile.referrerId).toBe(alice.user.id);
    expect(g.profile.code).toMatch(/^[A-Z0-9]{8}$/);
    // 用 Google 注册的账号用密码登录:提示用 Google 登录
    const l = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "gina@gmail.com", password: "whatever1", captchaToken: "dev-pass" } });
    expect(l.json().error).toBe("USE_GOOGLE_LOGIN");
  });

  it("已用邮箱注册的人用同一邮箱的 Google 登录 → 自动绑定,不重复建号", async () => {
    const jar = cookiesOf(await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "alice@t.io", password: "Secret123", captchaToken: "dev-pass" } }));
    await sendCode(jar);
    expect((await verifyCode(jar, lastCode("alice@t.io"))).statusCode).toBe(200);
    const r = await googleLogin(await gate(), "alice@t.io");
    expect(r.headers.location).toBe("http://web.test/");
    const a = await profileOf("alice@t.io");
    expect(a.user.googleSub).toBeTruthy();
    const all = await core.db.select().from(schema.users).where(eq(schema.users.email, "alice@t.io"));
    expect(all.length).toBe(1);
  });

  it("用别人邮箱抢先注册、但没验证过的账号:真正的主人用 Google 登录后,抢注的人就进不来了", async () => {
    const squatter = await member("owner@gmail.com", { password: "Squat1234", passwordConfirm: "Squat1234" });
    const r = await googleLogin(await gate(), "owner@gmail.com");
    expect(r.headers.location).toBe("http://web.test/");
    const owner = { sid: cookiesOf(r).sid! };
    expect(await me(owner)).toMatchObject({ email: "owner@gmail.com", needsEmailVerify: false, balance: { total: 30 } });
    expect(await me(squatter)).toBeNull();
    const l = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "owner@gmail.com", password: "Squat1234", captchaToken: "dev-pass" } });
    expect(l.json().error).toBe("USE_GOOGLE_LOGIN");
  });

  it("已经验证过的邮箱账号绑定 Google:原来的密码和登录都保留,不重复送积分", async () => {
    const jar = await member("linked@gmail.com");
    await sendCode(jar);
    await verifyCode(jar, lastCode("linked@gmail.com"));
    await googleLogin(await gate(), "linked@gmail.com");
    expect(await me(jar)).toMatchObject({ email: "linked@gmail.com", balance: { total: 30 } });
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "linked@gmail.com", password: "Secret123", captchaToken: "dev-pass" } })).statusCode).toBe(200);
  });

  it("新用户没做 18+ 确认 → 回登录页并提示", async () => {
    const r = await googleLogin({}, "young@gmail.com");
    expect(r.headers.location).toContain("/login?error=AGE_GATE_REQUIRED");
  });

  it("state 不对 → 拒绝(防 CSRF)", async () => {
    const r = await app.inject({ method: "GET", url: "/api/auth/google/callback?state=forged&mock_email=x@gmail.com" });
    expect(r.headers.location).toContain("error=GOOGLE_STATE_INVALID");
  });
});

/** 正式环境的 Google 登录(配置了客户端 ID / 密钥)。不连真 Google:只替换 fetch */
describe("Google 登录:正式环境", () => {
  let live: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    live = await buildApp(core, { sessionSecret: "test-secret-test-secret-test-secret", paymentMode: "mock", mediaDir: path.join(os.tmpdir(), "ai4sex-auth-test"), staticDir: path.resolve("static"), adminRequire2fa: false,
      webUrl: "https://web.test/", production: true, demo: true, google: { clientId: "cid", clientSecret: "csecret" } });
  });
  afterAll(async () => { await live.close(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  const google = (profile: Record<string, unknown>, token: Record<string, unknown> = { access_token: "at" }) => {
    const sent: { url: string; body?: URLSearchParams }[] = [];
    vi.stubGlobal("fetch", async (url: any, init: any) => {
      sent.push({ url: String(url), body: init?.body });
      return new Response(JSON.stringify(String(url).includes("/token") ? token : profile));
    });
    return sent;
  };
  async function login(o: { aged?: boolean; query?: string } = {}) {
    const headers = { "cf-connecting-ip": nextIp() };
    const jar = o.aged === false ? {} : await gate();
    const go = await live.inject({ method: "GET", url: "/api/auth/google?next=/me", cookies: jar, headers });
    const to = new URL(go.headers.location as string);
    const back = await live.inject({ method: "GET", url: `/api/auth/google/callback?state=${to.searchParams.get("state")}&${o.query ?? "code=c1"}`, cookies: { ...jar, ...cookiesOf(go) }, headers });
    return { to, back };
  }

  it("配置好以后网站显示 Google 按钮", async () => {
    expect((await live.inject({ method: "GET", url: "/api/config" })).json().auth.google).toBe(true);
  });

  it("新用户:去 Google 选账号 → 回来直接建号登录,不发验证码邮件", async () => {
    const mails = mailer.outbox!.length;
    const sent = google({ sub: "g-1", email: "Nina@Gmail.com", email_verified: true, name: "Nina Real", locale: "es" });
    const { to, back } = await login();
    expect(to.origin + to.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(to.searchParams)).toMatchObject({ client_id: "cid", redirect_uri: "https://web.test/api/auth/google/callback", response_type: "code", scope: "openid email profile" });
    expect(Object.fromEntries(sent[0]!.body!)).toMatchObject({ code: "c1", client_id: "cid", client_secret: "csecret", redirect_uri: "https://web.test/api/auth/google/callback", grant_type: "authorization_code" });
    expect(back.headers.location).toBe("https://web.test/me");
    const sid = back.cookies.find((c) => c.name === "sid")!;
    expect(sid).toMatchObject({ httpOnly: true, secure: true });
    expect((await live.inject({ method: "GET", url: "/api/me", cookies: { sid: sid.value } })).json().user.email).toBe("nina@gmail.com");
    expect(mailer.outbox!.length).toBe(mails);
    const { user } = await profileOf("nina@gmail.com");
    expect(user.emailVerifiedAt).toBeTruthy();
    expect((await live.inject({ method: "GET", url: "/api/me", cookies: { sid: sid.value } })).json().user).toMatchObject({ needsEmailVerify: false, balance: { total: 30 } });
    expect(user.nickname).toBeNull();
  });

  it("再次登录是同一个账号,哪怕在 Google 那边改了邮箱", async () => {
    const before = await profileOf("nina@gmail.com");
    google({ sub: "g-1", email: "nina.new@gmail.com", email_verified: true });
    const { back } = await login();
    const me = await live.inject({ method: "GET", url: "/api/me", cookies: cookiesOf(back) });
    expect(me.json().user.id).toBe(before.user.id);
  });

  it("取消、Google 报错、邮箱没被 Google 确认、没做 18+ 确认:都回登录页提示,不建号", async () => {
    google({ sub: "g-2", email: "no@gmail.com", email_verified: false });
    expect((await login()).back.headers.location).toContain("error=GOOGLE_EMAIL_UNVERIFIED");
    google({ sub: "g-2", email: "no@gmail.com", email_verified: true });
    expect((await login({ aged: false })).back.headers.location).toContain("error=AGE_GATE_REQUIRED");
    expect((await login({ query: "error=access_denied" })).back.headers.location).toContain("error=GOOGLE_CANCELLED");
    google({}, { error: "redirect_uri_mismatch" });
    expect((await login()).back.headers.location).toContain("error=GOOGLE_FAILED");
    expect(await core.db.select().from(schema.users).where(eq(schema.users.email, "no@gmail.com"))).toHaveLength(0);
  });
});

describe("后台设置与生产环境", () => {
  let jar: Record<string, string> = {};
  beforeAll(async () => {
    const r = await app.inject({ method: "POST", url: "/admin-api/login", payload: { email: "admin@t.io", password: "password1" } });
    jar = cookiesOf(r);
  });

  it("后台能看到接入状态,能改开关;不能把两种方式都关掉", async () => {
    let r = await app.inject({ method: "GET", url: "/admin-api/auth/status", cookies: jar });
    expect(r.json()).toMatchObject({ google: { configured: false, mock: true, redirectUri: "http://web.test/api/auth/google/callback" }, captcha: { provider: "mock", live: false }, mailer: { provider: "mock" } });
    const s = r.json().settings;
    r = await app.inject({ method: "PUT", url: "/admin-api/settings/auth", payload: { value: { ...s, googleEnabled: false, emailEnabled: false } }, cookies: jar });
    expect(r.json().error).toBe("AUTH_ALL_DISABLED");
    r = await app.inject({ method: "PUT", url: "/admin-api/settings/auth", payload: { value: { ...s, captchaOnLogin: false, googleEnabled: false } }, cookies: jar });
    expect(r.statusCode).toBe(200);
    // 关掉登录人机验证后,不带 token 也能登录;Google 关掉后跳回登录页
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "alice@t.io", password: "Secret123" } })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/auth/google" })).headers.location).toContain("error=GOOGLE_DISABLED");
    expect((await app.inject({ method: "GET", url: "/api/config" })).json().auth.google).toBe(false);
    await app.inject({ method: "PUT", url: "/admin-api/settings/auth", payload: { value: s }, cookies: jar });
  });

  it("生产环境:没有免验证码注册口、没有测试发件箱、没有模拟 Google,模拟人机口令无效", async () => {
    expect((await prodApp.inject({ method: "POST", url: "/api/auth/register", payload: { email: "p@t.io", password: "Secret123" } })).statusCode).toBe(404);
    expect((await prodApp.inject({ method: "GET", url: "/api/dev/outbox" })).statusCode).toBe(404);
    expect((await prodApp.inject({ method: "GET", url: "/api/auth/google/mock?state=x" })).statusCode).toBe(404);
    expect((await prodApp.inject({ method: "GET", url: "/api/auth/google" })).headers.location).toContain("error=GOOGLE_NOT_CONFIGURED");
    expect((await prodApp.inject({ method: "GET", url: "/api/config" })).json().auth).toMatchObject({ google: false, captcha: { provider: "missing" } });
    const r = await prodApp.inject({ method: "POST", url: "/api/auth/signup", payload: { email: "p@t.io", password: "Secret123", passwordConfirm: "Secret123", captchaToken: "dev-pass" } });
    expect(r.json().error).toBe("CAPTCHA_FAILED");
  });
});

describe("忘记密码 / 重设密码", () => {
  const rs = (body: Record<string, unknown>, ip = nextIp()) =>
    app.inject({ method: "POST", url: "/api/auth/reset/start", payload: { captchaToken: "dev-pass", ...body }, headers: { "cf-connecting-ip": ip } });
  const rv = (body: Record<string, unknown>, ip = nextIp()) =>
    app.inject({ method: "POST", url: "/api/auth/reset/verify", payload: body, headers: { "cf-connecting-ip": ip } });
  const login = (email: string, password: string) =>
    app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password, captchaToken: "dev-pass" }, headers: { "cf-connecting-ip": nextIp() } });

  it("要人机验证;没注册的邮箱回复一模一样,但不发邮件(防试探)", async () => {
    expect((await rs({ email: "alice@t.io", captchaToken: undefined })).json().error).toBe("CAPTCHA_FAILED");
    const before = mailer.outbox!.length;
    const r = await rs({ email: "nobody@t.io" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ email: "nobody@t.io", expiresInSeconds: 600, resendInSeconds: 60 });
    expect(mailer.outbox!.length).toBe(before);
  });

  it("发重设码 → 新密码两次 → 改好;旧密码失效、其他设备上的登录全部退出、本设备自动登录", async () => {
    const old = await login("alice@t.io", "Secret123");
    expect(old.statusCode).toBe(200);
    const oldSid = cookiesOf(old).sid!;
    expect((await app.inject({ method: "GET", url: "/api/me", cookies: { sid: oldSid } })).json().user.email).toBe("alice@t.io");
    let r = await rs({ email: "Alice@T.io", locale: "zh-CN" });
    expect(r.json()).toEqual({ email: "alice@t.io", expiresInSeconds: 600, resendInSeconds: 60 });
    const mail = mailer.outbox!.at(-1)!;
    expect(mail.to).toBe("alice@t.io");
    expect(mail.subject).toContain("重设密码");
    // 60 秒内重发:回复一样,不发新邮件
    const n = mailer.outbox!.length;
    expect((await rs({ email: "alice@t.io" })).statusCode).toBe(200);
    expect(mailer.outbox!.length).toBe(n);
    const code = lastCode("alice@t.io");
    expect((await rv({ email: "alice@t.io", code, password: "short", passwordConfirm: "short" })).json().error).toBe("PASSWORD_WEAK");
    expect((await rv({ email: "alice@t.io", code, password: "NewPass456", passwordConfirm: "NewPass457" })).json().error).toBe("PASSWORD_MISMATCH");
    const wrong = code === "000000" ? "111111" : "000000";
    expect((await rv({ email: "alice@t.io", code: wrong, password: "NewPass456", passwordConfirm: "NewPass456" })).json()).toMatchObject({ error: "CODE_INVALID", remaining: 4 });
    r = await rv({ email: "alice@t.io", code, password: "NewPass456", passwordConfirm: "NewPass456" });
    expect(r.statusCode).toBe(200);
    expect(r.json().user.email).toBe("alice@t.io");
    const newSid = cookiesOf(r).sid!;
    expect((await app.inject({ method: "GET", url: "/api/me", cookies: { sid: newSid } })).json().user.email).toBe("alice@t.io");
    expect((await app.inject({ method: "GET", url: "/api/me", cookies: { sid: oldSid } })).json().user).toBeNull(); // 旧登录已失效
    expect((await login("alice@t.io", "Secret123")).json().error).toBe("INVALID_LOGIN");
    expect((await login("alice@t.io", "NewPass456")).statusCode).toBe(200);
    // 同一个码不能再用
    expect((await rv({ email: "alice@t.io", code, password: "Another789", passwordConfirm: "Another789" })).json().error).toBe("CODE_INVALID");
  });

  it("用 Google 注册的账号也能用邮箱设一个密码", async () => {
    await rs({ email: "gina@gmail.com" });
    const r = await rv({ email: "gina@gmail.com", code: lastCode("gina@gmail.com"), password: "GinaPass1", passwordConfirm: "GinaPass1" });
    expect(r.statusCode).toBe(200);
    expect((await login("gina@gmail.com", "GinaPass1")).statusCode).toBe(200);
  });

  it("后台可以关掉重设时的人机验证;/api/config 告诉前台", async () => {
    let r = await app.inject({ method: "GET", url: "/api/config" });
    expect(r.json().auth.captcha.onReset).toBe(true);
    const adm = cookiesOf(await app.inject({ method: "POST", url: "/admin-api/login", payload: { email: "admin@t.io", password: "password1" } }));
    const s = (await app.inject({ method: "GET", url: "/admin-api/auth/status", cookies: adm })).json().settings;
    expect(s.captchaOnReset).toBe(true);
    await app.inject({ method: "PUT", url: "/admin-api/settings/auth", payload: { value: { ...s, captchaOnReset: false } }, cookies: adm });
    expect((await rs({ email: "dave@t.io", captchaToken: undefined })).statusCode).toBe(200);
    await app.inject({ method: "PUT", url: "/admin-api/settings/auth", payload: { value: s }, cookies: adm });
  });
});

describe("限流", () => {
  it("每次换一个假登录 cookie 也绕不过登录次数限制", async () => {
    const ip = nextIp();
    const codes: number[] = [];
    for (let i = 0; i < 14; i++) {
      const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "nobody@t.io", password: "Wrong1234", captchaToken: "dev-pass" }, cookies: { sid: `fake-session-number-${i}-aaaaaaaa` }, headers: { "cf-connecting-ip": ip } });
      codes.push(r.statusCode);
    }
    expect(codes.slice(10)).toEqual([429, 429, 429, 429]);
  });
});

/** 演示站没接真邮件:重设密码的验证码绝不能交给网页,否则知道邮箱就能改掉别人的密码 */
describe("忘记密码:线上没接真邮件", () => {
  let demo: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    demo = await buildApp(core, { sessionSecret: "test-secret-test-secret-test-secret", paymentMode: "mock", mediaDir: path.join(os.tmpdir(), "ai4sex-auth-test"), staticDir: path.resolve("static"), adminRequire2fa: false,
      webUrl: "https://web.test/", production: true, demo: true });
  });
  afterAll(async () => { await demo.close(); });
  const start = (email: string) =>
    demo.inject({ method: "POST", url: "/api/auth/reset/start", payload: { email, captchaToken: "dev-pass" }, headers: { "cf-connecting-ip": nextIp() } });

  it("不生成也不返回验证码,只提示邮件发不出去", async () => {
    await member("victim@t.io");
    const mails = mailer.outbox!.length;
    const r = await start("victim@t.io");
    expect(r.statusCode).toBe(502);
    expect(r.json().error).toBe("MAIL_FAILED");
    expect(r.body).not.toMatch(/\d{6}/);
    expect(mailer.outbox!.length).toBe(mails);
  });

  it("没注册的邮箱得到一样的回复,看不出谁注册过", async () => {
    const [a, b] = [await start("victim@t.io"), await start("nobody@t.io")];
    expect([b.statusCode, b.body]).toEqual([a.statusCode, a.body]);
  });
});
