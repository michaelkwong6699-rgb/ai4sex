import { describe, it, expect, beforeAll, afterAll } from "vitest";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { connectDb, createCore, mockChat, mockImage, mockMailer, mockPayments, schema, seed } from "@ai4sex/core";
import { buildApp } from "../src/app.js";

// 登录注册:邮箱验证码、确认密码、人机验证、Google 登录、推广链接 / 邀请码上下级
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
const start = (jar: Record<string, string>, body: Record<string, unknown>, ip = nextIp()) =>
  app.inject({ method: "POST", url: "/api/auth/register/start", payload: { password: "Secret123", passwordConfirm: "Secret123", captchaToken: "dev-pass", ...body }, cookies: jar, headers: { "cf-connecting-ip": ip } });
const verifyCode = (jar: Record<string, string>, email: string, code: string, ip = nextIp()) =>
  app.inject({ method: "POST", url: "/api/auth/register/verify", payload: { email, code }, cookies: jar, headers: { "cf-connecting-ip": ip } });

describe("邮箱注册", () => {
  let aliceCode = "";

  it("/api/config 告诉前端有哪些登录方式", async () => {
    const r = await app.inject({ method: "GET", url: "/api/config" });
    expect(r.json().auth).toMatchObject({ google: true, email: true, captcha: { provider: "mock", siteKey: null, onRegister: true, onLogin: true } });
  });

  it("人机验证、密码强度、两次密码不一致、未确认 18+ 都会被拦下", async () => {
    let jar = await gate();
    expect((await start(jar, { email: "a@t.io", captchaToken: undefined })).json().error).toBe("CAPTCHA_FAILED");
    expect((await start(jar, { email: "a@t.io", captchaToken: "wrong" })).json().error).toBe("CAPTCHA_FAILED");
    expect((await start(jar, { email: "a@t.io", password: "short1", passwordConfirm: "short1" })).json().error).toBe("PASSWORD_WEAK");
    expect((await start(jar, { email: "a@t.io", password: "onlyletters", passwordConfirm: "onlyletters" })).json().error).toBe("PASSWORD_WEAK");
    expect((await start(jar, { email: "a@t.io", passwordConfirm: "Secret124" })).json().error).toBe("PASSWORD_MISMATCH");
    expect((await start(jar, { email: "not-an-email" })).json().error).toBe("INVALID_EMAIL");
    expect((await start({}, { email: "a@t.io" })).json().error).toBe("AGE_GATE_REQUIRED");
  });

  it("发验证码 → 填错 → 填对后建号、自动登录,邀请码 8 位大写字母 + 数字", async () => {
    const jar = await gate();
    let r = await start(jar, { email: "Alice@T.io", displayName: "Alice", locale: "zh-CN" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ email: "alice@t.io", expiresInSeconds: 600, resendInSeconds: 60, refCode: null });
    const mail = mailer.outbox!.at(-1)!;
    expect(mail.to).toBe("alice@t.io");
    expect(mail.subject).toContain("验证码");
    // 60 秒内不能重发
    r = await start(jar, { email: "alice@t.io" });
    expect(r.statusCode).toBe(429);
    expect(r.json()).toMatchObject({ error: "CODE_TOO_SOON" });
    // 还没验证前,账号不存在
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "alice@t.io", password: "Secret123", captchaToken: "dev-pass" } })).json().error).toBe("INVALID_LOGIN");
    const code = lastCode("alice@t.io");
    expect(code).toMatch(/^\d{6}$/);
    r = await verifyCode(jar, "alice@t.io", code === "000000" ? "111111" : "000000");
    expect(r.json()).toMatchObject({ error: "CODE_INVALID", remaining: 4 });
    r = await verifyCode(jar, "alice@t.io", code);
    expect(r.statusCode).toBe(200);
    expect(r.json().user).toMatchObject({ email: "alice@t.io", displayName: "Alice", locale: "zh-CN" });
    expect(r.json().user.balance.total).toBe(30); // 注册赠送
    expect(cookiesOf(r).sid).toBeTruthy();
    // 同一个验证码不能再用
    expect((await verifyCode(jar, "alice@t.io", code)).json().error).toBe("CODE_INVALID");
    const { user, profile } = await profileOf("alice@t.io");
    expect(user.emailVerifiedAt).toBeTruthy();
    expect(profile.code).toMatch(/^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{8}$/);
    expect(profile.referrerId).toBeNull();
    aliceCode = profile.code;
    // 已注册的邮箱不能再注册
    expect((await start(jar, { email: "alice@t.io" })).json().error).toBe("EMAIL_TAKEN");
  });

  it("验证码输错 5 次锁定,要重新获取", async () => {
    const jar = await gate();
    await start(jar, { email: "lock@t.io" });
    const code = lastCode("lock@t.io");
    const wrong = code === "123456" ? "654321" : "123456";
    for (let i = 0; i < 4; i++) expect((await verifyCode(jar, "lock@t.io", wrong)).json().error).toBe("CODE_INVALID");
    expect((await verifyCode(jar, "lock@t.io", wrong)).json().error).toBe("CODE_LOCKED");
    expect((await verifyCode(jar, "lock@t.io", code)).json().error).toBe("CODE_LOCKED");
  });

  it("验证码过期后不能用", async () => {
    const jar = await gate();
    await start(jar, { email: "late@t.io" });
    await core.db.update(schema.emailCodes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.emailCodes.email, "late@t.io"));
    expect((await verifyCode(jar, "late@t.io", lastCode("late@t.io"))).json().error).toBe("CODE_EXPIRED");
  });

  it("打开推广链接 → 自动成为下级", async () => {
    let jar = await gate();
    let r = await app.inject({ method: "POST", url: "/api/ref", payload: { code: aliceCode.toLowerCase() }, cookies: jar });
    jar = { ...jar, ...cookiesOf(r) };
    r = await start(jar, { email: "bob@t.io" }, "2.2.2.2");
    expect(r.json().refCode).toBe(aliceCode);
    r = await verifyCode(jar, "bob@t.io", lastCode("bob@t.io"), "2.2.2.2");
    expect(r.statusCode).toBe(200);
    const alice = await profileOf("alice@t.io");
    expect((await profileOf("bob@t.io")).profile.referrerId).toBe(alice.user.id);
  });

  it("手动填邀请码:不存在的码报错;填了以手动的为准", async () => {
    const jar = await gate();
    expect((await start(jar, { email: "carol@t.io", inviteCode: "ZZZZ9999" })).json().error).toBe("INVALID_INVITE_CODE");
    const bob = await profileOf("bob@t.io");
    // 同时有推广链接 cookie(alice)和手动填写(bob):以手动填写为准
    const r = await start({ ...jar, ref: aliceCode }, { email: "carol@t.io", inviteCode: ` ${bob.profile.code.toLowerCase()} ` }, "3.3.3.3");
    expect(r.json().refCode).toBe(bob.profile.code);
    await verifyCode(jar, "carol@t.io", lastCode("carol@t.io"), "3.3.3.3");
    expect((await profileOf("carol@t.io")).profile.referrerId).toBe(bob.user.id);
  });

  it("推广链接里的码无效时直接忽略,不影响注册", async () => {
    const jar = await gate({ ref: "NOPE1234" });
    const r = await start(jar, { email: "dave@t.io" }, "4.4.4.4");
    expect(r.json().refCode).toBeNull();
    expect((await verifyCode(jar, "dave@t.io", lastCode("dave@t.io"), "4.4.4.4")).statusCode).toBe(200);
  });

  it("登录要人机验证", async () => {
    let r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "alice@t.io", password: "Secret123" } });
    expect(r.json().error).toBe("CAPTCHA_FAILED");
    r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "alice@t.io", password: "Secret123", captchaToken: "dev-pass" } });
    expect(r.statusCode).toBe(200);
  });

  it("测试用发件箱能读到验证码", async () => {
    const r = await app.inject({ method: "GET", url: "/api/dev/outbox?email=alice@t.io" });
    expect(r.json().last.code).toMatch(/^\d{6}$/);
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
    expect(g.profile.referrerId).toBe(alice.user.id);
    expect(g.profile.code).toMatch(/^[A-Z0-9]{8}$/);
    // 用 Google 注册的账号用密码登录:提示用 Google 登录
    const l = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "gina@gmail.com", password: "whatever1", captchaToken: "dev-pass" } });
    expect(l.json().error).toBe("USE_GOOGLE_LOGIN");
  });

  it("已用邮箱注册的人用同一邮箱的 Google 登录 → 自动绑定,不重复建号", async () => {
    const r = await googleLogin(await gate(), "alice@t.io");
    expect(r.headers.location).toBe("http://web.test/");
    const a = await profileOf("alice@t.io");
    expect(a.user.googleSub).toBeTruthy();
    const all = await core.db.select().from(schema.users).where(eq(schema.users.email, "alice@t.io"));
    expect(all.length).toBe(1);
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
    const r = await prodApp.inject({ method: "POST", url: "/api/auth/register/start", payload: { email: "p@t.io", password: "Secret123", passwordConfirm: "Secret123", captchaToken: "dev-pass" } });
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
