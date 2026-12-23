import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { z } from "zod";
import * as OTPAuth from "otpauth";
import { and, eq, sql } from "drizzle-orm";
import {
  mockCaptcha, missingCaptcha, type Captcha,
  AffiliateError, AppError, AttuneError, CanvasError, LOCALES, schema, BridgeError, bridgeSecret, createAttuneLink, signToken, attuneLang, safeEqual, PAY_COINS, payoutAddressProblem, mapNowPaymentsStatus, normalizeLocale, verifyNowPaymentsSignature, type Core,
} from "@ai4sex/core";

export interface ApiConfig {
  sessionSecret: string;
  production: boolean;
  paymentMode: "mock" | "nowpayments";
  nowpaymentsIpnSecret?: string;
  mediaDir: string;
  staticDir: string;
  defaultCountry?: string;
  telegramBotUsername?: () => string | undefined;
  adminRequire2fa: boolean;
  webUrl?: string;
  /** 知音嵌入版:共享密钥、浏览器访问地址、本机内部地址 */
  attune?: { secret: string; publicUrl: string; internalUrl: string };
  /** 聊天照片 / 视频是否接了真实上游(配置了 FAL_KEY);语音识别用的是哪家 */
  mediaLive?: boolean;
  sttName?: string;
  /** 人机验证(Cloudflare Turnstile;没配置时是开发用的模拟版) */
  captcha?: Captcha;
  /** Google 登录(OAuth 客户端);没配置时开发环境用模拟 Google 页面 */
  google?: { clientId: string; clientSecret: string };
  /** 演示模式(给顾客看的 demo):正式环境的安全设置照旧,但允许模拟支付、模拟人机验证,登录后验证邮箱的验证码直接显示在页面上(重设密码不显示,要先接真邮件) */
  demo?: boolean;
  /** 部署在 Vercel:真实 IP 和国家取 Vercel 提供的请求头(x-real-ip、x-vercel-ip-country),不信任 cf-* 头 */
  behindVercel?: boolean;
  /** 本地没有的 /media 文件 → 远程副本地址(Vercel Blob) */
  mediaRemoteUrl?: (name: string) => string | null;
}

// ---------- 简单签名 token(httpOnly cookie) ----------
function sign(secret: string, payload: Record<string, unknown>) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${mac}`;
}
function verify<T>(secret: string, token?: string): T | null {
  if (!token) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const expect = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  if (expect.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(mac))) return null;
  const p = JSON.parse(Buffer.from(body, "base64url").toString()) as T & { exp: number };
  if (p.exp < Date.now()) return null;
  return p;
}

export async function buildApp(core: Core, cfg: ApiConfig) {
  const app = Fastify({
    logger: { level: cfg.production ? "info" : "warn", redact: ["req.headers.cookie", "req.headers.authorization"] },
    // 部署在 Cloudflare + Next 后面;用 cf-connecting-ip 取真实 IP(见下方 clientIp)
    trustProxy: true,
    genReqId: () => crypto.randomUUID(),
  });
  await app.register(cookie);
  const attuneLink = createAttuneLink(core.db, { masterSecret: cfg.sessionSecret, production: cfg.production, env: cfg.attune ?? { secret: bridgeSecret(), publicUrl: "http://localhost:3100", internalUrl: "http://localhost:3100" } });
  // 限流:每个登录用户(没登录按真实 IP)每分钟 300 次。按用户计数,避免手机运营商共用 IP(CGNAT)时多个用户互相挤占。
  // 知音服务器的内部调用(带共享密钥)不限流。
  const rateKey = (req: FastifyRequest) => {
    // 只认签名正确的登录:否则每次随便换个假 cookie 就能绕过限流(例如无限次猜密码)
    for (const [, name, value] of (req.headers.cookie ?? "").matchAll(/(?:^|;\s*)(a?sid)=([\w.%-]{16,})/g)) {
      const p = verify<{ uid?: string; aid?: string }>(`${cfg.sessionSecret}:${name === "sid" ? "user" : "admin"}`, value);
      if (p) return `s:${p.uid ?? p.aid}`;
    }
    const cf = cfg.behindVercel ? req.headers["x-real-ip"] : req.headers["cf-connecting-ip"];
    return "ip:" + (typeof cf === "string" && cf ? cf : req.ip);
  };
  await app.register(rateLimit, { max: 300, timeWindow: "1 minute", keyGenerator: rateKey, allowList: async (req) => req.url.startsWith("/internal/attune/") && safeEqual(String(req.headers["x-attune-bridge"] ?? ""), (await attuneLink.current()).secret) });
  // 文件名随机、内容不变:浏览器存 30 天;private = 中间的 CDN 不留副本
  const mediaCache = "private, max-age=2592000, immutable";
  if (cfg.mediaRemoteUrl) {
    // 无固定硬盘的平台:本函数实例上有文件就直接发,没有就跳转到远程副本
    await app.register(fastifyStatic, { root: cfg.mediaDir, prefix: "/media/", decorateReply: true, serve: false, cacheControl: false });
    app.get<{ Params: { name: string } }>("/media/:name", async (req, reply) => {
      const name = path.basename(req.params.name);
      if (fs.existsSync(path.join(cfg.mediaDir, name))) return reply.header("cache-control", mediaCache).sendFile(name, cfg.mediaDir);
      const url = cfg.mediaRemoteUrl!(name);
      if (!url) return reply.code(404).send({ error: "NOT_FOUND" });
      return reply.header("cache-control", "private, max-age=3600").redirect(url, 302);
    });
  } else {
    await app.register(fastifyStatic, { root: cfg.mediaDir, prefix: "/media/", decorateReply: false, cacheControl: false, setHeaders: (res) => { res.header("cache-control", mediaCache); } });
  }
  await app.register(fastifyStatic, { root: cfg.staticDir, prefix: "/static/", decorateReply: false, maxAge: "1d" });

  // 真实用户 IP:优先 Cloudflare 提供的 cf-connecting-ip(源站只允许 Cloudflare 访问时不可伪造)
  app.addHook("onRequest", async (req) => {
    const real = cfg.behindVercel ? req.headers["x-real-ip"] : req.headers["cf-connecting-ip"];
    if (typeof real === "string" && real) Object.defineProperty(req, "ip", { value: real, configurable: true });
  });

  const cookieOpts = { path: "/", httpOnly: true, sameSite: "lax" as const, secure: cfg.production };

  const countryOf = (req: FastifyRequest) => {
    const h = (req.headers[cfg.behindVercel ? "x-vercel-ip-country" : "cf-ipcountry"] as string) || (!cfg.production ? (req.headers["x-debug-country"] as string) : undefined) || cfg.defaultCountry;
    return h ? h.toUpperCase().slice(0, 2) : null;
  };

  // 统一错误格式:{ error: CODE, ...extra }
  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof AppError) return reply.status(err.status).send({ error: err.code, ...err.extra });
    if (err instanceof AffiliateError) return reply.status(err.status).send({ error: err.code });
    if (err instanceof CanvasError) return reply.status(err.status).send({ error: err.code, ...err.extra });
    if (err instanceof AttuneError) return reply.status(err.status).send({ error: err.code, ...err.extra });
    if (err instanceof z.ZodError) return reply.status(400).send({ error: "INVALID_INPUT", issues: err.issues });
    if (err.statusCode === 429) return reply.status(429).send({ error: "RATE_LIMITED" });
    // 地址里的 id 格式不对(不是 uuid)或引用的记录不存在:按「找不到」处理,不报 500
    const pgCode = err?.cause?.code ?? err?.code;
    if (pgCode === "22P02" || pgCode === "23503") return reply.status(404).send({ error: "NOT_FOUND" });
    // 请求体不是合法 JSON、太大等:按请求错误处理
    if (typeof err.statusCode === "number" && err.statusCode >= 400 && err.statusCode < 500) return reply.status(err.statusCode).send({ error: err.code ?? "BAD_REQUEST" });
    req.log.error(err);
    return reply.status(500).send({ error: "INTERNAL_ERROR", requestId: req.id });
  });

  // 地区屏蔽:中国大陆等被屏蔽地区直接拒绝(管理后台、健康检查和支付回调除外)
  app.addHook("onRequest", async (req, reply) => {
    if (!req.url.startsWith("/api/") || req.url.startsWith("/api/webhooks") || req.url === "/api/health") return;
    if (await core.region.isBlocked(countryOf(req))) return reply.status(451).send({ error: "REGION_BLOCKED" });
  });

  // ---------- 用户会话 ----------
  const userSession = async (req: FastifyRequest) => {
    const p = verify<{ uid: string; ep?: number }>(cfg.sessionSecret + ":user", req.cookies.sid);
    if (!p) return null;
    const u = await core.accounts.byId(p.uid);
    if (!u || u.status !== "active") return null;
    if ((p.ep ?? 0) !== u.sessionEpoch) return null; // 重设密码后,之前的登录全部失效
    return u;
  };
  const requireUser = async (req: FastifyRequest) => {
    const u = await userSession(req);
    if (!u) throw new AppError("UNAUTHORIZED", 401);
    return u;
  };
  const setSession = (reply: FastifyReply, u: { id: string; sessionEpoch: number }) =>
    reply.setCookie("sid", sign(cfg.sessionSecret + ":user", { uid: u.id, ep: u.sessionEpoch, exp: Date.now() + 30 * 86400_000 }), { ...cookieOpts, maxAge: 30 * 86400 });

  const publicUser = async (u: NonNullable<Awaited<ReturnType<typeof userSession>>>) => ({
    id: u.id, email: u.email, displayName: u.displayName, nickname: u.nickname, nicknameForAi: u.nicknameForAi, locale: u.locale,
    telegramLinked: !!u.telegramId, telegramUsername: u.telegramUsername, source: u.source,
    needsGate: await core.gate.needsConfirm(u), needsEmailVerify: core.accounts.needsEmailVerify(u), balance: await core.ledger.balance(u.id),
  });

  app.get("/api/health", async () => ({ ok: true }));

  app.get("/api/config", async (req) => ({
    locales: LOCALES,
    disclaimerVersion: await core.settings.get("disclaimer_version"),
    country: countryOf(req),
    prices: await core.settings.get("prices"),
    signupBonus: await core.settings.get("signup_bonus"),
    paymentMode: cfg.paymentMode,
    telegramBot: cfg.telegramBotUsername?.() ?? null,
    auth: await (async () => {
      const a = await core.settings.get("auth");
      const c = cfg.captcha ?? (cfg.production && !cfg.demo ? missingCaptcha : mockCaptcha);
      return {
        google: a.googleEnabled && (!!(cfg.google?.clientId && cfg.google.clientSecret) || !cfg.production),
        email: a.emailEnabled,
        captcha: { provider: c.name, siteKey: c.siteKey, onRegister: a.captchaOnRegister, onLogin: a.captchaOnLogin, onReset: a.captchaOnReset },
        codeTtlMinutes: a.codeTtlMinutes, resendSeconds: a.resendSeconds,
      };
    })(),
  }));

  // 18+ 入口确认(未登录访客)
  app.post("/api/gate", async (req, reply) => {
    const body = z.object({ age: z.literal(true), terms: z.literal(true), anonId: z.string().max(64).optional() }).parse(req.body);
    const u = await userSession(req);
    const version = await core.gate.record({
      userId: u?.id, anonId: body.anonId, channel: "web", country: countryOf(req), ip: req.ip, userAgent: req.headers["user-agent"],
    });
    reply.setCookie("age_ok", version, { ...cookieOpts, httpOnly: false, maxAge: 365 * 86400 });
    return { ok: true, version };
  });

  // ---------- 登录与注册 ----------
  const captcha = cfg.captcha ?? (cfg.production && !cfg.demo ? missingCaptcha : mockCaptcha);
  const googleLive = !!(cfg.google?.clientId && cfg.google.clientSecret);
  const googleMock = !googleLive && !cfg.production; // 开发 / 测试:没配置 Google 时用模拟页面
  const webBase = (cfg.webUrl ?? "http://localhost:3000").replace(/\/$/, "");
  const ageOk = async (req: FastifyRequest) => req.cookies.age_ok === (await core.settings.get("disclaimer_version"));
  const needCaptcha = async (req: FastifyRequest, token: string | undefined, kind: "register" | "login" | "reset") => {
    const a = await core.settings.get("auth");
    if (!(kind === "register" ? a.captchaOnRegister : kind === "reset" ? a.captchaOnReset : a.captchaOnLogin)) return;
    if (!(await captcha.verify(token, req.ip))) throw new AppError("CAPTCHA_FAILED", 400);
  };
  /** 演示模式:邮件不真发,把刚生成的 6 位验证码直接给页面显示(只在 demo 且使用模拟邮件时) */
  const demoCodeFor = (email: string) => {
    if (!cfg.demo || !core.mailer.outbox) return undefined;
    const to = String(email ?? "").trim().toLowerCase();
    const m = [...core.mailer.outbox].reverse().find((x) => x.to.toLowerCase() === to);
    return m ? /\b(\d{6})\b/.exec(`${m.subject ?? ""} ${m.text ?? ""}`)?.[1] : undefined;
  };
  const safeNext = (n: unknown) => (typeof n === "string" && n.startsWith("/") && !n.startsWith("//") ? n.slice(0, 500) : "/");

  // 邮箱注册:昵称、邮箱、密码两次、邀请码(可选)、人机验证 → 直接建号登录;邮箱以后再验证
  app.post("/api/auth/signup", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = z.object({
      email: z.string().max(200), password: z.string().max(200), passwordConfirm: z.string().max(200),
      inviteCode: z.string().max(20).optional().nullable(), nickname: z.string().max(100).optional().nullable(), locale: z.string().optional(),
      captchaToken: z.string().max(4096).optional(),
    }).parse(req.body);
    await needCaptcha(req, body.captchaToken, "register");
    const u = await core.signup.email({ ...body, refCookie: req.cookies.ref ?? null, country: countryOf(req), ageConfirmed: await ageOk(req), ip: req.ip, userAgent: req.headers["user-agent"] });
    reply.clearCookie("ref", { path: "/" });
    setSession(reply, u);
    return { user: await publicUser(u) };
  });

  // 登录后验证邮箱:发 6 位验证码(可以顺便换掉写错的邮箱)→ 填对后发注册赠送,才能充值和提现
  app.post("/api/me/email/start", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    const body = z.object({ email: z.string().max(200).optional() }).parse(req.body ?? {});
    const r = await core.emailVerify.start(u.id, { email: body.email, ip: req.ip });
    return { ...r, demoCode: demoCodeFor(r.email) };
  });
  app.post("/api/me/email/verify", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    const body = z.object({ code: z.string().max(12) }).parse(req.body);
    return { user: await publicUser(await core.emailVerify.verify(u.id, body.code)) };
  });

  // 忘记密码 第一步:填邮箱 + 人机验证 → 发重设验证码(不管邮箱是否注册,回复都一样)
  app.post("/api/auth/reset/start", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const body = z.object({ email: z.string().max(200), locale: z.string().optional(), captchaToken: z.string().max(4096).optional() }).parse(req.body);
    await needCaptcha(req, body.captchaToken, "reset");
    // 线上没接真邮件时不能重设:这里还没登录,把验证码交给网页就等于知道邮箱就能改别人的密码
    if (cfg.production && core.mailer.outbox) throw new AppError("MAIL_FAILED", 502);
    return core.passwordReset.start({ email: body.email, locale: body.locale, ip: req.ip });
  });
  // 忘记密码 第二步:验证码 + 新密码两次 → 改密码、其他设备全部退出、本设备自动登录
  app.post("/api/auth/reset/verify", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = z.object({ email: z.string().max(200), code: z.string().max(12), password: z.string().max(200), passwordConfirm: z.string().max(200) }).parse(req.body);
    const u = await core.passwordReset.verify(body);
    setSession(reply, u);
    return { user: await publicUser(u) };
  });

  // 开发 / 测试专用:直接建一个已验证邮箱的账号(生产环境关闭)
  if (!cfg.production) {
    app.post("/api/auth/register", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
      const body = z.object({ email: z.string(), password: z.string(), displayName: z.string().max(40).optional(), nickname: z.string().max(100).optional(), locale: z.string().optional() }).parse(req.body);
      const u = await core.accounts.register({
        ...body, country: countryOf(req), ageConfirmed: await ageOk(req), ip: req.ip, userAgent: req.headers["user-agent"], refCode: req.cookies.ref ?? null,
      });
      reply.clearCookie("ref", { path: "/" });
      setSession(reply, u);
      return { user: await publicUser(u) };
    });
    // 测试用:把当前用户和某个角色的最后一次互动往前拨 N 天(可同时设亲密度),然后跑一次记忆任务(验证 7 天清零、每天衰减)
    app.post("/api/dev/memory-shift", async (req) => {
      const u = await requireUser(req);
      const body = z.object({ slug: z.string(), days: z.number().min(0).max(400), tick: z.boolean().optional(), intimacy: z.number().int().min(0).optional() }).parse(req.body);
      const c = await charBySlug(body.slug, u.id);
      const ms = Math.round(body.days * 86400_000);
      await core.db.update(schema.conversations).set({ lastInteractionAt: new Date(Date.now() - ms), memorySince: sql`${schema.conversations.memorySince} - ${`${ms} milliseconds`}::interval`, ...(body.intimacy !== undefined ? { intimacy: body.intimacy } : {}) })
        .where(and(eq(schema.conversations.userId, u.id), eq(schema.conversations.characterId, c.id)));
      const tick = body.tick ? await core.chat.memoryTick() : null;
      return { ok: true, tick: tick ? { reset: tick.reset, reminders: tick.reminders.length, purged: tick.purged } : null };
    });
    // 模拟邮件发件箱:测试脚本从这里读验证码
    app.get("/api/dev/outbox", async (req) => {
      const email = String((req.query as any).email ?? "").trim().toLowerCase();
      const box = (core.mailer.outbox ?? []).filter((m) => !email || m.to === email);
      const last = box[box.length - 1];
      return { mailer: core.mailer.name, count: box.length, last: last ? { to: last.to, subject: last.subject, text: last.text, code: /\b(\d{6})\b/.exec(last.text)?.[1] ?? null } : null };
    });
  }

  app.post("/api/auth/login", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = z.object({ email: z.string(), password: z.string(), captchaToken: z.string().max(4096).optional() }).parse(req.body);
    await needCaptcha(req, body.captchaToken, "login");
    const u = await core.accounts.login(body.email, body.password);
    await core.accounts.touch(u.id, countryOf(req));
    setSession(reply, u);
    return { user: await publicUser(u) };
  });

  // ---------- Google 登录(OAuth 授权码流程) ----------
  const G_STATE = cfg.sessionSecret + ":gstate";
  const googleFail = (reply: FastifyReply, code: string, next = "/") =>
    reply.redirect(`${webBase}/login?error=${encodeURIComponent(code)}&next=${encodeURIComponent(next)}`);
  app.get("/api/auth/google", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const next = safeNext((req.query as any).next);
    const a = await core.settings.get("auth");
    if (!a.googleEnabled) return googleFail(reply, "GOOGLE_DISABLED", next);
    if (!googleLive && !googleMock) return googleFail(reply, "GOOGLE_NOT_CONFIGURED", next);
    const state = crypto.randomBytes(16).toString("base64url");
    reply.setCookie("g_state", sign(G_STATE, { state, next, exp: Date.now() + 10 * 60_000 }), { ...cookieOpts, maxAge: 600 });
    const redirectUri = `${webBase}/api/auth/google/callback`;
    if (googleMock) return reply.redirect(`${webBase}/api/auth/google/mock?state=${state}`);
    const q = new URLSearchParams({ client_id: cfg.google!.clientId, redirect_uri: redirectUri, response_type: "code", scope: "openid email profile", state, prompt: "select_account" });
    return reply.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
  });

  if (googleMock) {
    // 开发用的「模拟 Google」页面:填一个邮箱就当作 Google 账号
    app.get("/api/auth/google/mock", async (req, reply) => {
      const state = String((req.query as any).state ?? "").replace(/[^A-Za-z0-9_-]/g, "");
      reply.type("text/html; charset=utf-8");
      return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mock Google</title>
<body style="font-family:system-ui;background:#f1f3f4;display:flex;justify-content:center;padding-top:10vh">
<form action="/api/auth/google/callback" method="get" style="background:#fff;padding:28px;border-radius:12px;width:320px;box-shadow:0 1px 4px #0002">
<h2 style="margin:0 0 6px">Google <small style="color:#888;font-size:12px">(开发模拟)</small></h2>
<p style="color:#555;font-size:14px">选择一个 Google 账号继续 Ai4Sex</p>
<input type="hidden" name="state" value="${state}">
<input name="mock_email" data-testid="mock-google-email" type="email" required placeholder="you@gmail.com" style="width:100%;padding:10px;margin:8px 0;box-sizing:border-box">
<input name="mock_name" data-testid="mock-google-name" placeholder="Name" style="width:100%;padding:10px;margin:0 0 8px;box-sizing:border-box">
<button data-testid="mock-google-continue" style="width:100%;padding:10px;background:#1a73e8;color:#fff;border:0;border-radius:6px">Continue</button>
</form></body>`;
    });
  }

  app.get("/api/auth/google/callback", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    const st = verify<{ state: string; next: string }>(G_STATE, req.cookies.g_state);
    reply.clearCookie("g_state", { path: "/" });
    const next = st?.next ?? "/";
    if (!st || !q.state || q.state !== st.state) return googleFail(reply, "GOOGLE_STATE_INVALID", next);
    if (q.error) return googleFail(reply, "GOOGLE_CANCELLED", next);
    let profile: { sub: string; email: string; emailVerified: boolean; name?: string; locale?: string };
    try {
      if (googleMock && q.mock_email) {
        const email = q.mock_email.trim().toLowerCase();
        profile = { sub: "mock-" + crypto.createHash("sha256").update(email).digest("hex").slice(0, 20), email, emailVerified: true, name: q.mock_name || undefined };
      } else if (googleLive && q.code) {
        const tok = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST", signal: AbortSignal.timeout(15_000),
          body: new URLSearchParams({ code: q.code, client_id: cfg.google!.clientId, client_secret: cfg.google!.clientSecret, redirect_uri: `${webBase}/api/auth/google/callback`, grant_type: "authorization_code" }),
        }).then((r) => r.json()) as { access_token?: string; error?: string };
        if (!tok.access_token) req.log.warn({ googleError: tok.error }, "google token"); // 例如 redirect_uri_mismatch、invalid_client:客户端配置填错了
        if (!tok.access_token) return googleFail(reply, "GOOGLE_FAILED", next);
        const info = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${tok.access_token}` }, signal: AbortSignal.timeout(15_000) })
          .then((r) => r.json()) as { sub?: string; email?: string; email_verified?: boolean; name?: string; locale?: string };
        if (!info.sub || !info.email) return googleFail(reply, "GOOGLE_FAILED", next);
        profile = { sub: info.sub, email: info.email, emailVerified: !!info.email_verified, name: info.name, locale: info.locale };
      } else return googleFail(reply, "GOOGLE_FAILED", next);
    } catch (e) { req.log.warn(e); return googleFail(reply, "GOOGLE_FAILED", next); }
    try {
      const { user, created } = await core.signup.google({
        ...profile, country: countryOf(req), ageConfirmed: await ageOk(req), ip: req.ip, userAgent: req.headers["user-agent"], refCookie: req.cookies.ref ?? null,
      });
      if (user.status !== "active") return googleFail(reply, "ACCOUNT_BANNED", next);
      await core.accounts.touch(user.id, countryOf(req));
      if (created) reply.clearCookie("ref", { path: "/" });
      setSession(reply, user);
      return reply.redirect(next.startsWith("/api/") ? next : `${webBase}${next}`);
    } catch (e: any) {
      return googleFail(reply, e instanceof AppError ? e.code : "GOOGLE_FAILED", next);
    }
  });

  app.post("/api/auth/logout", async (_req, reply) => {
    reply.clearCookie("sid", { path: "/" });
    return { ok: true };
  });

  app.get("/api/me", async (req) => {
    const u = await userSession(req);
    return { user: u ? await publicUser(u) : null };
  });

  app.patch("/api/me", async (req) => {
    const u = await requireUser(req);
    const { nickname, ...body } = z.object({ nickname: z.string().max(100).optional(), displayName: z.string().max(40).optional(), nicknameForAi: z.string().max(40).nullable().optional(), locale: z.string().optional() }).parse(req.body);
    if (nickname !== undefined) await core.accounts.setNickname(u.id, nickname);
    const nu = await core.accounts.updateProfile(u.id, body);
    return { user: await publicUser(nu!) };
  });

  app.post("/api/me/gate", async (req, reply) => {
    const u = await requireUser(req);
    z.object({ age: z.literal(true), terms: z.literal(true) }).parse(req.body);
    const version = await core.gate.record({ userId: u.id, channel: "web", country: countryOf(req), ip: req.ip, userAgent: req.headers["user-agent"] });
    reply.setCookie("age_ok", version, { ...cookieOpts, httpOnly: false, maxAge: 365 * 86400 });
    return { ok: true };
  });

  app.post("/api/me/link-code", async (req) => {
    const u = await requireUser(req);
    return { code: await core.accounts.createLinkCode(u.id), bot: cfg.telegramBotUsername?.() ?? null };
  });

  // ---------- 角色与聊天 ----------
  const localeOf = async (req: FastifyRequest) => {
    const q = (req.query as any)?.locale as string | undefined;
    if (q) return normalizeLocale(q);
    const u = await userSession(req);
    return u?.locale ?? normalizeLocale(req.headers["accept-language"], countryOf(req));
  };

  // 官方「大众情人」角色 + 分类(女 / 男 / 跨性别 / 特殊栏目)。按访问地区隐藏后台设置的分类
  app.get("/api/characters", async (req) => core.chars.catalog(await localeOf(req), countryOf(req)));

  const charBySlug = async (slug: string, userId?: string) => {
    const c = await core.chars.bySlug(slug);
    if (!c || !c.isActive || (c.ownerId && c.ownerId !== userId)) throw new AppError("CHARACTER_NOT_FOUND", 404);
    return c;
  };

  /** 前台看到的消息字段(内部的 requestId、上游任务号等不外露) */
  const pubMsg = (m: any) => {
    const meta = (m.meta ?? {}) as Record<string, any>;
    return {
      id: m.id, role: m.role, kind: m.kind, content: m.content, mediaUrl: m.mediaUrl, status: m.status ?? "done", createdAt: m.createdAt,
      audioUrl: meta.audioUrl ?? null, lang: meta.lang ?? null, model: meta.modelLabel ?? null, seconds: meta.seconds ?? null,
      error: meta.error ?? null, unintelligible: !!meta.unintelligible, voiceFailed: !!meta.voiceFailed,
    };
  };
  app.get("/api/chat/:slug", async (req) => {
    const u = await requireUser(req);
    const c = await charBySlug((req.params as any).slug, u.id);
    const locale = u.locale;
    const history = await core.chat.history(u.id, c.id, 100);
    return {
      character: { id: c.id, slug: c.slug, name: c.name, avatarUrl: c.avatarUrl, tagline: c.tagline[locale] ?? c.tagline.en ?? "", greeting: c.greeting[locale] ?? c.greeting.en ?? "", age: c.age >= 18 ? c.age : null },
      messages: history.map(pubMsg),
      prices: await core.settings.get("prices"),
      media: await core.chat.options(u.id),
      memory: await core.chat.memory(u.id, c.id, u.locale),
    };
  });
  /** 亲密度升级提示:等级 + 本地化称号 */
  const upOf = (up: { level: number; emoji: string; names: Record<string, string> } | null | undefined, locale: string) =>
    up ? { level: up.level, emoji: up.emoji, name: core.chat.intimacyLevelName(up, locale) } : null;
  // 用户和每个角色的互动记忆(首页角色卡显示「还剩 X 天」)
  app.get("/api/me/memories", async (req) => {
    const u = await requireUser(req);
    return { memories: await core.chat.memories(u.id, u.locale) };
  });

  app.post("/api/chat/:slug/messages", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    const c = await charBySlug((req.params as any).slug, u.id);
    const body = z.object({ text: z.string().min(1).max(2000), requestId: z.string().min(8).max(64), voice: z.boolean().optional() }).parse(req.body);
    const r = await core.chat.send({ userId: u.id, characterId: c.id, text: body.text, requestId: `web:${u.id}:${body.requestId}`, channel: "web", voice: body.voice });
    return { message: pubMsg(r.message), balance: r.balance, memoryReset: r.memoryReset, intimacyUp: upOf(r.intimacyUp, u.locale), memory: await core.chat.memory(u.id, c.id, u.locale) };
  });

  // 用户发语音:浏览器录音(data URL),最长 60 秒(后台可改)
  const AUDIO_MIMES = ["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/x-wav", "audio/x-m4a", "audio/aac"];
  app.post("/api/chat/:slug/voice", { bodyLimit: 12 * 1024 * 1024, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    const c = await charBySlug((req.params as any).slug, u.id);
    const body = z.object({ audio: z.string().max(12 * 1024 * 1024), requestId: z.string().min(8).max(64) }).parse(req.body);
    const m = /^data:(audio\/[a-z0-9.+-]+)(?:;[^;,]*)*;base64,([A-Za-z0-9+/=]+)$/i.exec(body.audio);
    if (!m || !AUDIO_MIMES.includes(m[1]!.toLowerCase())) throw new AppError("UNSUPPORTED_AUDIO");
    const audio = Buffer.from(m[2]!, "base64");
    if (audio.length > 8 * 1024 * 1024) throw new AppError("VOICE_TOO_LONG");
    const r = await core.chat.voice({ userId: u.id, characterId: c.id, audio, mime: m[1]!.toLowerCase(), requestId: `web:${u.id}:${body.requestId}`, channel: "web" });
    return { understood: r.understood, userMessage: pubMsg(r.userMessage), message: pubMsg(r.message), balance: r.balance, memoryReset: r.memoryReset, intimacyUp: upOf(r.intimacyUp, u.locale), memory: await core.chat.memory(u.id, c.id, u.locale) };
  });

  // 角色短片:选模型和时长;返回「生成中」消息,前台轮询 /api/chat/messages/:id
  app.post("/api/chat/:slug/video", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    const c = await charBySlug((req.params as any).slug, u.id);
    const body = z.object({ model: z.string().max(40), seconds: z.number().int().min(1).max(60), prompt: z.string().max(300).optional(), requestId: z.string().min(8).max(64) }).parse(req.body);
    const r = await core.chat.video({ userId: u.id, characterId: c.id, model: body.model, seconds: body.seconds, prompt: body.prompt, requestId: `web:${u.id}:${body.requestId}`, channel: "web" });
    return { message: pubMsg(r.message), balance: r.balance, memoryReset: r.memoryReset, intimacyUp: upOf(r.intimacyUp, u.locale), memory: await core.chat.memory(u.id, c.id, u.locale) };
  });
  app.get("/api/chat/messages/:id", async (req) => {
    const u = await requireUser(req);
    const id = z.string().uuid().parse((req.params as any).id);
    return { message: pubMsg(await core.chat.messageById(u.id, id)), balance: await core.ledger.balance(u.id) };
  });
  // 「角色总是用语音回复」开关(网站和 Bot 共用)
  app.post("/api/me/voice-reply", async (req) => {
    const u = await requireUser(req);
    const { on } = z.object({ on: z.boolean() }).parse(req.body);
    return core.chat.setVoiceReply(u.id, on);
  });

  app.post("/api/chat/:slug/photo", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    const c = await charBySlug((req.params as any).slug, u.id);
    const body = z.object({ requestId: z.string().min(8).max(64), model: z.string().max(40).optional(), prompt: z.string().max(300).optional() }).parse(req.body);
    const r = await core.chat.photo({ userId: u.id, characterId: c.id, requestId: `web:${u.id}:${body.requestId}`, channel: "web", model: body.model, prompt: body.prompt });
    return { message: pubMsg(r.message), balance: r.balance, memoryReset: r.memoryReset, intimacyUp: upOf(r.intimacyUp, u.locale), memory: await core.chat.memory(u.id, c.id, u.locale) };
  });

  // ---------- 角色画布 ----------
  const personSchema = z.record(z.string(), z.string().max(40));
  const specSchema = z.object({ persons: z.array(personSchema).min(1).max(10), era: z.string(), scene: z.string(), action: z.string() });
  const pubCreation = (c: any) => ({ id: c.id, kind: c.kind, size: c.size, persons: c.persons, status: c.status, mediaUrl: c.mediaUrl, creditsCost: c.creditsCost, seconds: c.seconds, resolution: c.resolution, parentId: c.parentId, error: c.error, createdAt: c.createdAt, spec: c.spec });
  app.get("/api/canvas/options", async (req) => {
    const u = await userSession(req);
    return core.canvas.options(u?.id ?? null, await localeOf(req));
  });
  app.post("/api/canvas/image", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    if (await core.gate.needsConfirm(u)) throw new AppError("AGE_GATE_REQUIRED", 403);
    const body = z.object({ spec: specSchema, requestId: z.string().min(8).max(64), model: z.string().max(40).optional() }).parse(req.body);
    const c = await core.canvas.createImage(u.id, body.spec, `web:${u.id}:${body.requestId}`, body.model);
    return { creation: pubCreation(c), balance: await core.ledger.balance(u.id) };
  });
  app.post("/api/canvas/video", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    if (await core.gate.needsConfirm(u)) throw new AppError("AGE_GATE_REQUIRED", 403);
    const body = z.object({ sourceId: z.string().uuid(), seconds: z.number().int(), resolution: z.enum(["768p", "2k"]), requestId: z.string().min(8).max(64) }).parse(req.body);
    const c = await core.canvas.createVideo(u.id, body.sourceId, body.seconds, body.resolution, `web:${u.id}:${body.requestId}`);
    return { creation: pubCreation(c), balance: await core.ledger.balance(u.id) };
  });
  app.get("/api/canvas/creations", async (req) => {
    const u = await requireUser(req);
    return { creations: (await core.canvas.list(u.id)).map(pubCreation), balance: await core.ledger.balance(u.id) };
  });
  app.post("/api/canvas/creations/:id/companion", async (req) => {
    const u = await requireUser(req);
    const body = z.object({ name: z.string().min(1).max(30), personality: z.enum(["sweet", "confident", "shy", "passionate", "intellectual"]) }).parse(req.body);
    const c = await core.canvas.makeCompanion(u.id, (req.params as any).id, { ...body, locale: u.locale });
    return { character: { slug: c.slug, name: c.name } };
  });
  app.get("/api/companions", async (req) => {
    const u = await requireUser(req);
    return { companions: await core.canvas.myCompanions(u.id) };
  });

  // ---------- 知音 Attune:直播间 ----------
  const viewerKeyOf = async (req: FastifyRequest) => {
    const u = await userSession(req);
    return u ? `u:${u.id}` : `a:${crypto.createHash("sha1").update(`${req.ip}|${req.headers["user-agent"] ?? ""}`).digest("hex").slice(0, 16)}`;
  };
  /** 直播间里人人看得到名字:必须先有公开昵称,绝不用注册名或邮箱前缀顶替 */
  const liveNameOf = (u: { nickname: string | null }) => {
    if (!u.nickname) throw new AppError("NICKNAME_REQUIRED", 403);
    return u.nickname;
  };
  app.get("/api/live", async (req) => {
    const u = await userSession(req);
    return { hosts: await core.attune.liveHosts(await localeOf(req)), eligibility: u ? await core.attune.eligibility(u.id) : null, enabled: (await core.settings.get("attune")).enabled };
  });
  app.get("/api/live/:slug", async (req) => core.attune.room((req.params as any).slug, await localeOf(req), await viewerKeyOf(req)));
  app.get("/api/live/:id/events", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req) => {
    const q = z.object({ after: z.coerce.number().int().min(0).default(0) }).parse(req.query);
    return core.attune.events((req.params as any).id, q.after, await viewerKeyOf(req));
  });
  app.post("/api/live/:id/messages", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    if (await core.gate.needsConfirm(u)) throw new AppError("AGE_GATE_REQUIRED", 403);
    const body = z.object({ text: z.string().min(1).max(300), requestId: z.string().min(8).max(64) }).parse(req.body);
    const e = await core.attune.postMessage(u.id, liveNameOf(u), (req.params as any).id, body.text, `live-msg:${u.id}:${body.requestId}`);
    return { event: e, balance: await core.ledger.balance(u.id) };
  });
  app.post("/api/live/:id/gifts", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    if (await core.gate.needsConfirm(u)) throw new AppError("AGE_GATE_REQUIRED", 403);
    const body = z.object({ giftId: z.string().uuid(), requestId: z.string().min(8).max(64) }).parse(req.body);
    const e = await core.attune.gift(u.id, liveNameOf(u), (req.params as any).id, body.giftId, `live-gift:${u.id}:${body.requestId}`);
    return { event: e, balance: await core.ledger.balance(u.id) };
  });

  // ---------- 知音 Attune:我的数字人工作室 ----------
  const hostBody = z.object({
    name: z.string().min(1).max(30), avatarUrl: z.string().max(300).default(""), gender: z.string().max(20).default("female"), ethnicity: z.string().max(30).default(""),
    language: z.string().max(10).default("en"), replyLanguage: z.string().max(10).default("auto"), personality: z.string().max(20).default("sweet"),
    persona: z.string().max(4000).default(""), voice: z.object({ name: z.string().optional(), rate: z.number().min(0.5).max(2).optional(), pitch: z.number().min(0).max(2).optional(), id: z.string().max(80).optional() }).default({}),
    renderMode: z.enum(["browser", "tts", "video"]).optional(),
    sceneKey: z.string().max(30).default(""), actionMedia: z.record(z.string(), z.string().max(300)).default({}),
    script: z.array(z.object({ text: z.string().max(500), action: z.string().max(30), seconds: z.number().optional() })).default([]),
    knowledge: z.array(z.object({ title: z.string().max(80), content: z.string().max(20000) })).default([]),
    greeting: z.string().max(300).default(""), thankTemplate: z.string().max(200).default(""), replyIntervalSec: z.number().int().min(3).max(120).default(8),
    slug: z.string().optional(), isActive: z.boolean().optional(), sort: z.number().optional(),
  });
  app.get("/api/studio", async (req) => {
    const u = await requireUser(req);
    const locale = u.locale;
    const lib = await core.attune.libraries();
    const media = (await core.canvas.list(u.id, 100)).filter((c) => c.status === "done" && c.mediaUrl);
    return {
      eligibility: await core.attune.eligibility(u.id),
      hosts: await core.attune.myHosts(u.id),
      actions: lib.actions.filter((a) => a.isActive).map((a) => ({ key: a.key, label: a.labels[locale] ?? a.labels.en, anim: a.anim })),
      scenes: lib.scenes.filter((s) => s.isActive).map((s) => ({ key: s.key, label: s.labels[locale] ?? s.labels.en, imageUrl: s.imageUrl })),
      myImages: media.filter((c) => c.kind === "image" && c.persons === 1).map((c) => c.mediaUrl),
      myVideos: media.filter((c) => c.kind === "video").map((c) => c.mediaUrl),
      coins: await core.attune.coinBalance(u.id),
      coinHistory: await core.attune.coinHistory(u.id),
      withdrawals: (await core.db.select().from(schema.withdrawals).where(eq(schema.withdrawals.userId, u.id))).filter((w) => w.source === "coins"),
      addresses: await core.affiliate.ensureProfile(u.id).then((p) => ({ bep20: p.bep20Address, trc20: p.trc20Address })),
      balance: await core.ledger.balance(u.id),
    };
  });
  app.post("/api/studio/hosts", async (req) => {
    const u = await requireUser(req);
    const body = z.object({ host: hostBody, requestId: z.string().min(8).max(64) }).parse(req.body);
    return { host: await core.attune.createUserHost(u.id, body.host, `attune-create:${u.id}:${body.requestId}`), balance: await core.ledger.balance(u.id) };
  });
  app.put("/api/studio/hosts/:id", async (req) => {
    const u = await requireUser(req);
    return { host: await core.attune.updateUserHost(u.id, (req.params as any).id, hostBody.parse(req.body)) };
  });
  // 语音 / 口型视频:渲染进度、重新渲染、费用预估
  app.get("/api/studio/hosts/:id/renders", async (req) => {
    const u = await requireUser(req);
    return core.attune.renders((req.params as any).id, u.id);
  });
  app.post("/api/studio/hosts/:id/rerender", async (req) => {
    const u = await requireUser(req);
    return core.attune.rerender((req.params as any).id, { userId: u.id });
  });
  app.post("/api/studio/quote", async (req) => {
    const u = await requireUser(req);
    const b = z.object({ hostId: z.string().uuid().optional(), host: hostBody.partial() }).parse(req.body);
    return { quote: await core.attune.renderQuote(u.id, b.host as any, b.hostId) };
  });
  app.post("/api/studio/hosts/:id/live", async (req) => {
    const u = await requireUser(req);
    return { host: await core.attune.goLive(u.id, (req.params as any).id), balance: await core.ledger.balance(u.id) };
  });
  app.post("/api/studio/hosts/:id/stop", async (req) => {
    const u = await requireUser(req);
    return { host: await core.attune.stopLive((req.params as any).id, "owner", u.id) };
  });
  app.post("/api/coins/withdraw", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    const body = z.object({ network: z.enum(["bep20", "trc20"]), usdCents: z.number().int().positive(), requestId: z.string().min(8).max(64) }).parse(req.body);
    await core.accounts.requireVerifiedEmail(u.id);
    return { withdrawal: await core.attune.withdrawCoins(u.id, body.network, body.usdCents, `${u.id}:${body.requestId}`) };
  });

  // ---------- 钱包与充值 ----------
  app.get("/api/wallet", async (req) => {
    const u = await requireUser(req);
    return {
      balance: await core.ledger.balance(u.id),
      packages: (await core.billing.packages()).map((p) => ({ id: p.id, name: p.name, priceUsdCents: p.priceUsdCents, credits: p.credits, bonusCredits: p.bonusCredits })),
      orders: (await core.billing.myOrders(u.id)).map((o) => ({ id: o.id, status: o.status, amountUsdCents: o.amountUsdCents, credits: o.credits, bonusCredits: o.bonusCredits, provider: o.provider, createdAt: o.createdAt, payUrl: o.status === "pending" ? o.payUrl : null })),
      payCoins: await core.billing.payCoins(),
    };
  });

  app.post("/api/orders", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    const body = z.object({ packageId: z.string().uuid(), payCoin: z.string().max(20).optional() }).parse(req.body);
    const r = await core.billing.createOrder({ userId: u.id, packageId: body.packageId, channel: "web", payCoin: body.payCoin });
    return { orderId: r.order.id, payUrl: r.payUrl };
  });

  app.get("/api/orders/:id", async (req) => {
    const u = await requireUser(req);
    const found = await core.billing.orderById((req.params as any).id);
    if (!found || found.userId !== u.id) throw new AppError("ORDER_NOT_FOUND", 404);
    const o = await core.billing.refreshOrder(found);
    const d = o.payDetails, c = PAY_COINS.find((x) => x.key === d?.coin);
    const pay = d && c ? { coin: c.coin, network: c.network, address: d.payAddress, amount: d.payAmount, expiresAt: d.expiresAt } : null;
    return { order: { id: o.id, status: o.status, amountUsdCents: o.amountUsdCents, credits: o.credits, bonusCredits: o.bonusCredits, provider: o.provider, pay } };
  });

  // 模拟支付(仅 PAYMENT_MODE=mock)
  app.post("/api/pay/mock/:id/complete", async (req) => {
    if (cfg.paymentMode !== "mock") throw new AppError("NOT_FOUND", 404);
    const u = await requireUser(req);
    const o = await core.billing.orderById((req.params as any).id);
    if (!o || o.userId !== u.id || o.provider !== "mock") throw new AppError("ORDER_NOT_FOUND", 404);
    const body = z.object({ outcome: z.enum(["paid", "failed"]).default("paid") }).parse(req.body ?? {});
    const r = await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: `mock:${o.id}:${body.outcome}`, orderId: o.id, status: body.outcome, payload: { mock: true } });
    return { status: r.order.status, balance: await core.ledger.balance(u.id) };
  });

  // NOWPayments 回调:先验签,再按订单号入账(可重复投递)
  app.post("/api/webhooks/nowpayments", async (req, reply) => {
    const sig = req.headers["x-nowpayments-sig"] as string | undefined;
    if (!cfg.nowpaymentsIpnSecret || !verifyNowPaymentsSignature(req.body, sig, cfg.nowpaymentsIpnSecret)) {
      req.log.warn({ reqId: req.id }, "nowpayments bad signature");
      return reply.status(401).send({ error: "BAD_SIGNATURE" });
    }
    const b = req.body as any;
    await core.billing.applyPaymentUpdate({
      provider: "nowpayments", eventKey: `${b.payment_id}:${b.payment_status}`, orderId: String(b.order_id),
      status: mapNowPaymentsStatus(String(b.payment_status)), payload: b, payCurrency: b.pay_currency, txHash: b.payin_hash ?? b.payout_hash,
      paidAmount: Number(b.actually_paid ?? 0), expectedAmount: Number(b.pay_amount ?? 0),
    });
    return { ok: true };
  });

  // ---------- 公告 ----------
  app.get("/api/announcements", async (req) => {
    const placement = z.object({ placement: z.enum(["web_banner", "web_popup", "web_inbox"]) }).parse(req.query).placement;
    const u = await userSession(req);
    const locale = await localeOf(req);
    return { announcements: await core.notices.activeFor({ placement, user: u ? { id: u.id, locale: u.locale, country: u.country } : null, locale }) };
  });
  app.post("/api/announcements/:id/ack", async (req) => {
    const u = await requireUser(req);
    await core.notices.ack((req.params as any).id, u.id);
    return { ok: true };
  });

  // ---------- 推广联盟(推广中心)----------
  // 访问 /?ref=CODE 时由网站调用,记住推荐码 30 天(注册时锁定推荐关系)
  app.post("/api/ref", async (req, reply) => {
    const body = z.object({ code: z.string().regex(/^[A-Za-z0-9]{4,12}$/) }).parse(req.body);
    const [p] = await core.db.select().from(schema.affiliateProfiles).where(eq(schema.affiliateProfiles.code, body.code.toUpperCase()));
    if (!p) return { ok: false };
    if (!req.cookies.ref) reply.setCookie("ref", body.code.toUpperCase(), { ...cookieOpts, maxAge: 30 * 86400 });
    // 推广链接先到先得:已经记住了别人的码,就以已记住的为准(注册页会自动填入)
    return { ok: true, code: req.cookies.ref ?? body.code.toUpperCase(), inviteeBonusPct: (await core.settings.get("affiliate")).inviteeFirstTopupBonusPct };
  });

  app.get("/api/affiliate", async (req) => {
    const u = await requireUser(req);
    await core.affiliate.ensureProfile(u.id);
    return core.affiliate.center(u.id);
  });
  app.post("/api/affiliate/address", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    const body = z.object({ network: z.enum(["bep20", "trc20"]), address: z.string().max(64) }).parse(req.body);
    await core.accounts.requireVerifiedEmail(u.id);
    await core.affiliate.setAddress(u.id, body.network, body.address);
    return { ok: true };
  });
  app.post("/api/affiliate/convert", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    const body = z.object({ cents: z.number().int().positive(), requestId: z.string().min(8).max(64) }).parse(req.body);
    const r = await core.affiliate.convertToCredits(u.id, body.cents, `${u.id}:${body.requestId}`);
    return { ...r, balance: await core.ledger.balance(u.id) };
  });
  app.post("/api/affiliate/withdraw", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const u = await requireUser(req);
    const body = z.object({ network: z.enum(["bep20", "trc20"]), cents: z.number().int().positive(), requestId: z.string().min(8).max(64) }).parse(req.body);
    await core.accounts.requireVerifiedEmail(u.id);
    const w = await core.affiliate.requestWithdraw(u.id, body.network, body.cents, `${u.id}:${body.requestId}`);
    return { withdrawal: w };
  });

  // ================= 管理后台 API =================
  // ================= 知音嵌入版(完整知音作为独立服务,共用登录和积分)=================
  const attunePublic = async () => ((await core.settings.get("attune_embed")).publicUrl || (await attuneLink.current()).publicUrl).replace(/\/$/, "");
  const safeTo = (to: unknown, dflt: string) => { const t = String(to ?? ""); return t.startsWith("/") && !t.startsWith("//") ? t.slice(0, 300) : dflt; };
  let liveCache: { at: number; rooms: unknown[]; ok: boolean } = { at: 0, rooms: [], ok: false };
  async function attuneLiveRooms() {
    if (Date.now() - liveCache.at < 5000) return liveCache;
    try {
      const r = await attuneLink.request("/api/bridge/live-rooms", 3000);
      liveCache = { at: Date.now(), rooms: r.ok ? ((await r.json()) as { rooms: unknown[] }).rooms : [], ok: r.ok };
    } catch { liveCache = { at: Date.now(), rooms: [], ok: false }; }
    return liveCache;
  }
  // 浏览器跳转到知音(带一次性登录令牌);没登录先去登录页,登录后回来
  app.get("/api/attune/sso", async (req, reply) => {
    const to = safeTo((req.query as any).to, "/app");
    const u = await userSession(req);
    if (!u) return reply.redirect(`${cfg.webUrl ?? ""}/login?next=${encodeURIComponent(`/api/attune/sso?to=${encodeURIComponent(to)}`)}`);
    const a = await core.attuneBridge.access(u.id);
    const token = signToken({ uid: u.id, role: "member", name: a.name, lang: attuneLang(u.locale) }, (await attuneLink.current()).secret);
    return reply.redirect(`${await attunePublic()}/api/bridge/sso?t=${encodeURIComponent(token)}&to=${encodeURIComponent(to)}`);
  });
  // 前台:嵌入版状态、本人可用功能、正在直播的知音直播间
  app.get("/api/attune/embed", async (req) => {
    const e = await core.attuneBridge.cfg();
    const u = await userSession(req);
    const live = e.engine === "embedded" ? await attuneLiveRooms() : { rooms: [], ok: false };
    const base = await attunePublic();
    return {
      engine: e.engine, publicUrl: base, online: live.ok,
      access: u ? await core.attuneBridge.access(u.id) : null,
      required: e.features,
      rooms: (live.rooms as any[]).map((r) => ({ ...r, image: r.image ? (/^https?:/.test(r.image) ? r.image : base + r.image) : "" })),
    };
  });
  // 知音 → 本站的内部接口(只认共享密钥)
  const internal = async (req: FastifyRequest) => {
    if (!safeEqual(String(req.headers["x-attune-bridge"] ?? ""), (await attuneLink.current()).secret)) throw new AppError("FORBIDDEN", 403);
  };
  const bridgeErr = (e: unknown) => {
    if (e instanceof BridgeError) throw new AppError(e.code, e.status);
    throw e;
  };
  app.get("/internal/attune/settings", async (req) => { await internal(req); return core.attuneBridge.publicSettings(); });
  app.get("/internal/attune/user/:uid", async (req) => {
    await internal(req);
    const uid = z.string().uuid().parse((req.params as any).uid);
    const [a, b] = await Promise.all([core.attuneBridge.access(uid).catch(bridgeErr), core.attuneBridge.balance(uid)]);
    return { ...a, balance: b.total };
  });
  app.get("/internal/attune/balance/:uid", async (req) => {
    await internal(req);
    return { balance: (await core.attuneBridge.balance(z.string().uuid().parse((req.params as any).uid))).total };
  });
  app.post("/internal/attune/ledger", async (req) => {
    await internal(req);
    const b = z.object({ userId: z.string().uuid(), delta: z.number(), reason: z.string().max(40), ref: z.string().max(200).optional(), idem: z.string().max(200).nullable().optional() }).parse(req.body);
    return core.attuneBridge.ledgerOp(b).catch(bridgeErr);
  });
  app.post("/internal/attune/gift", async (req) => {
    await internal(req);
    const b = z.object({ fromUserId: z.string().uuid(), toUserId: z.string().uuid().nullable(), credits: z.number().int().positive(), giftName: z.string().max(60), roomId: z.string().max(60), idem: z.string().min(8).max(100) }).parse(req.body);
    return core.attuneBridge.gift(b).catch(bridgeErr);
  });

  const ADMIN_SECRET = cfg.sessionSecret + ":admin";
  const requireAdmin = (roles?: string[]) => async (req: FastifyRequest) => {
    const p = verify<{ aid: string; mfa: boolean }>(ADMIN_SECRET, req.cookies.asid);
    if (!p) throw new AppError("UNAUTHORIZED", 401);
    const a = await core.admin.byId(p.aid);
    if (!a) throw new AppError("UNAUTHORIZED", 401);
    if (cfg.adminRequire2fa && !(a.totpEnabled && p.mfa)) throw new AppError("ADMIN_2FA_REQUIRED", 403);
    if (roles && a.role !== "super" && !roles.includes(a.role)) throw new AppError("FORBIDDEN", 403);
    return a;
  };
  const setAdminSession = (reply: FastifyReply, aid: string, mfa: boolean) =>
    reply.setCookie("asid", sign(ADMIN_SECRET, { aid, mfa, exp: Date.now() + 12 * 3600_000 }), { ...cookieOpts, maxAge: 12 * 3600 });

  const totpFor = (secret: string, email: string) =>
    new OTPAuth.TOTP({ issuer: "Ai4Sex Admin", label: email, algorithm: "SHA1", digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secret) });

  app.post("/admin-api/login", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = z.object({ email: z.string(), password: z.string(), totp: z.string().optional() }).parse(req.body);
    const a = await core.admin.login(body.email, body.password).catch(async (e) => {
      await core.audit(null, "admin.login_failed", undefined, null, { email: body.email.slice(0, 80) }, req.ip);
      throw e;
    });
    if (a.totpEnabled) {
      if (!body.totp) return reply.status(401).send({ error: "TOTP_REQUIRED" });
      if (totpFor(a.totpSecret!, a.email).validate({ token: body.totp, window: 1 }) === null) return reply.status(401).send({ error: "TOTP_INVALID" });
    }
    setAdminSession(reply, a.id, a.totpEnabled);
    await core.audit(a.id, "admin.login", undefined, null, null, req.ip);
    return { admin: { id: a.id, email: a.email, role: a.role, totpEnabled: a.totpEnabled }, require2fa: cfg.adminRequire2fa };
  });
  app.post("/admin-api/logout", async (_req, reply) => { reply.clearCookie("asid", { path: "/" }); return { ok: true }; });

  // 登录后(尚未开启两步验证时)也能访问的接口
  const adminLoose = async (req: FastifyRequest) => {
    const p = verify<{ aid: string; mfa: boolean }>(ADMIN_SECRET, req.cookies.asid);
    const a = p ? await core.admin.byId(p.aid) : null;
    if (!a) throw new AppError("UNAUTHORIZED", 401);
    return { a, mfa: !!p?.mfa };
  };
  app.get("/admin-api/me", async (req) => {
    const { a, mfa } = await adminLoose(req);
    return { admin: { id: a.id, email: a.email, role: a.role, totpEnabled: a.totpEnabled }, mfa, require2fa: cfg.adminRequire2fa };
  });
  app.post("/admin-api/totp/setup", async (req) => {
    const { a } = await adminLoose(req);
    if (a.totpEnabled) throw new AppError("TOTP_ALREADY_ENABLED");
    const secret = new OTPAuth.Secret({ size: 20 }).base32;
    await core.admin.setTotp(a.id, secret, false);
    return { secret, otpauthUrl: totpFor(secret, a.email).toString() };
  });
  app.post("/admin-api/totp/enable", async (req, reply) => {
    const { a } = await adminLoose(req);
    const body = z.object({ code: z.string() }).parse(req.body);
    if (!a.totpSecret || totpFor(a.totpSecret, a.email).validate({ token: body.code, window: 1 }) === null) throw new AppError("TOTP_INVALID");
    await core.admin.setTotp(a.id, a.totpSecret, true);
    setAdminSession(reply, a.id, true);
    await core.audit(a.id, "admin.totp_enable", { type: "admin", id: a.id }, null, null, req.ip);
    return { ok: true };
  });

  const A = requireAdmin();
  app.get("/admin-api/dashboard", async (req) => {
    await A(req);
    const ch = z.object({ channel: z.enum(["all", "web", "telegram"]).default("all") }).parse(req.query).channel;
    return core.admin.dashboard(ch);
  });
  app.get("/admin-api/users", async (req) => {
    await requireAdmin(["ops", "support", "finance", "viewer"])(req);
    const q = z.object({ search: z.string().optional(), source: z.string().optional(), status: z.string().optional(), page: z.coerce.number().optional() }).parse(req.query);
    return core.admin.listUsers(q);
  });
  app.get("/admin-api/users/:id", async (req) => {
    await requireAdmin(["ops", "support", "finance", "viewer"])(req);
    return { ...(await core.admin.userDetail((req.params as any).id)), memory: await core.settings.get("companion_memory") };
  });
  app.post("/admin-api/users/:id/status", async (req) => {
    const a = await requireAdmin(["ops", "support"])(req);
    const body = z.object({ status: z.enum(["active", "banned"]) }).parse(req.body);
    await core.admin.setUserStatus(a.id, (req.params as any).id, body.status, req.ip);
    return { ok: true };
  });
  app.post("/admin-api/users/:id/credits", async (req) => {
    const a = await requireAdmin(["finance"])(req);
    const body = z.object({ delta: z.number().int().refine((n) => n !== 0), bucket: z.enum(["purchased", "reward"]), reason: z.string().min(2), requestId: z.string().min(8) }).parse(req.body);
    return { balance: await core.admin.adjustCredits(a.id, (req.params as any).id, body.delta, body.bucket, body.reason, `admin:${body.requestId}`, req.ip) };
  });
  app.get("/admin-api/orders", async (req) => {
    await requireAdmin(["finance", "ops", "support", "viewer"])(req);
    const q = z.object({ status: z.string().optional(), provider: z.string().optional(), channel: z.string().optional(), page: z.coerce.number().optional() }).parse(req.query);
    return core.admin.listOrders(q);
  });

  const i18nMap = z.record(z.string(), z.string());
  const charBody = z.object({
    slug: z.string(), name: z.string().min(1), persona: z.string().min(10), tagline: i18nMap.default({}), greeting: i18nMap.default({}),
    imagePrompt: z.string().default(""), avatarUrl: z.string().default(""), tags: z.array(z.string()).default([]), isActive: z.boolean().default(true), sort: z.number().int().default(0),
    categoryIds: z.array(z.string().uuid()).max(20).default([]), age: z.number().int().min(0).max(99).default(0),
    personality: z.string().max(2000).default(""), knowledge: z.string().max(8000).default(""), featured: z.boolean().default(false),
    voiceId: z.string().max(80).default(""),
  });
  const catBody = z.object({ slug: z.string(), name: i18nMap, icon: z.string().max(16).default(""), sort: z.number().int().default(0), isActive: z.boolean().default(true), hiddenCountries: z.array(z.string()).max(250).default([]) });
  app.get("/admin-api/character-categories", async (req) => { await A(req); return { categories: await core.admin.listCategories() }; });
  app.post("/admin-api/character-categories", async (req) => { const a = await requireAdmin(["ops"])(req); return { category: await core.admin.saveCategory(a.id, catBody.parse(req.body), undefined, req.ip) }; });
  app.put("/admin-api/character-categories/:id", async (req) => { const a = await requireAdmin(["ops"])(req); return { category: await core.admin.saveCategory(a.id, catBody.parse(req.body), (req.params as any).id, req.ip) }; });
  app.delete("/admin-api/character-categories/:id", async (req) => { const a = await requireAdmin(["ops"])(req); return core.admin.deleteCategory(a.id, (req.params as any).id, req.ip); });
  // 后台上传图片(角色头像等):浏览器把图片读成 data URL 发过来,存到媒体目录,返回地址
  app.post("/admin-api/upload-image", { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    await requireAdmin(["ops"])(req);
    const { dataUrl } = z.object({ dataUrl: z.string().max(8 * 1024 * 1024) }).parse(req.body);
    const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!m) throw new AppError("UNSUPPORTED_IMAGE");
    const buf = Buffer.from(m[2]!, "base64");
    if (buf.length > 5 * 1024 * 1024) throw new AppError("IMAGE_TOO_LARGE");
    const okMagic = (buf[0] === 0x89 && buf[1] === 0x50) || (buf[0] === 0xff && buf[1] === 0xd8) || buf.subarray(8, 12).toString() === "WEBP";
    if (!okMagic) throw new AppError("UNSUPPORTED_IMAGE");
    return { url: (await core.saveMedia(buf, m[1]!)).url };
  });
  app.get("/admin-api/characters", async (req) => { await A(req); return { characters: await core.admin.listCharacters() }; });
  app.post("/admin-api/characters", async (req) => { const a = await requireAdmin(["ops"])(req); return { character: await core.admin.saveCharacter(a.id, charBody.parse(req.body), undefined, req.ip) }; });
  app.put("/admin-api/characters/:id", async (req) => { const a = await requireAdmin(["ops"])(req); return { character: await core.admin.saveCharacter(a.id, charBody.parse(req.body), (req.params as any).id, req.ip) }; });

  // 角色形象图:每次调用生成一张(接了真实上游就会花钱)。正式环境没接上游时拒绝,免得把占位图换到线上
  const portraitLimit = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } };
  const portraitsOn = !cfg.production || core.admin.portraitLive;
  const portraitReady = () => { if (!portraitsOn) throw new AppError("PORTRAIT_NOT_CONFIGURED", 503); };
  app.get("/admin-api/portraits/status", async (req) => { await A(req); return { ...(await core.admin.portraitStatus()), ready: portraitsOn }; });
  app.post("/admin-api/portraits", portraitLimit, async (req) => {
    await requireAdmin(["ops"])(req);
    const body = z.object({ imagePrompt: z.string().max(1000), age: z.number().int().min(0).max(99) }).parse(req.body);
    portraitReady();
    return core.admin.previewPortrait(body);
  });
  app.post("/admin-api/characters/:id/portrait", portraitLimit, async (req) => {
    const a = await requireAdmin(["ops"])(req);
    portraitReady();
    return { character: await core.admin.generatePortrait(a.id, (req.params as any).id, req.ip) };
  });

  const pkgBody = z.object({ name: z.string().min(1), priceUsdCents: z.number().int().positive(), credits: z.number().int().min(0),
    tierGrant: z.enum(["silver", "gold", "diamond"]).nullable().optional(), tierDays: z.number().int().min(0).default(0), bonusCredits: z.number().int().min(0).default(0), starsPrice: z.number().int().min(0).default(0), isActive: z.boolean().default(true), sort: z.number().int().default(0) });
  app.get("/admin-api/packages", async (req) => { await A(req); return { packages: await core.admin.listPackages() }; });
  app.post("/admin-api/packages", async (req) => { const a = await requireAdmin(["finance"])(req); return { package: await core.admin.savePackage(a.id, pkgBody.parse(req.body), undefined, req.ip) }; });
  app.put("/admin-api/packages/:id", async (req) => { const a = await requireAdmin(["finance"])(req); return { package: await core.admin.savePackage(a.id, pkgBody.parse(req.body), (req.params as any).id, req.ip) }; });

  const annBody = z.object({
    type: z.enum(["maintenance", "event", "feature", "policy"]), title: i18nMap, body: i18nMap.default({}),
    placements: z.array(z.enum(["web_banner", "web_popup", "web_inbox", "telegram"])).min(1),
    audience: z.object({ locales: z.array(z.string()).optional(), countries: z.array(z.string()).optional(), segment: z.enum(["all", "free", "paying"]).optional() }).default({}),
    requireAck: z.boolean().default(false), pinned: z.boolean().default(false), startsAt: z.string().nullable().optional(), endsAt: z.string().nullable().optional(),
  });
  app.get("/admin-api/announcements", async (req) => { await A(req); return { announcements: await core.admin.listAnnouncements() }; });
  app.post("/admin-api/announcements", async (req) => { const a = await requireAdmin(["ops"])(req); return { announcement: await core.admin.saveAnnouncement(a.id, annBody.parse(req.body), undefined, req.ip) }; });
  app.put("/admin-api/announcements/:id", async (req) => { const a = await requireAdmin(["ops"])(req); return { announcement: await core.admin.saveAnnouncement(a.id, annBody.parse(req.body), (req.params as any).id, req.ip) }; });
  app.post("/admin-api/announcements/:id/end", async (req) => { const a = await requireAdmin(["ops"])(req); await core.admin.endAnnouncement(a.id, (req.params as any).id, req.ip); return { ok: true }; });

  app.post("/admin-api/orders/:id/refund", async (req) => {
    const a = await requireAdmin(["finance"])(req);
    const body = z.object({ reason: z.string().min(2) }).parse(req.body);
    return core.billing.refundOrder(a.id, (req.params as any).id, body.reason, req.ip);
  });

  // ----- 推广联盟 -----
  const AFF = requireAdmin(["ops", "finance", "support", "viewer"]);
  app.get("/admin-api/affiliates", async (req) => {
    await AFF(req);
    const q = z.object({ search: z.string().optional(), star: z.coerce.number().optional(), onlyPromoters: z.coerce.boolean().optional(), page: z.coerce.number().optional() }).parse(req.query);
    return core.admin.listAffiliates(q);
  });
  app.get("/admin-api/affiliates/overview", async (req) => { await AFF(req); return core.admin.affiliateOverview(); });
  app.get("/admin-api/affiliates/ranking", async (req) => { await AFF(req); return core.admin.ranking(Number((req.query as any).days ?? 30)); });
  app.get("/admin-api/affiliates/agents", async (req) => { await AFF(req); return { agents: await core.admin.listAgents() }; });
  app.post("/admin-api/affiliates/agents", async (req) => {
    const a = await requireAdmin(["ops"])(req);
    const body = z.object({ query: z.string().min(2), l1Pct: z.number().min(0).max(35).nullable(), note: z.string().default("") }).parse(req.body);
    const uid = await core.admin.agentByEmailOrCode(body.query);
    await core.admin.setAgent(a.id, uid, body.l1Pct === null ? null : Math.round(body.l1Pct * 100), body.note, req.ip);
    return { ok: true };
  });
  app.post("/admin-api/affiliates/rate-stars", async (req) => { const a = await requireAdmin(["ops"])(req); return core.admin.rateStars(a.id, req.ip); });
  app.get("/admin-api/affiliates/:id", async (req) => { await AFF(req); return core.admin.affiliateDetail((req.params as any).id); });
  app.post("/admin-api/affiliates/:id/status", async (req) => {
    const a = await requireAdmin(["ops", "finance"])(req);
    const body = z.object({ status: z.enum(["active", "frozen"]), reason: z.string().min(2) }).parse(req.body);
    await core.admin.setAffiliateStatus(a.id, (req.params as any).id, body.status, body.reason, req.ip);
    return { ok: true };
  });
  app.get("/admin-api/withdrawals", async (req) => {
    await requireAdmin(["finance", "viewer"])(req);
    return { withdrawals: await core.admin.listWithdrawals((req.query as any).status || undefined) };
  });
  app.post("/admin-api/withdrawals/:id/review", async (req) => {
    const a = await requireAdmin(["finance"])(req);
    const body = z.object({ decision: z.enum(["paid", "rejected"]), note: z.string().default(""), txHash: z.string().optional() }).parse(req.body);
    return { withdrawal: await core.admin.reviewWithdrawal(a.id, (req.params as any).id, body.decision, body.note, body.txHash, req.ip) };
  });

  // ----- 管理员账号与登录日志(仅超级管理员)-----
  app.get("/admin-api/admins", async (req) => { await requireAdmin([])(req); return { admins: await core.admin.listAdmins() }; });
  app.post("/admin-api/admins", async (req) => {
    const a = await requireAdmin([])(req);
    const body = z.object({ email: z.string().email(), password: z.string(), role: z.enum(["super", "ops", "finance", "support", "viewer"]) }).parse(req.body);
    const n = await core.admin.createAdmin(a.id, body.email, body.password, body.role, req.ip);
    return { admin: { id: n.id, email: n.email, role: n.role } };
  });
  app.put("/admin-api/admins/:id", async (req) => {
    const a = await requireAdmin([])(req);
    const body = z.object({ role: z.enum(["super", "ops", "finance", "support", "viewer"]).optional(), password: z.string().optional(), resetTotp: z.boolean().optional() }).parse(req.body);
    await core.admin.updateAdmin(a.id, (req.params as any).id, body, req.ip);
    return { ok: true };
  });
  app.get("/admin-api/login-logs", async (req) => { await requireAdmin([])(req); return { logs: await core.admin.loginLogs() }; });

  // ----- 角色画布(后台)-----
  const optBody = z.object({
    category: z.enum(["gender", "age", "ethnicity", "skin", "hair_style", "hair_color", "face", "body", "outfit", "era", "scene", "action_single", "action_group"]),
    key: z.string(), labels: z.record(z.string(), z.string()), prompt: z.string().min(2), minTier: z.string().default("free"),
    ethnicities: z.array(z.string()).default([]), sort: z.number().int().default(0), isActive: z.boolean().default(true),
  });
  app.get("/admin-api/canvas/options", async (req) => { await A(req); return { options: await core.canvas.adminOptions() }; });
  app.post("/admin-api/canvas/options", async (req) => {
    const a = await requireAdmin(["ops"])(req);
    const o = await core.canvas.saveOption(optBody.parse(req.body));
    await core.audit(a.id, "canvas.option_create", { type: "canvas_option", id: o!.id }, null, o, req.ip);
    return { option: o };
  });
  app.put("/admin-api/canvas/options/:id", async (req) => {
    const a = await requireAdmin(["ops"])(req);
    const o = await core.canvas.saveOption(optBody.parse(req.body), (req.params as any).id);
    await core.audit(a.id, "canvas.option_update", { type: "canvas_option", id: (req.params as any).id }, null, o, req.ip);
    return { option: o };
  });
  app.get("/admin-api/canvas/creations", async (req) => {
    await A(req);
    const q = z.object({ status: z.string().optional(), kind: z.string().optional(), page: z.coerce.number().optional() }).parse(req.query);
    return { creations: await core.canvas.adminCreations(q), stats: await core.canvas.adminStats() };
  });

  // ----- 知音 Attune(后台)-----
  const AT = requireAdmin(["ops", "finance", "support", "viewer"]);
  const ATW = requireAdmin(["ops"]);
  // 后台:进入知音管理后台(以管理员身份单点登录)
  app.get("/admin-api/attune/sso", async (req, reply) => {
    const a = await AT(req);
    const to = safeTo((req.query as any).to, "/admin");
    const token = signToken({ aid: a.id, role: "admin", name: a.email.split("@")[0], lang: "zh" }, (await attuneLink.current()).secret);
    await core.audit(a.id, "attune.embed_sso", { type: "attune", id: "embed" }, null, { to }, req.ip);
    return reply.redirect(`${await attunePublic()}/api/bridge/sso?t=${encodeURIComponent(token)}&to=${encodeURIComponent(to)}`);
  });
  app.get("/admin-api/attune/embed-status", async (req) => {
    await AT(req);
    liveCache.at = 0;
    const live = await attuneLiveRooms();
    return { online: live.ok, liveRooms: live.rooms.length, publicUrl: await attunePublic(), internalUrl: (await attuneLink.current()).internalUrl, settings: await core.attuneBridge.cfg() };
  });
  // 连接设置(地址 + 共享密钥):密钥只写不读,只有超级管理员能改和测试
  app.get("/admin-api/attune/link", async (req) => { await AT(req); return attuneLink.view(); });
  app.put("/admin-api/attune/link", async (req) => {
    const a = await requireAdmin([])(req);
    const b = z.object({ internalUrl: z.string().trim().max(200), secret: z.string().trim().min(32).max(200).nullable().optional() }).parse(req.body);
    const before = await attuneLink.view();
    await attuneLink.save(b).catch(bridgeErr);
    liveCache.at = 0;
    const after = await attuneLink.view();
    await core.audit(a.id, "attune.link_update", { type: "attune", id: "link" }, before, { ...after, secretChanged: b.secret !== undefined }, req.ip);
    return after;
  });
  app.post("/admin-api/attune/link/test", async (req) => { await requireAdmin([])(req); return attuneLink.test(); });
  app.get("/admin-api/attune/overview", async (req) => { await AT(req); return { ...(await core.attune.overview()), render: await core.render.adminStats() }; });
  app.get("/admin-api/attune/hosts/:id/renders", async (req) => { await AT(req); return core.attune.renders((req.params as any).id); });
  app.post("/admin-api/attune/hosts/:id/rerender", async (req) => {
    const a = await ATW(req);
    const id = (req.params as any).id;
    const force = !!(req.body as any)?.force;
    const r = await core.attune.rerender(id, { force });
    await core.audit(a.id, "attune.host_rerender", { type: "attune_host", id }, null, { force }, req.ip);
    return r;
  });
  app.get("/admin-api/attune/hosts", async (req) => {
    await AT(req);
    const kind = (req.query as any).kind === "user" ? "user" : "official";
    return { hosts: await core.attune.adminHosts(kind) };
  });
  app.post("/admin-api/attune/hosts", async (req) => {
    const a = await ATW(req);
    const h = await core.attune.adminSaveHost(hostBody.parse(req.body));
    await core.audit(a.id, "attune.host_create", { type: "attune_host", id: h.id }, null, { name: h.name }, req.ip);
    return { host: h };
  });
  app.put("/admin-api/attune/hosts/:id", async (req) => {
    const a = await ATW(req);
    const h = await core.attune.adminSaveHost(hostBody.parse(req.body), (req.params as any).id);
    await core.audit(a.id, "attune.host_update", { type: "attune_host", id: h.id }, null, { name: h.name }, req.ip);
    return { host: h };
  });
  app.post("/admin-api/attune/hosts/:id/:op", async (req) => {
    const a = await ATW(req);
    const { id, op } = req.params as any;
    if (op === "live") await core.attune.goLive(null, id);
    else if (op === "stop") await core.attune.stopLive(id, "admin");
    else if (op === "ban" || op === "unban") await core.attune.adminBanHost(id, op === "ban");
    else throw new AppError("NOT_FOUND", 404);
    await core.audit(a.id, `attune.host_${op}`, { type: "attune_host", id }, null, null, req.ip);
    return { ok: true };
  });
  app.get("/admin-api/attune/libraries", async (req) => { await AT(req); return { ...(await core.attune.libraries()), voices: (await core.settings.get("render")).voices }; });
  app.put("/admin-api/attune/actions/:key", async (req) => {
    const a = await ATW(req);
    const b = z.object({ labels: z.record(z.string(), z.string()), anim: z.string(), videoUrl: z.string().nullable().optional(), isActive: z.boolean().default(true), sort: z.number().int().default(0) }).parse(req.body);
    await core.attune.saveAction({ key: (req.params as any).key, ...b });
    await core.audit(a.id, "attune.action_save", { type: "attune_action", id: (req.params as any).key }, null, b, req.ip);
    return { ok: true };
  });
  app.put("/admin-api/attune/scenes/:key", async (req) => {
    const a = await ATW(req);
    const b = z.object({ labels: z.record(z.string(), z.string()), imageUrl: z.string().min(1), isActive: z.boolean().default(true), sort: z.number().int().default(0) }).parse(req.body);
    await core.attune.saveScene({ key: (req.params as any).key, ...b });
    await core.audit(a.id, "attune.scene_save", { type: "attune_scene", id: (req.params as any).key }, null, b, req.ip);
    return { ok: true };
  });
  const giftBody = z.object({ labels: z.record(z.string(), z.string()), emoji: z.string().min(1).max(8), credits: z.number().int().positive(), animation: z.enum(["pop", "rain", "fullscreen"]), isActive: z.boolean().default(true), sort: z.number().int().default(0) });
  app.post("/admin-api/attune/gifts", async (req) => { const a = await ATW(req); const g = await core.attune.saveGift(giftBody.parse(req.body)); await core.audit(a.id, "attune.gift_create", { type: "attune_gift", id: g!.id }, null, g, req.ip); return { gift: g }; });
  app.put("/admin-api/attune/gifts/:id", async (req) => { const a = await ATW(req); const g = await core.attune.saveGift(giftBody.parse(req.body), (req.params as any).id); await core.audit(a.id, "attune.gift_update", { type: "attune_gift", id: (req.params as any).id }, null, g, req.ip); return { gift: g }; });
  app.get("/admin-api/attune/sessions", async (req) => { await AT(req); return { sessions: await core.attune.sessions() }; });
  app.get("/admin-api/attune/limits", async (req) => { await AT(req); return { limits: await core.attune.creatorLimits() }; });
  app.post("/admin-api/attune/limits", async (req) => {
    const a = await ATW(req);
    const b = z.object({ query: z.string().min(2), maxHosts: z.number().int().min(0).max(100).nullable(), note: z.string().default("") }).parse(req.body);
    const [u] = await core.db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, b.query.trim().toLowerCase()));
    if (!u) throw new AppError("NOT_FOUND", 404);
    await core.attune.setCreatorLimit(u.id, b.maxHosts, b.note);
    await core.audit(a.id, "attune.creator_limit", { type: "user", id: u.id }, null, b, req.ip);
    return { ok: true };
  });

  const settingKeys = z.enum(["credits", "prices", "signup_bonus", "region", "disclaimer_version", "payments", "telegram", "affiliate", "canvas", "attune", "render", "attune_embed", "companion_media", "auth", "companion_memory", "companion_intimacy", "ai_models"]);
  app.get("/admin-api/ai-models", async (req) => { await A(req); return core.aiModels.status(); });
  app.get("/admin-api/companion-media/status", async (req) => { await A(req); const own = await core.canvas.imageModels(); return { live: !!cfg.mediaLive, stt: cfg.sttName ?? "mock", ...(own.length ? { imageModels: own } : {}) }; });
  // 角色互动记忆:设置 + 统计;客服手动清零
  app.get("/admin-api/companion-memory", async (req) => {
    await A(req);
    return { settings: await core.settings.get("companion_memory"), intimacy: await core.settings.get("companion_intimacy"), stats: await core.chat.memoryStats() };
  });
  app.post("/admin-api/users/:id/memory-reset", async (req) => {
    const a = await requireAdmin(["ops", "support"])(req);
    const uid = z.string().uuid().parse((req.params as any).id);
    const body = z.object({ characterId: z.string().uuid(), reason: z.string().min(2).max(200) }).parse(req.body);
    const r = await core.chat.adminResetMemory(uid, body.characterId);
    await core.audit(a.id, "user.memory_reset", { type: "user", id: uid }, null, { characterId: body.characterId, reason: body.reason }, req.ip);
    return r;
  });
  // 登录与注册:接入状态(Google / 人机验证 / 邮件)
  app.get("/admin-api/auth/status", async (req) => {
    await A(req);
    const c = cfg.captcha ?? (cfg.production && !cfg.demo ? missingCaptcha : mockCaptcha);
    return {
      settings: await core.settings.get("auth"),
      google: { configured: !!(cfg.google?.clientId && cfg.google.clientSecret), mock: !(cfg.google?.clientId && cfg.google.clientSecret) && !cfg.production, redirectUri: `${(cfg.webUrl ?? "http://localhost:3000").replace(/\/$/, "")}/api/auth/google/callback` },
      captcha: { provider: c.name, live: c.name === "turnstile" },
      mailer: { provider: core.mailer.name, live: core.mailer.name !== "mock" },
      production: cfg.production,
    };
  });
  // 收款设置:钱最终打到哪个地址。只有超级管理员能改,改之前要再输一次登录密码
  app.get("/admin-api/payout", async (req) => {
    await requireAdmin(["finance"])(req);
    const c = core.payments.crypto;
    return { mode: cfg.paymentMode, ready: !!c?.ready, sandbox: !!c?.sandbox, payout: await core.settings.get("crypto_payout"), options: PAY_COINS };
  });
  app.put("/admin-api/payout", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const a = await requireAdmin([])(req);
    const { password, ...value } = z.object({
      trc20: z.string().trim().max(60), bep20: z.string().trim().max(60),
      coins: z.object({ usdttrc20: z.boolean(), usdtbsc: z.boolean(), usdcbsc: z.boolean() }), password: z.string().max(200),
    }).parse(req.body);
    await core.admin.login(a.email, password).catch(async () => {
      await core.audit(a.id, "payout.password_failed", undefined, null, null, req.ip);
      throw new AppError("WRONG_PASSWORD", 403);
    });
    for (const network of ["trc20", "bep20"] as const) {
      const problem = value[network] && payoutAddressProblem(network, value[network]);
      if (problem) throw new AppError(problem, 400, { network });
    }
    await core.admin.saveSetting(a.id, "crypto_payout", value, req.ip);
    return { ok: true };
  });
  app.post("/admin-api/payout/check", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    await requireAdmin([])(req);
    const c = core.payments.crypto;
    if (!c?.ready) throw new AppError("PAYMENT_NOT_CONFIGURED", 409);
    return { coins: await c.coins().catch((e) => { req.log.error({ err: (e as Error).message }, "payout check failed"); throw new AppError("PAYMENT_UNAVAILABLE", 502); }) };
  });

  app.get("/admin-api/settings", async (req) => { await A(req); return { settings: await core.admin.getSettings(), telegramBot: cfg.telegramBotUsername?.() ?? null }; });
  app.put("/admin-api/settings/:key", async (req) => {
    const a = await requireAdmin([])(req); // 仅超级管理员
    const key = settingKeys.parse((req.params as any).key);
    let value = (req.body as any).value;
    if (key === "affiliate") {
      const bp = z.number().int().min(0).max(3500);
      const scheme = z.enum(["A", "B", "off"]);
      value = z.object({
        scheme, countryOverrides: z.record(z.string().length(2), scheme), capBp: bp,
        l1Bp: bp, l2Bp: bp, l3Bp: bp, l1MinPaidCents: z.number().int().min(0), l3MinPaidCents: z.number().int().min(0),
        unqualifiedCreditPct: z.number().min(0).max(35),
        stars: z.array(z.object({ star: z.number().int().min(1).max(9), teamCents: z.number().int().min(0), effectiveDirects: z.number().int().min(0), bp })),
        peerBp: bp, teamWindowDays: z.number().int().min(1).max(365), bigLegCapPct: z.number().min(1).max(100), activeWindowDays: z.number().int().min(1).max(365),
        bL1Bp: bp, bL2CreditPct: z.number().min(0).max(35), bL3CreditPct: z.number().min(0).max(35),
        inviteeFirstTopupBonusPct: z.number().min(0).max(100), freezeDays: z.number().int().min(0).max(90),
        convertBonusPct: z.number().min(0).max(100),
        withdrawMinCents: z.number().int().min(100), withdrawFeePct: z.record(z.string(), z.number().min(0).max(100)),
        addressCooldownHours: z.number().min(0), channelFactor: z.record(z.string(), z.number().min(0).max(1)),
      }).parse(value);
      // 硬规则:每笔充值合计拨付不得超过 35%(服务器计算时也会再强制一次)
      if (value.capBp > 3500) throw new AppError("CAP_OVER_35");
    }
    const nonneg = z.number().int().min(0);
    if (key === "credits") value = z.object({ perUsd: z.number().int().min(1).max(10000), affiliateCreditValidDays: z.number().int().min(1), convertBonusValidDays: z.number().int().min(1), inviteeBonusValidDays: z.number().int().min(1), adminGrantValidDays: z.number().int().min(1) }).parse(value);
    if (key === "prices") value = z.object({ chat_message: nonneg, photo: nonneg }).parse(value);
    if (key === "companion_media") {
      const slug = z.string().regex(/^[a-z0-9.-]{2,40}$/);
      const endpoint = z.string().regex(/^[A-Za-z0-9._/-]{3,120}$/);
      value = z.object({
        voice: z.object({
          enabled: z.boolean(), inputCredits: nonneg, replyCredits: nonneg, maxInputSeconds: z.number().int().min(5).max(300), autoVoiceReplyToVoice: z.boolean(),
          supportedLanguages: z.array(z.string().regex(/^[a-z]{2,3}$/)).min(1).max(30), unintelligibleText: z.string().min(10).max(500), refundUnintelligible: z.boolean(),
        }),
        imageModels: z.array(z.object({ key: slug, label: z.string().min(1).max(60), provider: z.enum(["fal"]), endpoint, imageField: z.enum(["image_urls", "image_url"]), credits: nonneg, enabled: z.boolean(), note: z.string().max(200).optional() })).max(20),
        videoModels: z.array(z.object({ key: slug, label: z.string().min(1).max(60), provider: z.enum(["fal"]), endpoint, imageField: z.enum(["image_url", "start_image_url", "first_frame_image_url", "image_urls"]), durationType: z.enum(["number", "string"]), creditsPerSec: z.number().min(0).max(1000), maxSeconds: z.number().int().min(1).max(60), enabled: z.boolean(), note: z.string().max(200).optional() })).max(20),
        videoDurations: z.array(z.number().int().min(1).max(60)).min(1).max(10), videoConcurrency: z.number().int().min(1).max(20), videoTimeoutMinutes: z.number().int().min(1).max(120),
      }).parse(value);
      const keys = [...value.imageModels.map((m: any) => m.key), ...value.videoModels.map((m: any) => `v:${m.key}`)];
      if (new Set(keys).size !== keys.length) throw new AppError("DUPLICATE_MODEL_KEY");
    }
    if (key === "ai_models") {
      const keys = z.array(z.string().max(80)).max(20);
      value = core.aiModels.check(z.object({ chat: keys, image: keys }).parse(value));
    }
    if (key === "companion_intimacy") {
      const L = ["en", "zh-CN", "zh-TW", "es", "ja", "ko", "ar", "hi"] as const;
      value = z.object({
        enabled: z.boolean(),
        points: z.object({ text: z.number().int().min(0).max(100), voice: z.number().int().min(0).max(100), photo: z.number().int().min(0).max(100), videoPer5s: z.number().int().min(0).max(100) }),
        dailyCap: z.number().int().min(1).max(10000), decayPctPerDay: z.number().min(0).max(100),
        levels: z.array(z.object({
          min: z.number().int().min(0).max(1_000_000), emoji: z.string().max(8),
          name: z.object(Object.fromEntries(L.map((l) => [l, z.string().trim().min(1).max(30)])) as Record<(typeof L)[number], z.ZodString>),
          attitude: z.string().max(1000),
        })).min(2).max(10),
      }).parse(value);
      const mins = value.levels.map((l: { min: number }) => l.min);
      if (mins[0] !== 0) throw new AppError("INTIMACY_FIRST_LEVEL_ZERO"); // 第一级必须从 0 开始
      if (mins.some((m: number, i: number) => i > 0 && m <= mins[i - 1]!)) throw new AppError("INTIMACY_LEVELS_ORDER"); // 门槛必须一级比一级高
    }
    if (key === "companion_memory") {
      value = z.object({
        enabled: z.boolean(), retentionDays: z.number().int().min(1).max(365),
        remindHoursBefore: z.number().int().min(0).max(168), archiveDays: z.number().int().min(0).max(365),
      }).parse(value);
      if (value.remindHoursBefore >= value.retentionDays * 24) throw new AppError("REMIND_TOO_EARLY"); // 提醒时间必须短于保留期
    }
    if (key === "auth") {
      value = z.object({
        googleEnabled: z.boolean(), emailEnabled: z.boolean(), captchaOnRegister: z.boolean(), captchaOnLogin: z.boolean(), captchaOnReset: z.boolean().default(true),
        codeTtlMinutes: z.number().int().min(3).max(60), resendSeconds: z.number().int().min(30).max(600),
        maxCodesPerHour: z.number().int().min(1).max(20), maxAttempts: z.number().int().min(3).max(10),
      }).parse(value);
      if (!value.googleEnabled && !value.emailEnabled) throw new AppError("AUTH_ALL_DISABLED"); // 至少保留一种注册登录方式
    }
    if (key === "signup_bonus") value = z.object({ credits: nonneg, validDays: z.number().int().min(1) }).parse(value);
    if (key === "payments") value = z.object({ underpay_tolerance_pct: z.number().min(0).max(10), package_bonus_valid_days: z.number().int().min(1) }).parse(value);
    if (key === "attune") {
      const wd = z.object({ minUsdCents: z.number().int().min(100), feeUsdCents: z.number().int().min(0) });
      value = z.object({
        enabled: z.boolean(), creatorMinTier: z.string(), maxHostsPerUser: z.number().int().min(0).max(100), creationFeeCredits: z.number().int().min(0),
        pricePerHourUsdCents: z.number().int().min(0), billingUnitMinutes: z.number().int().min(1).max(60),
        platformFeePct: z.number().min(0).max(100), coinCreditValue: z.number().min(0.01).max(10), coinFreezeDays: z.number().int().min(0).max(90),
        coinWithdraw: z.object({ bep20: wd, trc20: wd }), questionPriceCredits: z.number().int().min(0), giftsPurchasedOnly: z.boolean().default(true), userMsgCooldownSec: z.number().int().min(0).max(600),
        maxReplyChars: z.number().int().min(20).max(1000), userKnowledgeMaxChars: z.number().int().min(0).max(100000), userScriptMaxLines: z.number().int().min(1).max(500),
        lowBalanceWarnUnits: z.number().int().min(0).max(100), maxConcurrentUserLive: z.number().int().min(0).max(10000),
      }).parse(value);
    }
    if (key === "attune_embed") {
      const tierKeys = ["off", ...(await core.settings.get("canvas")).tiers.map((t) => t.key)] as [string, ...string[]];
      value = z.object({
        engine: z.enum(["embedded", "builtin"]), publicUrl: z.string().max(200).refine((v) => !v || /^https?:\/\/[^\s]+$/.test(v), "INVALID_URL"),
        features: z.object({ live: z.enum(tierKeys), create: z.enum(tierKeys), director: z.enum(tierKeys), output: z.enum(tierKeys), widget: z.enum(tierKeys) }),
        autoConfirmHours: z.number().min(0.5).max(168),
      }).parse(value);
    }
    if (key === "render") {
      value = z.object({
        enabled: z.boolean(), replyTts: z.boolean(), defaultUserMode: z.enum(["browser", "tts", "video"]), allowUserVideo: z.boolean(),
        ttsCreditsPer100Chars: z.number().min(0).max(1000), videoCreditsPerSec: z.number().min(0).max(1000),
        maxVideoSegmentSec: z.number().int().min(3).max(120), concurrency: z.number().int().min(1).max(20), timeoutMinutes: z.number().int().min(1).max(120),
        voices: z.array(z.object({ id: z.string().min(1).max(80), label: z.string().min(1).max(60), gender: z.string().max(20).default("female"), langs: z.string().max(40).default("") })).max(200),
      }).parse(value);
    }
    if (key === "canvas") {
      const perSec = z.object({ "768p": z.number().min(0), "2k": z.number().min(0) });
      value = z.object({
        enabled: z.boolean(),
        prices: z.object({ singleImage: z.number().int().min(0), duoImage: z.number().int().min(0), companionCreateCredits: z.number().int().min(0).default(0), singleVideoPerSec: perSec, duoVideoPerSec: perSec, trioMultiplier: z.number().min(1).max(10), groupMultiplier: z.number().min(1).max(10) }),
        tiers: z.array(z.object({ key: z.string(), label: z.string(), minPaidCents: z.number().int().min(0), maxSeconds: z.number().int().min(1).max(60) })).min(1),
        durations: z.array(z.number().int().min(1).max(60)).min(1), resolution2kMinTier: z.string(),
        maxGroupSize: z.number().int().min(4).max(10), videoConcurrency: z.number().int().min(1).max(20), videoTimeoutMinutes: z.number().int().min(1).max(120),
      }).parse(value);
    }
    await core.admin.saveSetting(a.id, key, value, req.ip);
    return { ok: true };
  });
  app.get("/admin-api/audit-logs", async (req) => { await requireAdmin([])(req); return { logs: await core.admin.auditLogs(Number((req.query as any).page ?? 1)) }; });
  app.get("/admin-api/generations", async (req) => { await A(req); return { calls: await core.admin.generations(Number((req.query as any).page ?? 1)) }; });
  app.get("/admin-api/reconcile", async (req) => { await requireAdmin(["finance"])(req); return core.admin.reconcile(); });

  return app;
}
