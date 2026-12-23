import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, or, sql, count, isNotNull, type SQL } from "drizzle-orm";
import type { DB } from "./db/client.js";
import {
  admins, affiliateProfiles, affiliateLedger, commissions, withdrawals, ageConfirmations, announcementAcks, announcements, attuneHosts, auditLogs, canvasCreations, characters, characterCategories, conversations, emailCodes,
  creditPackages, holds, ledgerEntries, linkCodes, messages, orders, paymentEvents, providerCalls, users,
} from "./db/schema.js";
import { createLedger, InsufficientCreditsError } from "./ledger.js";
import { mockMediaRouter, mockStt, audioSeconds, type MediaRouter } from "./media-router.js";
import { mockMailer, verificationMail, resetMail, type Mailer } from "./auth-providers.js";
import { INVITE_CODE_RE } from "./affiliate.js";
import { createSettings } from "./settings.js";
import { createAffiliate, AffiliateError } from "./affiliate.js";
import { createCanvas } from "./canvas.js";
import { createAttune } from "./attune.js";
import { createRenderer } from "./attune-render.js";
import { createAttuneBridge } from "./attune-bridge.js";
import { mediaStoreFromEnv, type MediaStore } from "./media-store.js";
import { mockAvatarVideo, mockTts, type AvatarVideoProvider, type TtsProvider } from "./media-providers.js";
import { mockVideo, type VideoProvider } from "./providers.js";
import { ALL_OPEN, type ComingSoon } from "./coming-soon.js";
import { imageInOrder } from "./image-models.js";
import { createAiModels, inOrder } from "./ai-models.js";
import { ProviderError, type ChatProvider, type ImageProvider } from "./providers.js";
import { PaymentError, type OrderStatus, type PaymentProvider } from "./payments.js";
import { PAY_COINS } from "./pay-coins.js";
import { normalizeLocale, pick } from "./i18n.js";
import { cleanNickname, nicknameKey } from "./nickname.js";
import { PORTRAIT_DAILY_LIMIT, portraitPrompt } from "./portrait.js";
import { photoScene } from "./photo-prompt.js";

export class AppError extends Error {
  constructor(public code: string, public status = 400, public extra?: Record<string, unknown>) { super(code); }
}

// ---------- 密码 ----------
export function hashPassword(pw: string) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(pw, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}
export function verifyPassword(pw: string, stored: string | null | undefined) {
  if (!stored) return false;
  const [, salt, hash] = stored.split("$");
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(pw, salt, 64);
  const ref = Buffer.from(hash, "hex");
  return ref.length === test.length && crypto.timingSafeEqual(ref, test);
}

export interface CoreDeps {
  db: DB;
  chat: ChatProvider;
  image: ImageProvider;
  portrait?: ImageProvider; // 后台生成角色形象图(默认和 image 相同)
  video?: VideoProvider;
  payments: PaymentProvider;
  webUrl?: string; // 网站地址(付款页链接用)
  mediaDir: string;
  /** 远程媒体副本(Vercel Blob);不传时读环境变量 */
  mediaStore?: MediaStore;
  mediaBaseUrl: string; // 例如 /media
  tts?: TtsProvider;
  avatar?: AvatarVideoProvider;
  staticDir?: string; // /static/ 对应的本地目录(数字人形象图)
  renderLive?: { voice: boolean; video: boolean }; // 直播的语音 / 口型视频有没有接真实服务(默认当作有)
  comingSoon?: ComingSoon; // 对外显示「即将开放」的功能(默认全部可用)
  media?: MediaRouter; // 大众情人聊天的照片 / 视频 / 语音识别(默认模拟)
  mailer?: Mailer; // 发验证码邮件(默认模拟,存在内存发件箱)
}

const startOfDay = (d = new Date(), offsetDays = 0) => {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() + offsetDays);
  return x;
};

export function createCore(deps: CoreDeps) {
  const { db } = deps;
  const ledger = createLedger(db);
  const settings = createSettings(db);
  const portraits = deps.portrait ?? deps.image;
  const soon = deps.comingSoon ?? ALL_OPEN;
  const aiModels = createAiModels(settings, deps.chat, deps.image);
  const aiChat = aiModels.chat;
  const affiliate = createAffiliate(db, ledger, settings);
  const mediaStore: MediaStore = deps.mediaStore ?? mediaStoreFromEnv();
  const canvas = createCanvas(db, ledger, settings, {
    image: deps.image, video: deps.video ?? mockVideo, mediaDir: deps.mediaDir, comingSoon: soon,
    saveMedia: (data, mime) => saveMedia(data, mime), onConsumed: (uid) => affiliate.releaseForBuyer(uid),
    hydrate: (file) => mediaStore.hydrate(file),
  });
  /** /media/… 或 /static/… → 本地文件路径(防目录穿越) */
  const resolveLocal = (url: string) => {
    const clean = url.split("?")[0]!;
    if (clean.startsWith(`${deps.mediaBaseUrl}/`)) return path.join(deps.mediaDir, path.basename(clean));
    if (clean.startsWith("/static/") && deps.staticDir) { const p = path.resolve(deps.staticDir, clean.slice(8)); return p.startsWith(path.resolve(deps.staticDir)) ? p : null; }
    return null;
  };
  const render = createRenderer(db, ledger, settings, {
    tts: deps.tts ?? mockTts, avatar: deps.avatar ?? mockAvatarVideo, live: deps.renderLive, saveMedia: (data, mime) => saveMedia(data, mime), resolveLocal, hydrate: (file) => mediaStore.hydrate(file),
  });
  const attune = createAttune(db, ledger, settings, {
    render, chat: aiChat, userTier: (uid) => canvas.userTier(uid),
    tierRank: async (key) => (await settings.get("canvas")).tiers.findIndex((t) => t.key === key),
  });
  const ipHash = (ip?: string) => (ip ? crypto.createHash("sha256").update(ip).digest("hex").slice(0, 32) : null);
  fs.mkdirSync(deps.mediaDir, { recursive: true });

  async function saveMedia(data: Buffer, mime: string) {
    const ext = mime.startsWith("audio/") ? (mime.includes("webm") ? "webm" : mime.includes("ogg") ? "ogg" : mime.includes("mp4") || mime.includes("m4a") ? "m4a" : mime.includes("wav") ? "wav" : "mp3")
      : mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : mime.includes("mp4") ? "mp4" : mime.includes("mpeg") || mime.includes("mp3") ? "mp3" : mime.includes("wav") ? "wav" : "jpg";
    const name = `${crypto.randomUUID()}.${ext}`;
    const file = path.join(deps.mediaDir, name);
    fs.writeFileSync(file, data);
    await mediaStore.upload(name, data, mime);
    return { url: `${deps.mediaBaseUrl}/${name}`, file };
  }

  async function logProvider(requestId: string, feature: string, r: { provider: string; model: string; costUsdMicros?: number }, status: string, started: number, error?: string) {
    await db.insert(providerCalls).values({
      requestId, feature, provider: r.provider, model: r.model, status, costUsdMicros: r.costUsdMicros ?? 0,
      latencyMs: Date.now() - started, error,
    });
  }

  // ========== 地区与 18+ ==========
  const region = {
    async isBlocked(country?: string | null) {
      if (!country) return false;
      const r = await settings.get("region");
      return r.blocked.map((c) => c.toUpperCase()).includes(country.toUpperCase());
    },
  };

  const gate = {
    async record(input: { userId?: string; anonId?: string; channel: string; country?: string | null; ip?: string; userAgent?: string }) {
      const version = await settings.get("disclaimer_version");
      await db.insert(ageConfirmations).values({
        userId: input.userId, anonId: input.anonId, channel: input.channel, version,
        country: input.country ?? null,
        ipHash: ipHash(input.ip),
        userAgent: input.userAgent?.slice(0, 300),
      });
      if (input.userId) {
        await db.update(users).set({ ageConfirmedAt: new Date(), disclaimerVersion: version }).where(eq(users.id, input.userId));
      }
      return version;
    },
    async needsConfirm(user: { ageConfirmedAt: Date | null; disclaimerVersion: string | null }) {
      const version = await settings.get("disclaimer_version");
      return !user.ageConfirmedAt || user.disclaimerVersion !== version;
    },
  };

  // ========== 用户 ==========
  async function grantSignupBonus(userId: string) {
    const b = await settings.get("signup_bonus");
    if (b.credits > 0) await ledger.grantReward(userId, b.credits, `signup:${userId}`, "signup_bonus", b.validDays);
  }
  /**
   * 第一次确认邮箱是本人的(填对验证码 / 用邮件重设密码 / 用同邮箱的 Google 登录):记下验证时间,并发注册赠送。
   * 两件事在同一个事务里,要么都成要么都不成;以前已经验证过的账号只改 set 里的内容,不会再送。
   */
  async function confirmEmail(userId: string, email: string, set: Partial<typeof users.$inferInsert>, opts: { endSessions?: boolean } = {}) {
    const b = await settings.get("signup_bonus"); // 事务外先读好:PGlite 只有一个连接,事务里再用外面的 db 会卡住
    return uniqueGuard(() => db.transaction(async (tx) => {
      const [before] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
      if (!before || before.email !== email) return undefined;
      const [u] = await tx.update(users).set({ ...set, emailVerifiedAt: before.emailVerifiedAt ?? new Date(), ...(opts.endSessions ? { sessionEpoch: before.sessionEpoch + 1 } : {}) }).where(eq(users.id, userId)).returning();
      if (!before.emailVerifiedAt && b.credits > 0) await createLedger(tx as unknown as DB).grantReward(userId, b.credits, `signup:${userId}`, "signup_bonus", b.validDays);
      return u;
    }));
  }

  const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  /** 昵称 → 存库的两列;不合格直接报错 */
  const nicknameCols = (raw: string) => {
    const nickname = cleanNickname(raw);
    if (!nickname) throw new AppError("NICKNAME_INVALID");
    return { nickname, nicknameKey: nicknameKey(nickname) };
  };
  /** 两个人同时抢同一个昵称 / 邮箱时,由数据库的唯一索引裁决,后到的报「已被使用」 */
  const uniqueGuard = async <T>(run: () => Promise<T>): Promise<T> => {
    try { return await run(); } catch (e: any) {
      const pg = e?.cause ?? e;
      const what = `${pg?.constraint ?? ""} ${pg?.message ?? ""}`;
      if (pg?.code === "23505" && what.includes("users_nickname_uq")) throw new AppError("NICKNAME_TAKEN", 409);
      if (pg?.code === "23505" && what.includes("users_email_uq")) throw new AppError("EMAIL_TAKEN", 409);
      throw e;
    }
  };
  /** 建网站账号:18+ 确认、地区限制、推广关系。注册赠送要等邮箱验证过才发(防刷号) */
  async function createWebUser(input: { email: string; passwordHash: string | null; googleSub?: string; emailVerified: boolean; displayName?: string; nickname?: string; locale?: string; country?: string | null; ageConfirmed: boolean; ip?: string; userAgent?: string; refCode?: string | null }) {
    if (!input.ageConfirmed) throw new AppError("AGE_GATE_REQUIRED", 403);
    if (await region.isBlocked(input.country)) throw new AppError("REGION_BLOCKED", 451);
    const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email));
    if (exists) throw new AppError("EMAIL_TAKEN", 409);
    const nick = input.nickname !== undefined ? nicknameCols(input.nickname) : {};
    const [u] = await uniqueGuard(() => db.insert(users).values({
      ...nick, email: input.email, passwordHash: input.passwordHash, googleSub: input.googleSub ?? null, emailVerifiedAt: input.emailVerified ? new Date() : null,
      displayName: input.displayName?.trim().slice(0, 40) || input.email.split("@")[0]!,
      locale: normalizeLocale(input.locale, input.country), country: input.country ?? null, source: "web",
    }).returning());
    await gate.record({ userId: u!.id, channel: "web", country: input.country, ip: input.ip, userAgent: input.userAgent });
    await affiliate.ensureProfile(u!.id, { refCode: input.refCode, ipHash: ipHash(input.ip) });
    if (input.emailVerified) await grantSignupBonus(u!.id);
    return (await accounts.byId(u!.id))!;
  }
  const inviteCodeExists = async (code: string) => {
    if (!INVITE_CODE_RE.test(code)) return false;
    const [p] = await db.select({ id: affiliateProfiles.userId }).from(affiliateProfiles).where(eq(affiliateProfiles.code, code));
    return !!p;
  };
  /** 邀请码:手动填写的必须存在;没填时用推广链接记住的(无效就忽略) */
  async function resolveRef(inviteCode?: string | null, refCookie?: string | null) {
    const ic = (inviteCode ?? "").trim().toUpperCase();
    if (ic) { if (!(await inviteCodeExists(ic))) throw new AppError("INVALID_INVITE_CODE"); return ic; }
    const rc = (refCookie ?? "").trim().toUpperCase();
    return rc && (await inviteCodeExists(rc)) ? rc : null;
  }
  const mailer = deps.mailer ?? mockMailer(false);
  const codeHashOf = (email: string, code: string) => crypto.createHash("sha256").update(`ai4sex:${email}:${code}`).digest("hex");
  /** 安全密码:8–128 位,至少一个字母和一个数字 */
  const strongPassword = (p: string) => p.length >= 8 && p.length <= 128 && /[A-Za-z]/.test(p) && /\d/.test(p);

  /** 核对邮箱验证码:过期 / 输错计数 / 锁定,对了就作废(只能用一次) */
  async function consumeCode(whose: SQL, purpose: "verify" | "reset", code: string, maxAttempts: number) {
    const [row] = await db.select().from(emailCodes).where(and(whose, eq(emailCodes.purpose, purpose), isNull(emailCodes.consumedAt)))
      .orderBy(desc(emailCodes.createdAt)).limit(1);
    if (!row) throw new AppError("CODE_INVALID");
    if (row.expiresAt.getTime() < Date.now()) throw new AppError("CODE_EXPIRED");
    // 先占用一次机会再比对:同时发很多请求猜码,也只能猜 maxAttempts 次
    const [tried] = await db.update(emailCodes).set({ attempts: sql`${emailCodes.attempts} + 1` }).where(and(eq(emailCodes.id, row.id), lt(emailCodes.attempts, maxAttempts))).returning();
    if (!tried) throw new AppError("CODE_LOCKED", 429);
    if (!/^\d{6}$/.test(code.trim()) || codeHashOf(row.email, code.trim()) !== row.codeHash) {
      throw new AppError(tried.attempts >= maxAttempts ? "CODE_LOCKED" : "CODE_INVALID", 400, { remaining: Math.max(0, maxAttempts - tried.attempts) });
    }
    const [used] = await db.update(emailCodes).set({ consumedAt: new Date() }).where(and(eq(emailCodes.id, row.id), isNull(emailCodes.consumedAt))).returning();
    if (!used) throw new AppError("CODE_INVALID");
    return row;
  }

  /**
   * 忘记密码:第一步填邮箱 → 发重设验证码;第二步填验证码 + 新密码两次 → 改密码,之前所有登录失效。
   * 防止别人试探邮箱是否注册过:不管邮箱有没有注册、是不是发得太频繁,第一步的回复都一样(只是不发邮件)。
   */
  const passwordReset = {
    async start(input: { email: string; locale?: string; ip?: string }) {
      const cfg = await settings.get("auth");
      if (!cfg.emailEnabled) throw new AppError("EMAIL_SIGNUP_DISABLED", 403);
      const email = input.email.trim().toLowerCase();
      if (!EMAIL_RE.test(email) || email.length > 200) throw new AppError("INVALID_EMAIL");
      const reply = { email, expiresInSeconds: cfg.codeTtlMinutes * 60, resendInSeconds: cfg.resendSeconds };
      const [u] = await db.select().from(users).where(eq(users.email, email));
      if (!u || u.status !== "active") return reply;
      const recent = await db.select().from(emailCodes)
        .where(and(eq(emailCodes.email, email), eq(emailCodes.purpose, "reset"), gte(emailCodes.createdAt, new Date(Date.now() - 3600_000))))
        .orderBy(desc(emailCodes.createdAt));
      if (recent[0] && Date.now() - recent[0].createdAt.getTime() < cfg.resendSeconds * 1000) return reply;
      if (recent.length >= cfg.maxCodesPerHour) return reply;
      const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
      await db.update(emailCodes).set({ consumedAt: new Date() }).where(and(eq(emailCodes.email, email), eq(emailCodes.purpose, "reset"), isNull(emailCodes.consumedAt)));
      const [row] = await db.insert(emailCodes).values({
        email, purpose: "reset", codeHash: codeHashOf(email, code), ipHash: ipHash(input.ip), payload: { userId: u.id },
        expiresAt: new Date(Date.now() + cfg.codeTtlMinutes * 60_000),
      }).returning();
      try { await mailer.send({ to: email, ...resetMail(u.locale || normalizeLocale(input.locale, null), code, cfg.codeTtlMinutes) }); }
      catch { await db.delete(emailCodes).where(eq(emailCodes.id, row!.id)); throw new AppError("MAIL_FAILED", 502); }
      return reply;
    },
    async verify(input: { email: string; code: string; password: string; passwordConfirm: string }) {
      const cfg = await settings.get("auth");
      const email = input.email.trim().toLowerCase();
      if (!strongPassword(input.password)) throw new AppError("PASSWORD_WEAK");
      if (input.password !== input.passwordConfirm) throw new AppError("PASSWORD_MISMATCH");
      const row = await consumeCode(eq(emailCodes.email, email), "reset", input.code, cfg.maxAttempts);
      const uid = (row.payload as { userId: string }).userId;
      const u = await confirmEmail(uid, email, { passwordHash: hashPassword(input.password) }, { endSessions: true });
      if (!u) throw new AppError("CODE_INVALID");
      if (u.status !== "active") throw new AppError("ACCOUNT_BANNED", 403);
      return u;
    },
  };

  /** 邮箱注册:填完资料就建号进站,邮箱以后再验证(见 emailVerify);充值、提现前必须先验证 */
  const signup = {
    async email(input: { email: string; password: string; passwordConfirm: string; inviteCode?: string | null; refCookie?: string | null; nickname?: string | null; locale?: string; country?: string | null; ageConfirmed: boolean; ip?: string; userAgent?: string }) {
      if (!(await settings.get("auth")).emailEnabled) throw new AppError("EMAIL_SIGNUP_DISABLED", 403);
      const email = input.email.trim().toLowerCase();
      if (!EMAIL_RE.test(email) || email.length > 200) throw new AppError("INVALID_EMAIL");
      if (!strongPassword(input.password)) throw new AppError("PASSWORD_WEAK");
      if (input.password !== input.passwordConfirm) throw new AppError("PASSWORD_MISMATCH");
      if (!input.nickname?.trim()) throw new AppError("NICKNAME_REQUIRED");
      const { nickname } = nicknameCols(input.nickname);
      const refCode = await resolveRef(input.inviteCode, input.refCookie);
      return createWebUser({ email, passwordHash: hashPassword(input.password), emailVerified: false, displayName: nickname, nickname, locale: input.locale, country: input.country, ageConfirmed: input.ageConfirmed, ip: input.ip, userAgent: input.userAgent, refCode });
    },
    /** Google 登录:已绑定 → 登录;同邮箱老账号 → 绑定后登录;新用户 → 建号(需要已做 18+ 确认) */
    async google(input: { sub: string; email: string; emailVerified: boolean; name?: string; locale?: string; country?: string | null; ageConfirmed: boolean; ip?: string; userAgent?: string; refCookie?: string | null }) {
      if (!(await settings.get("auth")).googleEnabled) throw new AppError("GOOGLE_DISABLED", 403);
      const [bySub] = await db.select().from(users).where(eq(users.googleSub, input.sub));
      if (bySub) { if (bySub.status === "banned") throw new AppError("ACCOUNT_BANNED", 403); return { user: bySub, created: false }; }
      const email = input.email.trim().toLowerCase();
      if (!input.emailVerified || !EMAIL_RE.test(email)) throw new AppError("GOOGLE_EMAIL_UNVERIFIED", 403);
      const [byEmail] = await db.select().from(users).where(eq(users.email, email));
      if (byEmail) {
        if (byEmail.status === "banned") throw new AppError("ACCOUNT_BANNED", 403);
        // 没验证过的账号可能是别人拿这个邮箱抢注的:清掉原密码、退出所有登录,只认 Google 证明过的主人
        const takeover = !byEmail.emailVerifiedAt;
        const u = await confirmEmail(byEmail.id, email, { googleSub: input.sub, ...(takeover ? { passwordHash: null } : {}) }, { endSessions: takeover });
        if (!u) throw new AppError("GOOGLE_FAILED");
        return { user: u, created: false };
      }
      const refCode = await resolveRef(null, input.refCookie);
      const u = await createWebUser({ email, passwordHash: null, googleSub: input.sub, emailVerified: true, displayName: input.name, locale: input.locale, country: input.country, ageConfirmed: input.ageConfirmed, ip: input.ip, userAgent: input.userAgent, refCode });
      return { user: u, created: true };
    },
  };

  /** 登录后验证邮箱:发 6 位验证码 → 填对就算验证,同时发注册赠送。验证之前可以顺便把写错的邮箱换掉 */
  const emailVerify = {
    async start(userId: string, input: { email?: string; ip?: string } = {}) {
      const cfg = await settings.get("auth");
      const u = await unverifiedUser(userId);
      const email = (input.email ?? u.email ?? "").trim().toLowerCase();
      if (!EMAIL_RE.test(email) || email.length > 200) throw new AppError("INVALID_EMAIL");
      const [owner] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
      if (owner && owner.id !== u.id) throw new AppError("EMAIL_TAKEN", 409);
      // 次数按「这个账号 + 这个邮箱」一起算:换着邮箱发也不能超,免得被拿来骚扰别人
      const recent = await db.select().from(emailCodes)
        .where(and(or(eq(emailCodes.email, email), codeOwner(u.id)), eq(emailCodes.purpose, "verify"), gte(emailCodes.createdAt, new Date(Date.now() - 3600_000))))
        .orderBy(desc(emailCodes.createdAt));
      const wait = recent[0] ? cfg.resendSeconds - Math.floor((Date.now() - recent[0].createdAt.getTime()) / 1000) : 0;
      if (wait > 0) { // 刚发过:如果是这个账号自己要的,告诉页面发到了哪个邮箱,好接着填
        const mine = (recent[0]!.payload as { userId?: string }).userId === u.id;
        throw new AppError("CODE_TOO_SOON", 429, { retryAfter: wait, ...(mine ? { email: recent[0]!.email } : {}) });
      }
      if (recent.length >= cfg.maxCodesPerHour) throw new AppError("TOO_MANY_CODES", 429);
      const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
      await db.update(emailCodes).set({ consumedAt: new Date() }).where(and(codeOwner(u.id), eq(emailCodes.purpose, "verify"), isNull(emailCodes.consumedAt))); // 旧验证码作废
      const [row] = await db.insert(emailCodes).values({
        email, purpose: "verify", codeHash: codeHashOf(email, code), ipHash: ipHash(input.ip), payload: { userId: u.id },
        expiresAt: new Date(Date.now() + cfg.codeTtlMinutes * 60_000),
      }).returning();
      try { await mailer.send({ to: email, ...verificationMail(u.locale, code, cfg.codeTtlMinutes) }); }
      catch { await db.delete(emailCodes).where(eq(emailCodes.id, row!.id)); throw new AppError("MAIL_FAILED", 502); }
      return { email, expiresInSeconds: cfg.codeTtlMinutes * 60, resendInSeconds: cfg.resendSeconds };
    },
    async verify(userId: string, code: string) {
      const cfg = await settings.get("auth");
      const before = await unverifiedUser(userId);
      const row = await consumeCode(codeOwner(userId), "verify", code, cfg.maxAttempts);
      const u = await confirmEmail(userId, before.email!, { email: row.email });
      if (!u) throw new AppError("CODE_INVALID");
      return u;
    },
  };
  const codeOwner = (userId: string) => sql`${emailCodes.payload}->>'userId' = ${userId}`;
  const unverifiedUser = async (userId: string) => {
    const u = await accounts.byId(userId);
    if (!u?.email) throw new AppError("NOT_FOUND", 404);
    if (u.emailVerifiedAt) throw new AppError("EMAIL_ALREADY_VERIFIED", 409);
    return u;
  };

  const accounts = {
    /** 有邮箱但还没验证。只有 Telegram 的用户没有邮箱,不需要验证 */
    needsEmailVerify: (u: { email: string | null; emailVerifiedAt: Date | null }) => !!u.email && !u.emailVerifiedAt,
    /** 充值、提现、改提现地址、绑定 Telegram 之前都要过这一关 */
    async requireVerifiedEmail(userId: string) {
      const u = await accounts.byId(userId);
      if (!u) throw new AppError("USER_NOT_FOUND", 404);
      if (accounts.needsEmailVerify(u)) throw new AppError("EMAIL_NOT_VERIFIED", 403);
    },
    /** 直接建号并当作已验证邮箱(内部和测试用;网站注册走 signup.email) */
    async register(input: { email: string; password: string; displayName?: string; nickname?: string; locale?: string; country?: string | null; ageConfirmed: boolean; ip?: string; userAgent?: string; refCode?: string | null }) {
      const email = input.email.trim().toLowerCase();
      if (!EMAIL_RE.test(email)) throw new AppError("INVALID_EMAIL");
      if (input.password.length < 8) throw new AppError("PASSWORD_TOO_SHORT");
      return createWebUser({ ...input, email, passwordHash: hashPassword(input.password), emailVerified: true });
    },
    async login(email: string, password: string) {
      const [u] = await db.select().from(users).where(eq(users.email, email.trim().toLowerCase()));
      if (u && !u.passwordHash && u.googleSub) throw new AppError("USE_GOOGLE_LOGIN", 401); // 用 Google 注册的账号没有密码
      if (!u || !verifyPassword(password, u.passwordHash)) throw new AppError("INVALID_LOGIN", 401);
      if (u.status === "banned") throw new AppError("ACCOUNT_BANNED", 403);
      return u;
    },
    async byId(id: string) {
      const [u] = await db.select().from(users).where(eq(users.id, id));
      return u;
    },
    async touch(id: string, country?: string | null) {
      await db.update(users).set({ lastActiveAt: new Date(), ...(country ? { country } : {}) }).where(eq(users.id, id));
    },
    /** 设 / 改公开昵称:全站不重复,不能清空 */
    async setNickname(id: string, raw: string) {
      const nick = nicknameCols(raw);
      const [u] = await uniqueGuard(() => db.update(users).set(nick).where(eq(users.id, id)).returning());
      if (!u) throw new AppError("NOT_FOUND", 404);
      return u;
    },
    async updateProfile(id: string, p: { displayName?: string; nicknameForAi?: string | null; locale?: string }) {
      const set = {
        ...(p.displayName !== undefined ? { displayName: p.displayName.slice(0, 40) } : {}),
        ...(p.nicknameForAi !== undefined ? { nicknameForAi: p.nicknameForAi?.slice(0, 40) || null } : {}),
        ...(p.locale ? { locale: normalizeLocale(p.locale) } : {}),
      };
      if (Object.keys(set).length) await db.update(users).set(set).where(eq(users.id, id));
      return accounts.byId(id);
    },
    /** Telegram 用户:首次 /start 自动建号(未确认 18+ 前不能聊天)。 */
    async upsertTelegram(tg: { id: number; username?: string; firstName?: string; languageCode?: string; refCode?: string | null }) {
      const [found] = await db.select().from(users).where(eq(users.telegramId, tg.id));
      if (found) {
        await db.update(users).set({ lastActiveAt: new Date(), telegramUsername: tg.username ?? found.telegramUsername }).where(eq(users.id, found.id));
        return { user: found, created: false };
      }
      const [u] = await db.insert(users).values({
        telegramId: tg.id, telegramUsername: tg.username, displayName: tg.firstName ?? tg.username ?? `tg${tg.id}`,
        locale: normalizeLocale(tg.languageCode), source: "telegram",
      }).returning().onConflictDoNothing();
      if (!u) return { user: (await db.select().from(users).where(eq(users.telegramId, tg.id)))[0]!, created: false };
      await affiliate.ensureProfile(u.id, { refCode: tg.refCode ?? null }); // /start ref_XXX 的推广归属,只在首次创建时记录
      return { user: u, created: true };
    },
    /** Telegram 用户确认 18+ 后才发注册赠送,避免刷号。 */
    async confirmTelegramGate(userId: string) {
      await gate.record({ userId, channel: "telegram" });
      await grantSignupBonus(userId);
    },
    /** 网站生成 6 位绑定码,10 分钟有效。 */
    async createLinkCode(userId: string) {
      await accounts.requireVerifiedEmail(userId);
      for (let i = 0; i < 10; i++) {
        const code = String(crypto.randomInt(100000, 1000000));
        const fresh = { userId, expiresAt: new Date(Date.now() + 10 * 60_000) };
        // 撞上已过期的旧码就接着用这个号;撞上别人还有效的码就换一个
        const [ok] = await db.insert(linkCodes).values({ code, ...fresh }).onConflictDoUpdate({ target: linkCodes.code, set: fresh, setWhere: lt(linkCodes.expiresAt, new Date()) }).returning();
        if (ok) return code;
      }
      throw new AppError("LINK_CODE_FAILED", 503);
    },
    /**
     * Telegram 里输入绑定码,把这个 Telegram 账号并入网站账号,之后两边共用一个钱包。
     * 为避免合并钱包的复杂度:Telegram 账号上有已购积分或订单时拒绝绑定;未用完的赠送积分不迁移。
     */
    async linkTelegram(code: string, telegramUserId: string) {
      const [lc] = await db.select().from(linkCodes).where(eq(linkCodes.code, code.trim()));
      if (!lc || lc.expiresAt < new Date()) throw new AppError("LINK_CODE_INVALID");
      const tgUser = await accounts.byId(telegramUserId);
      if (!tgUser?.telegramId) throw new AppError("NOT_TELEGRAM_USER");
      if (tgUser.id === lc.userId) return tgUser;
      const bal = await ledger.balance(tgUser.id);
      const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(orders).where(and(eq(orders.userId, tgUser.id), eq(orders.status, "paid")));
      if (bal.purchased > 0 || Number(n) > 0) throw new AppError("LINK_HAS_PURCHASES", 409);
      const webUser = await accounts.byId(lc.userId);
      if (!webUser) throw new AppError("LINK_CODE_INVALID");
      if (webUser.telegramId) throw new AppError("WEB_ALREADY_LINKED", 409);
      await db.transaction(async (tx) => {
        await tx.update(users).set({ telegramId: null, status: "merged" }).where(eq(users.id, tgUser.id));
        await tx.update(users).set({ telegramId: tgUser.telegramId, telegramUsername: tgUser.telegramUsername }).where(eq(users.id, webUser.id));
        // 两边都聊过同一个角色:聊天并到网站那一份,亲密度和最近互动取较大的
        const mine = await tx.select().from(conversations).where(eq(conversations.userId, webUser.id));
        for (const t of await tx.select().from(conversations).where(eq(conversations.userId, tgUser.id))) {
          const w = mine.find((x) => x.characterId === t.characterId);
          if (!w) { await tx.update(conversations).set({ userId: webUser.id }).where(eq(conversations.id, t.id)); continue; }
          const later = (a: Date | null, b: Date | null) => (!a || (b && b > a) ? b : a);
          await tx.update(messages).set({ conversationId: w.id }).where(eq(messages.conversationId, t.id));
          await tx.update(conversations).set({
            intimacy: Math.max(w.intimacy, t.intimacy), lastMessageAt: later(w.lastMessageAt, t.lastMessageAt)!, lastInteractionAt: later(w.lastInteractionAt, t.lastInteractionAt),
            memorySince: w.memorySince < t.memorySince ? w.memorySince : t.memorySince,
          }).where(eq(conversations.id, w.id));
          await tx.delete(conversations).where(eq(conversations.id, t.id));
        }
        await tx.delete(linkCodes).where(eq(linkCodes.code, lc.code));
      });
      return (await accounts.byId(webUser.id))!;
    },
  };

  // ========== 角色 ==========
  const chars = {
    /**
     * 官方「大众情人」角色 + 分类。country 用来隐藏后台设了「在这些地区不显示」的分类:
     * 角色的所有分类都被隐藏时,角色也不显示。热门排在前面。
     */
    async catalog(locale: string, country?: string | null) {
      const cats = (await db.select().from(characterCategories).where(eq(characterCategories.isActive, true)).orderBy(asc(characterCategories.sort), asc(characterCategories.createdAt)))
        .filter((c) => !country || !c.hiddenCountries.includes(country.toUpperCase()));
      const visible = new Map(cats.map((c) => [c.id, c]));
      const hiddenIds = new Set((await db.select({ id: characterCategories.id }).from(characterCategories)).map((r) => r.id).filter((id) => !visible.has(id)));
      const rows = (await db.select().from(characters).where(and(eq(characters.isActive, true), isNull(characters.ownerId))).orderBy(desc(characters.featured), asc(characters.sort), asc(characters.name)))
        .filter((c) => !c.categoryIds.length || c.categoryIds.some((id) => visible.has(id)) || !c.categoryIds.every((id) => hiddenIds.has(id)));
      const list = rows.map((c) => ({
        id: c.id, slug: c.slug, name: c.name, tagline: pick(c.tagline, locale), avatarUrl: c.avatarUrl, tags: c.tags,
        age: c.age >= 18 ? c.age : null, featured: c.featured, categories: c.categoryIds.map((id) => visible.get(id)?.slug).filter((x): x is string => !!x),
      }));
      const categories = cats.map((c) => ({ slug: c.slug, name: pick(c.name, locale), icon: c.icon, kind: c.kind, count: list.filter((x) => x.categories.includes(c.slug)).length }))
        .filter((c) => c.count > 0);
      return { categories, characters: list };
    },
    async listActive(locale: string, country?: string | null) {
      return (await chars.catalog(locale, country)).characters;
    },
    /** 发给上游模型的系统提示词:人设 + 性格 + 知识库 */
    systemPrompt(c: typeof characters.$inferSelect) {
      let p = c.persona;
      if (c.age >= 18) p += `\nYour age: ${c.age}.`;
      if (c.personality.trim()) p += `\n\n[Personality]\n${c.personality.trim()}`;
      const facts = c.knowledge.split("\n").map((l) => l.trim()).filter(Boolean);
      if (facts.length) p += `\n\n[Knowledge base — facts about you. Use them naturally when relevant; never contradict them]\n${facts.map((f) => `FACT: ${f}`).join("\n")}`;
      return p;
    },
    async bySlug(slug: string) {
      const [c] = await db.select().from(characters).where(eq(characters.slug, slug));
      return c;
    },
    async byId(id: string) {
      const [c] = await db.select().from(characters).where(eq(characters.id, id));
      return c;
    },
  };

  // ========== 互动记忆:超过保留天数没有付费互动 → 双向清零(角色忘记用户,用户也看不到以前的聊天) ==========
  type Conv = typeof conversations.$inferSelect;
  type MemCfg = Awaited<ReturnType<typeof memCfg>>;
  const DAY = 86400_000;
  const memCfg = () => settings.get("companion_memory");
  const expiredCutoff = (cfg: MemCfg) => new Date(Date.now() - cfg.retentionDays * DAY);
  // ---------- 亲密度 ----------
  const intimacyCfg = () => settings.get("companion_intimacy");
  type IntCfg = Awaited<ReturnType<typeof intimacyCfg>>;
  type IntLevel = IntCfg["levels"][number];
  const todayUtc = () => new Date().toISOString().slice(0, 10);
  const sortedLevels = (cfg: IntCfg) => [...cfg.levels].sort((a, b) => a.min - b.min);
  const levelIndex = (value: number, levels: IntLevel[]) => { let i = 0; levels.forEach((l, k) => { if (value >= l.min) i = k; }); return i; };
  const levelName = (l: IntLevel | undefined, locale: string) => (l ? l.name[locale] ?? l.name.en ?? Object.values(l.name)[0] ?? "" : "");
  /** 现在的亲密度 = 上次互动时的数值,每满 1 天没互动扣 decayPctPerDay% */
  function effectiveIntimacy(conv: Conv | undefined, cfg: IntCfg) {
    if (!conv) return 0;
    if (!conv.lastInteractionAt || cfg.decayPctPerDay <= 0) return conv.intimacy;
    const days = Math.floor((Date.now() - conv.lastInteractionAt.getTime()) / DAY);
    return days > 0 ? Math.floor(conv.intimacy * Math.pow(1 - cfg.decayPctPerDay / 100, days)) : conv.intimacy;
  }
  function intimacyInfo(conv: Conv | undefined, cfg: IntCfg, locale: string) {
    const levels = sortedLevels(cfg);
    const value = effectiveIntimacy(conv, cfg);
    const i = levelIndex(value, levels);
    const cur = levels[i], next = levels[i + 1];
    const idleDays = conv?.lastInteractionAt ? Math.floor((Date.now() - conv.lastInteractionAt.getTime()) / DAY) : 0;
    return {
      enabled: cfg.enabled, value, level: i + 1, levelCount: levels.length, name: levelName(cur, locale), emoji: cur?.emoji ?? "",
      next: next ? { min: next.min, name: levelName(next, locale), emoji: next.emoji, need: next.min - value } : null,
      progress: next && cur ? Math.min(1, Math.max(0, (value - cur.min) / (next.min - cur.min))) : 1,
      todayGained: conv?.intimacyDay === todayUtc() ? conv.intimacyToday : 0, dailyCap: cfg.dailyCap,
      decayPctPerDay: cfg.decayPctPerDay, idleDays, lost: Math.max(0, (conv?.intimacy ?? 0) - value),
    };
  }
  /** 发给模型的「你们现在是什么关系」 */
  async function relationshipPrompt(userId: string, characterId: string) {
    const cfg = await intimacyCfg();
    if (!cfg.enabled) return "";
    const [conv] = await db.select().from(conversations).where(and(eq(conversations.userId, userId), eq(conversations.characterId, characterId)));
    const levels = sortedLevels(cfg);
    const i = levelIndex(effectiveIntimacy(conv, cfg), levels);
    const l = levels[i];
    if (!l?.attitude.trim()) return "";
    return `\n\n[Your relationship with this user — stage ${i + 1} of ${levels.length}: ${levelName(l, "en")}]\n${l.attitude.trim()}`;
  }

  /** 给前台看的记忆状态:还剩多久、在一起多少天、上次清零时间、亲密度 */
  function memoryInfo(conv: Conv | undefined, cfg: MemCfg, icfg?: IntCfg, locale = "en") {
    const last = conv?.lastInteractionAt ?? null;
    const since = last ? conv!.memorySince : null;
    const expiresAt = cfg.enabled && last ? new Date(last.getTime() + cfg.retentionDays * DAY) : null;
    return {
      enabled: cfg.enabled, retentionDays: cfg.retentionDays, remindHoursBefore: cfg.remindHoursBefore,
      lastInteractionAt: last, expiresAt, since,
      daysTogether: since ? Math.floor((Date.now() - since.getTime()) / DAY) + 1 : 0,
      resetAt: conv?.lastResetAt ?? null, resetCount: conv?.resetCount ?? 0,
      intimacy: icfg ? intimacyInfo(conv, icfg, locale) : null,
    };
  }
  /** 删除已归档的旧聊天(以及它们的图片 / 语音 / 视频文件) */
  async function purgeArchived(where: ReturnType<typeof and>) {
    const rows = await db.select({ id: messages.id, mediaUrl: messages.mediaUrl, meta: messages.meta }).from(messages).where(where).limit(2000);
    if (!rows.length) return 0;
    await db.delete(messages).where(inArray(messages.id, rows.map((r) => r.id)));
    const media = path.resolve(deps.mediaDir);
    for (const r of rows) {
      for (const url of [r.mediaUrl, (r.meta as any)?.audioUrl]) {
        if (typeof url !== "string" || !url) continue;
        const p = resolveLocal(url);
        if (p && path.resolve(p).startsWith(media + path.sep)) { fs.promises.unlink(p).catch(() => {}); mediaStore.remove(path.basename(p)).catch(() => {}); }
      }
    }
    return rows.length;
  }
  /** 清零一段关系:旧聊天归档(用户和角色都看不到),感情从零开始。force = 后台客服手动清零 */
  async function resetMemory(conv: Conv, cfg: MemCfg, force = false) {
    const [pending] = await db.select({ id: messages.id }).from(messages)
      .where(and(eq(messages.conversationId, conv.id), eq(messages.status, "pending"), isNull(messages.archivedAt))).limit(1);
    if (pending && !force) return null; // 有视频正在生成:等它完成再说
    const now = new Date();
    const cond = force ? eq(conversations.id, conv.id)
      : and(eq(conversations.id, conv.id), isNotNull(conversations.lastInteractionAt), lt(conversations.lastInteractionAt, expiredCutoff(cfg)));
    const [c] = await db.update(conversations).set({ memorySince: now, lastInteractionAt: null, remindedAt: null, resetCount: sql`${conversations.resetCount} + 1`, lastResetAt: now, intimacy: 0, intimacyToday: 0 })
      .where(cond).returning();
    if (!c) return null; // 别的进程已经清零 / 刚好又互动了
    await db.update(messages).set({ archivedAt: now }).where(and(eq(messages.conversationId, conv.id), isNull(messages.archivedAt)));
    if (cfg.archiveDays === 0) await purgeArchived(and(eq(messages.conversationId, conv.id), isNotNull(messages.archivedAt)));
    return c;
  }
  /** 过期就先清零;返回最新的对话和这次是否刚清零 */
  async function freshen(conv: Conv) {
    const cfg = await memCfg();
    if (cfg.enabled && conv.lastInteractionAt && conv.lastInteractionAt < expiredCutoff(cfg)) {
      const c = await resetMemory(conv, cfg);
      if (c) return { conv: c, justReset: true };
    }
    return { conv, justReset: false };
  }
  /** 一次成功的付费互动:续上记忆(重新开始 7 天倒计时),并加亲密度(先扣掉没互动那几天的衰减,再加分,受每日上限限制) */
  async function touchInteraction(convId: string, gain = 0) {
    const icfg = await intimacyCfg();
    const [c] = await db.select().from(conversations).where(eq(conversations.id, convId));
    const before = effectiveIntimacy(c, icfg);
    const today = todayUtc();
    const used = c?.intimacyDay === today ? c.intimacyToday : 0;
    const add = icfg.enabled ? Math.max(0, Math.min(Math.round(gain), icfg.dailyCap - used)) : 0;
    const after = before + add;
    await db.update(conversations).set({
      lastMessageAt: new Date(), lastInteractionAt: new Date(), remindedAt: null,
      memorySince: sql`case when ${conversations.lastInteractionAt} is null then now() else ${conversations.memorySince} end`,
      intimacy: after, intimacyDay: today, intimacyToday: used + add,
    }).where(eq(conversations.id, convId));
    const levels = sortedLevels(icfg);
    const lb = levelIndex(before, levels), la = levelIndex(after, levels);
    return { gained: add, value: after, levelUp: icfg.enabled && la > lb ? { level: la + 1, emoji: levels[la]!.emoji, names: levels[la]!.name } : null };
  }

  // ========== 聊天与照片 ==========
  async function ensureConversation(userId: string, characterId: string) {
    await db.insert(conversations).values({ userId, characterId }).onConflictDoNothing();
    const [c] = await db.select().from(conversations).where(and(eq(conversations.userId, userId), eq(conversations.characterId, characterId)));
    const f = await freshen(c!);
    return Object.assign(f.conv, { justReset: f.justReset });
  }

  async function assertCanUse(userId: string) {
    const u = await accounts.byId(userId);
    if (!u) throw new AppError("USER_NOT_FOUND", 404);
    if (u.status !== "active") throw new AppError("ACCOUNT_BANNED", 403);
    if (await gate.needsConfirm(u)) throw new AppError("AGE_GATE_REQUIRED", 403);
    return u;
  }

  function insufficient(e: unknown): never {
    if (e instanceof InsufficientCreditsError) throw new AppError("INSUFFICIENT_CREDITS", 402, { needed: e.needed, available: e.available });
    throw e;
  }

  async function runPaid<T>(opts: { userId: string; requestId: string; feature: string; price: number; work: () => Promise<T> }) {
    let h;
    try {
      h = await ledger.hold(opts.userId, opts.price, opts.requestId, opts.feature);
    } catch (e) { insufficient(e); }
    if (!h!.fresh) throw new AppError("DUPLICATE_REQUEST", 409); // 同一请求号没有再收钱,不能再生成一次
    try {
      const out = await opts.work();
      await ledger.confirm(opts.requestId);
      // 下线消耗积分后,逐步释放上线的二级及以上佣金
      await affiliate.releaseForBuyer(opts.userId).catch((e) => console.error("[affiliate] release failed", e));
      return out;
    } catch (e) {
      await ledger.refund(opts.requestId, e instanceof ProviderError ? e.kind : "internal_error");
      if (e instanceof ProviderError) throw new AppError(e.kind === "blocked" ? "CONTENT_BLOCKED" : e.kind === "timeout" ? "UPSTREAM_TIMEOUT" : "UPSTREAM_ERROR", 502, { refunded: true });
      throw e;
    }
  }

  // ========== 大众情人聊天:文字 / 语音 / 照片 / 视频 ==========
  const media = deps.media ?? mockMediaRouter(deps.image, mockStt);
  const tts = deps.tts ?? mockTts;
  const LANG_TO_LOCALE: Record<string, string> = { en: "en", es: "es", ar: "ar", hi: "hi", ja: "ja", ko: "ko", yue: "yue" };
  /** 语音识别出的语言 → 回复用的语言(中文按用户界面选简体 / 繁体;粤语单独) */
  const replyLocale = (lang: string, userLocale: string) => (lang === "zh" ? (userLocale === "zh-TW" ? "zh-TW" : "zh-CN") : LANG_TO_LOCALE[lang] ?? userLocale);
  const charCheck = async (userId: string, characterId: string) => {
    const u = await assertCanUse(userId);
    const c = await chars.byId(characterId);
    if (!c || !c.isActive || (c.ownerId && c.ownerId !== u.id)) throw new AppError("CHARACTER_NOT_FOUND", 404);
    return { u, c };
  };
  /** 角色头像 → 本地文件(照片和视频的参考图,保证是同一张脸) */
  async function refImageOf(c: typeof characters.$inferSelect) {
    const p = resolveLocal(c.avatarUrl);
    if (!p || !(await mediaStore.hydrate(p))) return null;
    return { path: p, mime: p.endsWith(".png") ? "image/png" : p.endsWith(".webp") ? "image/webp" : "image/jpeg" };
  }
  const voiceOf = (c: typeof characters.$inferSelect) => c.voiceId || (/\b(male|man)\b/i.test(c.persona) && !/\bwoman\b|female/i.test(c.persona) ? "Deep_Voice_Man" : "Sweet_Girl_2");
  const mediaCfg = () => settings.get("companion_media");
  /** 聊天照片没接 fal 时用画布的出图上游:它自带多个模型就列它们(看不到参考图);否则用后台配置的模型 */
  const ownPhotoModels = async (key?: string) => (!media.live && deps.image.models?.length ? canvas.imageModels(key) : null);

  /** 语音合成;price > 0 时按积分收费,失败自动退还并返回 null(文字回复照常保留) */
  async function speak(userId: string, c: typeof characters.$inferSelect, text: string, lang: string, requestId: string, price: number) {
    const work = async () => {
      const started = Date.now();
      try {
        const r = await tts.synth({ text: text.slice(0, 600), voiceId: voiceOf(c), language: lang });
        await logProvider(requestId, "chat_voice_reply", r, "ok", started);
        return (await saveMedia(r.data, r.mime)).url;
      } catch (e) {
        await logProvider(requestId, "chat_voice_reply", { provider: tts.name, model: tts.model }, e instanceof ProviderError ? e.kind : "error", started, (e as Error).message);
        throw e;
      }
    };
    try { return price > 0 ? await runPaid({ userId, requestId, feature: "chat_voice_reply", price, work }) : await work(); }
    catch { return null; } // 余额不够或上游失败:不出语音,文字回复照常
  }

  /** 网络重试等原因把同一个请求又发了一次:找回第一次的那条回复(不重新生成,也不再扣费) */
  async function replied(conversationId: string, requestId: string) {
    const rows = await db.select().from(messages).where(and(eq(messages.conversationId, conversationId), sql`${messages.meta}->>'requestId' = ${requestId}`));
    const message = rows.find((m) => m.role === "assistant");
    return message ? { message, userMessage: rows.find((m) => m.role === "user"), meta: (message.meta ?? {}) as { audioUrl?: string; unintelligible?: boolean } } : null;
  }

  /** 文字回复(收文字聊天费);history 里语音消息按识别出的文字算 */
  async function textReply(u: typeof users.$inferSelect, c: typeof characters.$inferSelect, userText: string, locale: string, requestId: string) {
    const price = (await settings.get("prices")).chat_message;
    const history = (await chat.history(u.id, c.id, 20)).filter((m) => (m.kind === "text" || m.kind === "voice") && m.content).map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));
    const text = await runPaid({
      userId: u.id, requestId, feature: "chat", price,
      work: async () => {
        const started = Date.now();
        try {
          // 只发用户自己设的昵称:注册名和邮箱前缀属于隐私,不给上游
          const r = await aiChat.chat({ persona: chars.systemPrompt(c) + (await relationshipPrompt(u.id, c.id)), characterName: c.name, history, userText, locale, nickname: u.nicknameForAi });
          await logProvider(requestId, "chat", r, "ok", started);
          return r.text;
        } catch (e) {
          await logProvider(requestId, "chat", { provider: aiChat.name, model: "-" }, e instanceof ProviderError ? e.kind : "error", started, (e as Error).message);
          throw e;
        }
      },
    });
    return { text, price };
  }

  const chat = {
    /** 当前这段记忆里的聊天(清零前的已归档,用户和角色都看不到) */
    async history(userId: string, characterId: string, limit = 50) {
      const [found] = await db.select().from(conversations).where(and(eq(conversations.userId, userId), eq(conversations.characterId, characterId)));
      if (!found) return [];
      const { conv } = await freshen(found);
      const rows = await db.select().from(messages).where(and(eq(messages.conversationId, conv.id), isNull(messages.archivedAt)))
        // 一问一答是同时写入的,时间完全相同:再按 role 排,保证用户的话在前(这里是倒着取,所以 assistant 先)
        .orderBy(desc(messages.createdAt), asc(messages.role)).limit(limit);
      return rows.reverse();
    },
    /** 和某个角色的记忆状态(聊天页倒计时用) */
    async memory(userId: string, characterId: string, locale = "en") {
      const cfg = await memCfg();
      const [found] = await db.select().from(conversations).where(and(eq(conversations.userId, userId), eq(conversations.characterId, characterId)));
      const conv = found ? (await freshen(found)).conv : undefined;
      return memoryInfo(conv, cfg, await intimacyCfg(), locale);
    },
    /** 亲密度等级名称(升级提示用) */
    intimacyLevelName(up: { names: Record<string, string> }, locale: string) {
      return up.names[locale] ?? up.names.en ?? Object.values(up.names)[0] ?? "";
    },
    /** 用户和所有角色的记忆(首页角色卡显示「还剩 X 天」) */
    async memories(userId: string, locale = "en") {
      const cfg = await memCfg();
      const icfg = await intimacyCfg();
      if (!cfg.enabled) return [];
      const rows = await db.select({ conv: conversations, slug: characters.slug }).from(conversations).innerJoin(characters, eq(characters.id, conversations.characterId))
        .where(and(eq(conversations.userId, userId), isNotNull(conversations.lastInteractionAt), gte(conversations.lastInteractionAt, expiredCutoff(cfg))));
      return rows.map((r) => ({ characterId: r.conv.characterId, slug: r.slug, ...memoryInfo(r.conv, cfg, icfg, locale) }));
    },
    /**
     * 记忆后台任务(API 每 10 分钟跑一次):
     * 1) 超过保留天数没有付费互动的 → 清零;
     * 2) 快到期的 → 返回提醒名单(Telegram 用户由 Bot 发消息);
     * 3) 归档满 archiveDays 天的旧聊天 → 连同文件删除。
     */
    async memoryTick() {
      const cfg = await memCfg();
      const reminders: { userId: string; telegramId: number | null; locale: string; characterId: string; characterName: string; slug: string; expiresAt: Date }[] = [];
      let reset = 0;
      if (cfg.enabled) {
        const cutoff = expiredCutoff(cfg);
        const expired = await db.select().from(conversations).where(and(isNotNull(conversations.lastInteractionAt), lt(conversations.lastInteractionAt, cutoff))).limit(500);
        for (const c of expired) if (await resetMemory(c, cfg)) reset++;
        const remindMs = cfg.retentionDays * DAY - cfg.remindHoursBefore * 3600_000;
        if (cfg.remindHoursBefore > 0 && remindMs > 0) {
          const due = await db.select({ conv: conversations, name: characters.name, slug: characters.slug, telegramId: users.telegramId, locale: users.locale })
            .from(conversations).innerJoin(characters, eq(characters.id, conversations.characterId)).innerJoin(users, eq(users.id, conversations.userId))
            .where(and(isNull(conversations.remindedAt), isNotNull(conversations.lastInteractionAt), lt(conversations.lastInteractionAt, new Date(Date.now() - remindMs)),
              gte(conversations.lastInteractionAt, cutoff), eq(characters.isActive, true), eq(users.status, "active"))).limit(500);
          for (const d of due) {
            const [ok] = await db.update(conversations).set({ remindedAt: new Date() }).where(and(eq(conversations.id, d.conv.id), isNull(conversations.remindedAt))).returning({ id: conversations.id });
            if (ok) reminders.push({ userId: d.conv.userId, telegramId: d.telegramId, locale: d.locale, characterId: d.conv.characterId, characterName: d.name, slug: d.slug, expiresAt: new Date(d.conv.lastInteractionAt!.getTime() + cfg.retentionDays * DAY) });
          }
        }
      }
      const purged = await purgeArchived(and(isNotNull(messages.archivedAt), lt(messages.archivedAt, new Date(Date.now() - cfg.archiveDays * DAY))));
      return { reset, reminders, purged };
    },
    /** 后台:记忆统计 */
    async memoryStats() {
      const cfg = await memCfg();
      const cutoff = expiredCutoff(cfg);
      const soon = new Date(Date.now() - (cfg.retentionDays * DAY - Math.max(cfg.remindHoursBefore, 24) * 3600_000));
      const [a] = await db.select({
        active: sql<number>`count(*) filter (where ${conversations.lastInteractionAt} >= ${cutoff})::int`,
        expiring: sql<number>`count(*) filter (where ${conversations.lastInteractionAt} >= ${cutoff} and ${conversations.lastInteractionAt} < ${soon})::int`,
        reset7d: sql<number>`count(*) filter (where ${conversations.lastResetAt} >= ${new Date(Date.now() - 7 * DAY)})::int`,
        resetTotal: sql<number>`coalesce(sum(${conversations.resetCount}),0)::int`,
      }).from(conversations);
      const [b] = await db.select({ n: count() }).from(messages).where(isNotNull(messages.archivedAt));
      // 亲密度:正在保持的关系按等级分布
      const icfg = await intimacyCfg();
      const levels = sortedLevels(icfg);
      const dist = levels.map((l) => ({ emoji: l.emoji, name: levelName(l, "zh-CN"), min: l.min, count: 0 }));
      const act = await db.select().from(conversations).where(gte(conversations.lastInteractionAt, cutoff)).limit(50000);
      let total = 0;
      for (const c of act) { const v = effectiveIntimacy(c, icfg); total += v; dist[levelIndex(v, levels)]!.count++; }
      return { ...a!, archivedMessages: Number(b?.n ?? 0), intimacy: { levels: dist, avg: act.length ? Math.round(total / act.length) : 0 } };
    },
    /** 后台客服:手动清零某个用户和某个角色的记忆 */
    async adminResetMemory(userId: string, characterId: string) {
      const [conv] = await db.select().from(conversations).where(and(eq(conversations.userId, userId), eq(conversations.characterId, characterId)));
      if (!conv) throw new AppError("NOT_FOUND", 404);
      const c = await resetMemory(conv, await memCfg(), true);
      return { ok: !!c };
    },

    /** 聊天页需要的多媒体选项:语音价格和语言、照片模型、视频模型、可选时长和会员等级上限 */
    async options(userId: string) {
      const cfg = await mediaCfg();
      const u = await accounts.byId(userId);
      const tier = await canvas.userTier(userId);
      const own = await ownPhotoModels();
      return {
        chatPrice: (await settings.get("prices")).chat_message,
        voice: { enabled: cfg.voice.enabled, inputCredits: cfg.voice.inputCredits, replyCredits: cfg.voice.replyCredits, maxInputSeconds: cfg.voice.maxInputSeconds, languages: cfg.voice.supportedLanguages },
        imageFallback: !!own && own.length > 1, // 出错自动换下一个模型,按实际用的收费
        imageModels: own ?? cfg.imageModels.filter((m) => m.enabled).map((m) => ({ key: m.key, label: m.label, credits: m.credits })),
        videoModels: cfg.videoModels.filter((m) => m.enabled).map((m) => ({ key: m.key, label: m.label, creditsPerSec: m.creditsPerSec, maxSeconds: m.maxSeconds })),
        durations: cfg.videoDurations,
        tier: { key: tier.key, label: tier.label, maxSeconds: tier.maxSeconds, next: tier.next },
        voiceReply: !!u?.voiceReply && !soon.voice,
        comingSoon: { photo: soon.chatPhoto, video: soon.chatVideo, voice: soon.voice },
      };
    },
    async setVoiceReply(userId: string, on: boolean) {
      await db.update(users).set({ voiceReply: on }).where(eq(users.id, userId));
      return { voiceReply: on };
    },

    /** 文字聊天;voice = true(或用户打开了「语音回复」)时角色同时用语音回复,另收语音费 */
    async send(input: { userId: string; characterId: string; text: string; requestId: string; channel: "web" | "telegram"; voice?: boolean }) {
      const text = input.text.trim().slice(0, 2000);
      if (!text) throw new AppError("EMPTY_MESSAGE");
      const { u, c } = await charCheck(input.userId, input.characterId);
      const conv = await ensureConversation(u.id, c.id);
      const again = await replied(conv.id, input.requestId);
      if (again) return { message: again.message, balance: await ledger.balance(u.id), price: 0, audioUrl: again.meta.audioUrl ?? null, memoryReset: false, intimacyUp: null };
      const cfg = await mediaCfg();
      const wantVoice = cfg.voice.enabled && !soon.voice && (input.voice ?? u.voiceReply);
      // 要语音回复时,先确认余额够付文字 + 语音,避免文字扣了、语音不够
      if (wantVoice) { const b = await ledger.balance(u.id); if (b.total < (await settings.get("prices")).chat_message + cfg.voice.replyCredits) throw new AppError("INSUFFICIENT_CREDITS", 402); }
      const { text: reply, price } = await textReply(u, c, text, u.locale, input.requestId);
      const audioUrl = wantVoice ? await speak(u.id, c, reply, u.locale, `${input.requestId}:voice`, cfg.voice.replyCredits) : null;
      const [, assistant] = await db.insert(messages).values([
        { conversationId: conv.id, role: "user", kind: "text", content: text, channel: input.channel },
        { conversationId: conv.id, role: "assistant", kind: "text", content: reply, channel: input.channel, creditsCost: price + (audioUrl ? cfg.voice.replyCredits : 0), meta: { requestId: input.requestId, ...(audioUrl ? { audioUrl } : wantVoice ? { voiceFailed: true } : {}) } },
      ]).returning();
      const ti = await touchInteraction(conv.id, (await intimacyCfg()).points.text);
      await accounts.touch(u.id);
      return { message: assistant!, balance: await ledger.balance(u.id), price, audioUrl, memoryReset: conv.justReset, intimacyUp: ti.levelUp };
    },

    /**
     * 用户发语音:识别成文字 → 角色回复(默认也用语音)。
     * 识别不出来、或者说的语言 / 方言不在支持列表里 → 角色用英语(文字 + 语音)说听不懂,请用支持的语言,并退还识别费。
     */
    async voice(input: { userId: string; characterId: string; audio: Buffer; mime: string; requestId: string; channel: "web" | "telegram" }) {
      const cfg = await mediaCfg();
      if (!cfg.voice.enabled) throw new AppError("VOICE_DISABLED", 403);
      if (soon.voice) throw new AppError("COMING_SOON", 403);
      const { u, c } = await charCheck(input.userId, input.characterId);
      if (input.audio.length < 32) throw new AppError("VOICE_EMPTY");
      const sec = await audioSeconds(input.audio, input.mime);
      if (sec > cfg.voice.maxInputSeconds + 1) throw new AppError("VOICE_TOO_LONG", 400, { maxSeconds: cfg.voice.maxInputSeconds });
      const conv = await ensureConversation(u.id, c.id);
      const again = await replied(conv.id, input.requestId);
      if (again) return { intimacyUp: null, memoryReset: false, understood: !again.meta.unintelligible, userMessage: again.userMessage!, message: again.message, audioUrl: again.meta.audioUrl ?? null, balance: await ledger.balance(u.id), language: String((again.userMessage?.meta as { lang?: string } | null)?.lang ?? "") };
      const sttId = `${input.requestId}:stt`;
      const stt = await runPaid({
        userId: u.id, requestId: sttId, feature: "chat_voice_in", price: cfg.voice.inputCredits,
        work: async () => {
          const started = Date.now();
          try { const r = await media.stt.transcribe(input.audio, input.mime); await logProvider(sttId, "chat_voice_in", r, "ok", started); return r; }
          catch (e) { await logProvider(sttId, "chat_voice_in", { provider: media.stt.name, model: media.stt.model }, e instanceof ProviderError ? e.kind : "error", started, (e as Error).message); throw e; }
        },
      });
      const saved = await saveMedia(input.audio, input.mime);
      const understood = !!stt.text && cfg.voice.supportedLanguages.includes(stt.language);
      if (!understood) {
        if (cfg.voice.refundUnintelligible) await ledger.refund(sttId, "unintelligible", { allowConfirmed: true });
        const audioUrl = await speak(u.id, c, cfg.voice.unintelligibleText, "en", `${input.requestId}:sorry`, 0);
        const [userMsg, assistant] = await db.insert(messages).values([
          { conversationId: conv.id, role: "user", kind: "voice", content: "", mediaUrl: saved.url, channel: input.channel, meta: { requestId: input.requestId, lang: stt.language, seconds: Math.round(sec), understood: false } },
          { conversationId: conv.id, role: "assistant", kind: "text", content: cfg.voice.unintelligibleText, channel: input.channel, meta: { requestId: input.requestId, audioUrl, unintelligible: true } },
        ]).returning();
        const ti = cfg.voice.refundUnintelligible ? null : await touchInteraction(conv.id, (await intimacyCfg()).points.voice); // 退了识别费就不算一次付费互动
        return { intimacyUp: ti?.levelUp ?? null, memoryReset: conv.justReset, understood: false, userMessage: userMsg!, message: assistant!, audioUrl, balance: await ledger.balance(u.id), language: stt.language };
      }
      const locale = replyLocale(stt.language, u.locale);
      const { text: reply, price } = await textReply(u, c, stt.text, locale, input.requestId);
      const audioUrl = cfg.voice.autoVoiceReplyToVoice ? await speak(u.id, c, reply, locale, `${input.requestId}:voice`, cfg.voice.replyCredits) : null;
      const [userMsg, assistant] = await db.insert(messages).values([
        { conversationId: conv.id, role: "user", kind: "voice", content: stt.text, mediaUrl: saved.url, channel: input.channel, creditsCost: cfg.voice.inputCredits, meta: { requestId: input.requestId, lang: stt.language, seconds: Math.round(sec), understood: true } },
        { conversationId: conv.id, role: "assistant", kind: "text", content: reply, channel: input.channel, creditsCost: price + (audioUrl ? cfg.voice.replyCredits : 0), meta: { requestId: input.requestId, ...(audioUrl ? { audioUrl } : {}) } },
      ]).returning();
      const ti = await touchInteraction(conv.id, (await intimacyCfg()).points.voice);
      await accounts.touch(u.id);
      return { intimacyUp: ti.levelUp, memoryReset: conv.justReset, understood: true, userMessage: userMsg!, message: assistant!, audioUrl, balance: await ledger.balance(u.id), language: stt.language };
    },

    /** 角色发照片:用户选模型(价格各不同),以角色头像为参考图保持同一张脸,可附一句要求(穿什么、在哪里) */
    async photo(input: { userId: string; characterId: string; requestId: string; channel: "web" | "telegram"; model?: string; prompt?: string }) {
      const { u, c } = await charCheck(input.userId, input.characterId);
      if (soon.chatPhoto) throw new AppError("COMING_SOON", 403);
      const cfg = await mediaCfg();
      const own = await ownPhotoModels(input.model);
      const enabled = cfg.imageModels.filter((m) => m.enabled);
      const picked = input.model ? enabled.find((m) => m.key === input.model) : enabled[0];
      const queue: { key: string; label: string; credits: number }[] = own ?? (picked ? [picked] : []);
      if (!queue.length) throw new AppError("MODEL_NOT_AVAILABLE", 400);
      const conv = await ensureConversation(u.id, c.id);
      const again = await replied(conv.id, input.requestId);
      if (again) return { intimacyUp: null, memoryReset: false, message: again.message, file: resolveLocal(again.message.mediaUrl ?? "")!, balance: await ledger.balance(u.id), price: 0 };
      const extra = (input.prompt ?? "").trim().slice(0, 300);
      // 改写提示词也要花上游的钱:余额不够付这张图就不改写
      if (extra && (await ledger.balance(u.id)).total < queue[0]!.credits) throw new AppError("INSUFFICIENT_CREDITS", 402);
      const promptId = `${input.requestId}:prompt`, promptStarted = Date.now();
      const kindOf = (e: unknown) => (e instanceof ProviderError ? e.kind : "error");
      const scene = await photoScene({
        look: c.imagePrompt || `${c.name}, portrait photo`, request: extra, chat: aiChat,
        onResult: (r) => logProvider(promptId, "photo_prompt", r, "ok", promptStarted),
        onFail: (e) => logProvider(promptId, "photo_prompt", { provider: aiChat.name, model: "-" }, kindOf(e), promptStarted, (e as Error).message),
      }).catch((e) => { throw e instanceof ProviderError && e.kind === "blocked" ? new AppError("CONTENT_BLOCKED", 502) : e; });
      const prompt = `${scene}. ${own ? "" : "Same person as the reference photo, consistent face. "}Adult (18+). Photorealistic.`;
      const ref = own ? null : await refImageOf(c);
      const shoot = (m: (typeof queue)[number], id: string) => runPaid({
        userId: u.id, requestId: id, feature: `photo_${m.key}`, price: m.credits,
        work: async () => {
          const started = Date.now();
          const failedAs = own ? { provider: deps.image.name, model: m.key } : { provider: picked!.provider, model: picked!.endpoint };
          try {
            const r = own ? await deps.image.image(prompt, m.key) : await media.image(picked!, prompt, ref);
            await logProvider(id, `photo_${m.key}`, r, "ok", started);
            return saveMedia(r.data, r.mime);
          } catch (e) {
            await logProvider(id, `photo_${m.key}`, failedAs, e instanceof ProviderError ? e.kind : "error", started, (e as Error).message);
            throw e;
          }
        },
      });
      let model = queue[0]!;
      let result: Awaited<ReturnType<typeof shoot>> | undefined;
      let failure: unknown;
      for (const [i, m] of queue.entries()) {
        try { result = await shoot(m, i ? `${input.requestId}:m${i + 1}` : input.requestId); model = m; break; } catch (e) {
          // 换到更贵的模型时余额不够:按上一个模型出错处理
          if (failure && e instanceof AppError && e.code === "INSUFFICIENT_CREDITS") break;
          failure = e;
          if (!(e instanceof AppError && e.code === "UPSTREAM_ERROR")) break; // 被拦截、超时、余额不足都不换
        }
      }
      if (!result) throw failure;
      const price = model.credits;
      const [m] = await db.insert(messages).values({
        conversationId: conv.id, role: "assistant", kind: "image", content: extra, mediaUrl: result.url, channel: input.channel, creditsCost: price, meta: { requestId: input.requestId, model: model.key, modelLabel: model.label },
      }).returning();
      const ti = await touchInteraction(conv.id, (await intimacyCfg()).points.photo);
      return { intimacyUp: ti.levelUp, memoryReset: conv.justReset, message: m!, file: result.file, balance: await ledger.balance(u.id), price };
    },

    /**
     * 角色短片:用户选模型和时长(按秒收费),以角色头像为第一帧。
     * 时长上限 = 会员等级上限(免费 5 / 标准 10 / 白银 15 / 黄金 20 / 钻石 30 秒)和模型上限取小。
     * 先预扣积分并返回「生成中」消息;后台任务完成后确认扣费,失败或超时自动退还。
     */
    async video(input: { userId: string; characterId: string; model: string; seconds: number; prompt?: string; requestId: string; channel: "web" | "telegram" }) {
      const { u, c } = await charCheck(input.userId, input.characterId);
      if (soon.chatVideo) throw new AppError("COMING_SOON", 403);
      const cfg = await mediaCfg();
      const model = cfg.videoModels.find((m) => m.enabled && m.key === input.model);
      if (!model) throw new AppError("MODEL_NOT_AVAILABLE", 400);
      if (!cfg.videoDurations.includes(input.seconds)) throw new AppError("INVALID_DURATION", 400);
      const tier = await canvas.userTier(u.id);
      if (input.seconds > tier.maxSeconds) throw new AppError("DURATION_LOCKED", 403, { maxSeconds: tier.maxSeconds, next: tier.next });
      if (input.seconds > model.maxSeconds) throw new AppError("DURATION_NOT_SUPPORTED", 400, { maxSeconds: model.maxSeconds });
      if (!(await refImageOf(c))) throw new AppError("NO_REFERENCE_IMAGE", 400);
      const conv = await ensureConversation(u.id, c.id);
      const [dup] = await db.select().from(messages).where(and(eq(messages.conversationId, conv.id), sql`${messages.meta}->>'requestId' = ${input.requestId}`));
      if (dup) return { message: dup, balance: await ledger.balance(u.id), price: dup.creditsCost };
      const price = Math.ceil(model.creditsPerSec * input.seconds);
      let h;
      try { h = await ledger.hold(u.id, price, input.requestId, `video_${model.key}`); } catch (e) { insufficient(e); }
      if (!h!.fresh) throw new AppError("DUPLICATE_REQUEST", 409);
      const extra = (input.prompt ?? "").trim().slice(0, 300);
      const [m] = await db.insert(messages).values({
        conversationId: conv.id, role: "assistant", kind: "video", content: extra, channel: input.channel, creditsCost: price, status: "pending",
        meta: { model: model.key, modelLabel: model.label, seconds: input.seconds, requestId: input.requestId, prompt: extra, userId: u.id, characterId: c.id, queuedAt: Date.now() },
      }).returning();
      const ti = await touchInteraction(conv.id, Math.ceil(input.seconds / 5) * (await intimacyCfg()).points.videoPer5s); // 预扣了积分就算一次付费互动
      return { intimacyUp: ti.levelUp, memoryReset: conv.justReset, message: m!, balance: await ledger.balance(u.id), price };
    },

    async messageById(userId: string, id: string) {
      const [m] = await db.select({ m: messages, uid: conversations.userId }).from(messages).innerJoin(conversations, eq(conversations.id, messages.conversationId)).where(eq(messages.id, id));
      if (!m || m.uid !== userId) throw new AppError("NOT_FOUND", 404);
      return m.m;
    },

    /**
     * 服务在生成途中重启 / 崩溃时,已经预扣的积分没人处理:超过 15 分钟的退还给用户(正常生成最多 3 分钟)。
     * 还在排队或生成的视频有自己的后台任务和超时,这里只管「扣了积分但任务没建成」的。知音嵌入版(attune: 开头)另有规则,不动。
     */
    async refundInterrupted(minutes = 15) {
      const rows = await db.select().from(holds).where(and(eq(holds.status, "held"), lt(holds.createdAt, new Date(Date.now() - minutes * 60_000)), sql`${holds.requestId} not like 'attune:%'`, or(
        inArray(holds.feature, ["chat", "chat_voice_in", "chat_voice_reply", "canvas_companion", "attune_create", "attune_message", "attune_gift"]),
        sql`${holds.feature} like 'photo%'`, sql`${holds.feature} like 'canvas_image%'`,
        and(sql`${holds.feature} like 'video%'`, sql`not exists (select 1 from messages m where m.status = 'pending' and m.meta->>'requestId' = ${holds.requestId})`),
        and(sql`${holds.feature} like 'canvas_video%'`, sql`not exists (select 1 from canvas_creations c where c.status in ('queued','running') and c.request_id = ${holds.requestId})`),
      )));
      let n = 0;
      for (const h of rows) {
        try {
          await ledger.refund(h.requestId, "interrupted"); n++;
          if (h.feature.startsWith("canvas_")) await db.update(canvasCreations).set({ status: "failed", error: "error", finishedAt: new Date() }).where(and(inArray(canvasCreations.requestId, [h.requestId, h.requestId.replace(/:m\d$/, "")]), inArray(canvasCreations.status, ["queued", "running"])));
        } catch (e) { console.error("[ledger] refund interrupted", h.requestId, e); }
      }
      return n;
    },

    /** 视频后台任务:排队的开始生成,生成中的查询结果。返回本轮完成 / 失败的消息(用来通知 Telegram 用户) */
    async videoTick() {
      const cfg = await mediaCfg();
      const pending = await db.select({ m: messages, uid: conversations.userId }).from(messages).innerJoin(conversations, eq(conversations.id, messages.conversationId))
        .where(and(eq(messages.status, "pending"), eq(messages.kind, "video"))).orderBy(asc(messages.createdAt));
      const finished: { message: typeof messages.$inferSelect; userId: string; ok: boolean }[] = [];
      const fail = async (row: typeof pending[number], kind: string, msg: string) => {
        const meta = row.m.meta as Record<string, unknown>;
        await ledger.refund(String(meta.requestId), kind).catch(() => {});
        const [m] = await db.update(messages).set({ status: "failed", meta: { ...meta, error: kind, errorMessage: msg.slice(0, 200) } }).where(eq(messages.id, row.m.id)).returning();
        finished.push({ message: m!, userId: row.uid, ok: false });
      };
      const modelOf = (key: unknown) => cfg.videoModels.find((x) => x.key === key);
      const running = pending.filter((r) => (r.m.meta as any).taskId);
      for (const row of running) try {
        const meta = row.m.meta as Record<string, any>;
        const model = modelOf(meta.model);
        if (!model) { await fail(row, "error", "model removed"); continue; }
        if (Date.now() - Number(meta.startedAt ?? 0) > cfg.videoTimeoutMinutes * 60_000) { await fail(row, "timeout", "video timeout"); continue; }
        const r = await media.videoPoll(model, String(meta.taskId)).catch((e) => ({ status: "failed" as const, kind: "error" as const, message: String(e?.message ?? e) }));
        if (r.status === "running") continue;
        if (r.status === "failed") {
          await logProvider(String(meta.requestId), `video_${model.key}`, { provider: model.provider, model: model.endpoint }, r.kind, Number(meta.startedAt), r.message);
          await fail(row, r.kind, r.message); continue;
        }
        const saved = await saveMedia(r.data, r.mime);
        await ledger.confirm(String(meta.requestId));
        await affiliate.releaseForBuyer(row.uid).catch(() => {});
        await logProvider(String(meta.requestId), `video_${model.key}`, { provider: media.live ? model.provider : "mock", model: model.endpoint, costUsdMicros: r.costUsdMicros }, "ok", Number(meta.startedAt));
        const [m] = await db.update(messages).set({ status: "done", mediaUrl: saved.url, meta: { ...meta, doneAt: Date.now() } }).where(eq(messages.id, row.m.id)).returning();
        finished.push({ message: m!, userId: row.uid, ok: true });
      } catch (e) { console.error("[chat] video", row.m.id, e); } // 一条出错不影响其他人的;下一轮再试,超时后退还
      let slots = cfg.videoConcurrency - running.length;
      for (const row of pending.filter((r) => !(r.m.meta as any).taskId)) {
        if (slots <= 0) break;
        const meta = row.m.meta as Record<string, any>;
        const model = modelOf(meta.model);
        const c = await chars.byId(String(meta.characterId));
        const ref = c ? await refImageOf(c) : null;
        if (!model || !c || !ref) { await fail(row, "error", "model or character unavailable"); continue; }
        const prompt = `${c.imagePrompt || `${c.name}, portrait`}. ${meta.prompt || "She/he looks at the camera, smiles warmly, natural subtle movement, gentle camera push-in"}. Same person as the first frame. Adult (18+).`;
        try {
          const taskId = await media.videoStart(model, { prompt, ref, seconds: Number(meta.seconds) });
          await db.update(messages).set({ meta: { ...meta, taskId, startedAt: Date.now() } }).where(eq(messages.id, row.m.id));
          slots--;
        } catch (e) {
          const kind = e instanceof ProviderError ? e.kind : "error";
          await logProvider(String(meta.requestId), `video_${model.key}`, { provider: model.provider, model: model.endpoint }, kind, Date.now(), (e as Error).message);
          await fail(row, kind, (e as Error).message);
        }
      }
      return finished;
    },
  };

  // ========== 充值 ==========
  const lastRefresh = new Map<string, number>(); // 订单 → 上次主动查询的时间
  const billing = {
    async packages() {
      return db.select().from(creditPackages).where(eq(creditPackages.isActive, true)).orderBy(asc(creditPackages.sort));
    },
    /** 用户现在能选的币种:填了收款地址、开着、支付服务已配置。null = 这个支付方式不用选币(模拟支付) */
    async payCoins() {
      const c = deps.payments.crypto;
      if (!c) return null;
      if (!c.ready) return [];
      const s = await settings.get("crypto_payout");
      return PAY_COINS.filter((p) => s[p.address] && s.coins[p.key]).map(({ key, coin, network }) => ({ key, coin, network }));
    },
    async createOrder(input: { userId: string; packageId: string; channel: "web" | "telegram"; provider?: "telegram_stars"; payCoin?: string }) {
      const u = await assertCanUse(input.userId);
      await accounts.requireVerifiedEmail(u.id);
      const [p] = await db.select().from(creditPackages).where(eq(creditPackages.id, input.packageId));
      if (!p || !p.isActive) throw new AppError("PACKAGE_NOT_FOUND", 404);
      const providerName = input.provider ?? deps.payments.name;
      const crypto = input.provider ? undefined : deps.payments.crypto;
      const coin = crypto && PAY_COINS.find((c) => c.key === input.payCoin);
      if (crypto && !(coin && (await billing.payCoins())!.some((c) => c.key === coin.key))) throw new AppError("PAY_COIN_UNAVAILABLE", 409);
      const [o] = await db.insert(orders).values({
        userId: u.id, packageId: p.id, channel: input.channel, provider: providerName,
        amountUsdCents: p.priceUsdCents, credits: p.credits, bonusCredits: p.bonusCredits,
      }).returning();
      if (providerName === "telegram_stars") return { order: o!, payUrl: null };
      if (crypto && coin) {
        const payoutAddress = (await settings.get("crypto_payout"))[coin.address];
        try {
          const { paymentId, ...pay } = await crypto.create({ orderId: o!.id, amountUsdCents: p.priceUsdCents, description: `${p.credits} credits`, coin: coin.key, payoutAddress });
          const payUrl = `${deps.webUrl ?? ""}/pay/${o!.id}`;
          const [o2] = await db.update(orders).set({ payUrl, providerOrderId: paymentId, payCurrency: coin.key, payDetails: { coin: coin.key, payoutAddress, ...pay } }).where(eq(orders.id, o!.id)).returning();
          return { order: o2!, payUrl };
        } catch (e) {
          await db.update(orders).set({ status: "failed" }).where(eq(orders.id, o!.id));
          console.error("[pay] 建立付款失败", o!.id, (e as Error).message);
          throw new AppError(e instanceof PaymentError ? e.code : "PAYMENT_UNAVAILABLE", 502);
        }
      }
      const inv = await deps.payments.createInvoice({ orderId: o!.id, amountUsdCents: p.priceUsdCents, description: `${p.name} · ${p.credits} credits` });
      const [o2] = await db.update(orders).set({ payUrl: inv.payUrl, providerOrderId: inv.providerOrderId }).where(eq(orders.id, o!.id)).returning();
      return { order: o2!, payUrl: inv.payUrl };
    },
    /** 付款页打开时主动查一次支付服务,防止到账通知丢了(同一订单 20 秒内只查一次) */
    async refreshOrder(o: typeof orders.$inferSelect) {
      const c = deps.payments.crypto;
      if (!c?.ready || o.provider !== deps.payments.name || !o.payDetails || !o.providerOrderId || ["paid", "refunded", "failed"].includes(o.status)) return o;
      if (Date.now() - (lastRefresh.get(o.id) ?? 0) < 20_000) return o;
      if (lastRefresh.size > 5000) lastRefresh.clear();
      lastRefresh.set(o.id, Date.now());
      try {
        const s = await c.status(o.providerOrderId);
        return (await billing.applyPaymentUpdate({ provider: o.provider, eventKey: `${s.paymentId}:${s.status}`, orderId: o.id, ...s })).order;
      } catch (e) {
        console.error("[pay] 查询付款状态失败", o.id, (e as Error).message);
        return o;
      }
    },
    async orderById(id: string) {
      const [o] = await db.select().from(orders).where(eq(orders.id, id));
      return o;
    },
    async myOrders(userId: string) {
      return db.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.createdAt)).limit(50);
    },
    /** 后台退款 / 拒付处理:订单标记退款,扣回积分(余额不够就扣到 0)和相关佣金。 */
    async refundOrder(adminId: string, orderId: string, reason: string, ip?: string) {
      if (!reason.trim()) throw new AppError("REASON_REQUIRED");
      const o = await billing.orderById(orderId);
      if (!o) throw new AppError("ORDER_NOT_FOUND", 404);
      if (o.status !== "paid") throw new AppError("ORDER_NOT_PAID", 409);
      const back = await takeBack(o, reason, adminId);
      if (!back) throw new AppError("ORDER_NOT_PAID", 409);
      const { takeP, clawed } = back;
      await audit(adminId, "order.refund", { type: "order", id: o.id }, { status: "paid" }, { status: "refunded", reason, creditsTaken: takeP, clawedCommissions: clawed }, ip);
      return { creditsTaken: takeP, uncovered: o.credits - takeP, clawedCommissions: clawed };
    },

    /**
     * 支付回调统一入口(签名已在调用方校验)。可重复调用:同一订单只会到账一次。
     */
    async applyPaymentUpdate(input: {
      provider: string; eventKey: string; orderId: string; status: OrderStatus; payload?: unknown;
      payCurrency?: string; txHash?: string; paidAmount?: number; expectedAmount?: number; providerOrderId?: string;
      paymentId?: string; parentPaymentId?: string;
    }) {
      const [fresh] = await db.insert(paymentEvents).values({ provider: input.provider, eventKey: input.eventKey, payload: input.payload ?? null }).onConflictDoNothing().returning({ id: paymentEvents.id });
      const o = await billing.orderById(input.orderId);
      if (!o) throw new AppError("ORDER_NOT_FOUND", 404);
      if (o.provider !== input.provider) throw new AppError("PROVIDER_MISMATCH", 400);

      let status = input.status;
      const pay = o.payDetails;
      // 自己建的链上付款:编号、币种都要和下单时一致。对不上的(转错币、往旧地址又付一次)不自动加积分,留记录给后台人工处理
      if (pay && (input.paymentId !== o.providerOrderId || input.parentPaymentId || input.payCurrency?.toLowerCase() !== pay.coin)) {
        if (fresh) await audit(null, "payment.needs_review", { type: "order", id: o.id }, { paymentId: o.providerOrderId, coin: pay.coin, amount: pay.payAmount }, { paymentId: input.paymentId, parentPaymentId: input.parentPaymentId, coin: input.payCurrency, amount: input.paidAmount, status });
        return { order: o, credited: false };
      }
      const expected = pay ? Number(pay.payAmount) : input.expectedAmount; // 应付金额以下单时记录的为准
      if ((status === "partially_paid" || (pay && status === "paid")) && (pay || (input.paidAmount && expected))) {
        const tol = (await settings.get("payments")).underpay_tolerance_pct;
        status = (input.paidAmount ?? 0) >= expected! * (1 - tol / 100) ? "paid" : "partially_paid";
      }
      if (o.status === "refunded") return { order: o, credited: false };
      if (status === "refunded" && o.status === "paid") {
        const back = await takeBack(o, `provider:${input.provider}`, "system");
        if (back) await audit(null, "order.refund", { type: "order", id: o.id }, { status: "paid" }, { status: "refunded", reason: `provider:${input.provider}`, creditsTaken: back.takeP, clawedCommissions: back.clawed });
        return { order: { ...o, status: "refunded" }, credited: false };
      }
      if (o.status === "paid" && status !== "refunded") {
        await fulfil(o.id); // 幂等补发
        return { order: o, credited: false };
      }
      const [updated] = await db.update(orders).set({
        status, payCurrency: input.payCurrency ?? o.payCurrency, txHash: input.txHash ?? o.txHash, raw: input.payload ?? o.raw,
        ...(input.providerOrderId ? { providerOrderId: input.providerOrderId } : {}),
        ...(status === "paid" ? { paidAt: new Date() } : {}),
      }).where(and(eq(orders.id, o.id), sql`${orders.status} not in ('paid','refunded')`)).returning(); // 同时到达的「确认中」通知不能盖掉「已付款」
      if (!updated) { await fulfil(o.id); return { order: (await billing.orderById(o.id))!, credited: false }; }
      if (status === "paid") {
        await fulfil(o.id);
        return { order: updated!, credited: true };
      }
      return { order: updated!, credited: false };
    },
  };

  /** 订单退款:标记退款,扣回积分(余额不够就扣到 0)和相关佣金。已经退过的返回 null */
  async function takeBack(o: typeof orders.$inferSelect, reason: string, by: string) {
    const [mine] = await db.update(orders).set({ status: "refunded" }).where(and(eq(orders.id, o.id), eq(orders.status, "paid"))).returning();
    if (!mine) return null;
    const bal = await ledger.balance(o.userId);
    const takeP = Math.min(bal.purchased, o.credits);
    if (takeP > 0) await ledger.adminAdjust(o.userId, -takeP, "purchased", `refund:${o.id}`, `order refund: ${reason}`, by);
    const takeR = Math.min(bal.reward, o.bonusCredits);
    if (takeR > 0) await ledger.adminAdjust(o.userId, -takeR, "reward", `refund-bonus:${o.id}`, `order refund: ${reason}`, by);
    return { takeP, clawed: await affiliate.clawbackOrder(o.id, reason) };
  }

  async function fulfil(orderId: string) {
    const o = await billing.orderById(orderId);
    if (!o || o.status !== "paid") return;
    if (o.credits > 0) await ledger.creditPurchased(o.userId, o.credits, `order:${o.id}`, { type: "order", id: o.id });
    if (o.bonusCredits > 0) {
      const days = (await settings.get("payments")).package_bonus_valid_days;
      await ledger.grantReward(o.userId, o.bonusCredits, `order-bonus:${o.id}`, "package_bonus", days);
    }
    // 会员卡:购买后获得画布等级
    const [pkg] = await db.select().from(creditPackages).where(eq(creditPackages.id, o.packageId));
    if (pkg?.tierGrant && pkg.tierDays > 0) await canvas.grantMembership(o.userId, pkg.tierGrant, pkg.tierDays, o.id);
    // 被邀请人首充加送(不计入联盟 35%,属于用户优惠)
    const prof = await affiliate.profile(o.userId);
    if (prof?.referrerId && !prof.selfReferral) {
      const [first] = await db.select({ id: orders.id }).from(orders).where(and(eq(orders.userId, o.userId), eq(orders.status, "paid"))).orderBy(asc(orders.paidAt), asc(orders.createdAt)).limit(1);
      const pct = (await settings.get("affiliate")).inviteeFirstTopupBonusPct;
      if (first?.id === o.id && pct > 0) {
        const n = Math.floor((o.credits * pct) / 100);
        if (n > 0) await ledger.grantReward(o.userId, n, `invitee-bonus:${o.id}`, "invitee_first_topup", (await settings.get("credits")).inviteeBonusValidDays);
      }
    }
    try {
      await affiliate.onOrderPaid(o.id);
    } catch (e) {
      console.error("[affiliate] commission failed", o.id, e);
      await db.insert(auditLogs).values({ adminId: null, action: "affiliate.error", targetType: "order", targetId: o.id, after: { error: (e as Error).message } });
    }
  }

  // ========== 公告 ==========
  const notices = {
    async activeFor(opts: { placement: string; user?: { id: string; locale: string; country: string | null } | null; locale: string }) {
      const now = new Date();
      const rows = await db.select().from(announcements)
        .where(and(lt(announcements.startsAt, now), or(isNull(announcements.endsAt), gte(announcements.endsAt, now))))
        .orderBy(desc(announcements.pinned), desc(announcements.startsAt));
      let paying = false;
      if (opts.user) {
        const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(orders).where(and(eq(orders.userId, opts.user.id), eq(orders.status, "paid")));
        paying = Number(n) > 0;
      }
      const acked = opts.user
        ? new Set((await db.select().from(announcementAcks).where(eq(announcementAcks.userId, opts.user.id))).map((a) => a.announcementId))
        : new Set<string>();
      return rows.filter((a) => {
        if (!a.placements.includes(opts.placement)) return false;
        const au = a.audience ?? {};
        if (au.locales?.length && !au.locales.includes(opts.locale)) return false;
        if (au.countries?.length && !(opts.user?.country && au.countries.includes(opts.user.country))) return false;
        if (au.segment === "paying" && !paying) return false;
        if (au.segment === "free" && paying) return false;
        return true;
      }).map((a) => ({
        id: a.id, type: a.type, title: pick(a.title, opts.locale), body: pick(a.body, opts.locale),
        requireAck: a.requireAck, acked: acked.has(a.id), pinned: a.pinned,
      }));
    },
    async ack(announcementId: string, userId: string) {
      await db.insert(announcementAcks).values({ announcementId, userId }).onConflictDoNothing();
    },
    /** 需要推送到 Telegram、尚未推送的公告。 */
    async pendingTelegram() {
      const now = new Date();
      const rows = await db.select().from(announcements)
        .where(and(isNull(announcements.telegramSentAt), lt(announcements.startsAt, now), or(isNull(announcements.endsAt), gte(announcements.endsAt, now))));
      return rows.filter((a) => a.placements.includes("telegram"));
    },
    async telegramRecipients(a: typeof announcements.$inferSelect) {
      const rows = await db.select({ id: users.id, telegramId: users.telegramId, locale: users.locale, country: users.country })
        .from(users).where(and(isNotNull(users.telegramId), eq(users.status, "active"), isNotNull(users.ageConfirmedAt)));
      const au = a.audience ?? {};
      return rows.filter((r) => (!au.locales?.length || au.locales.includes(r.locale)) && (!au.countries?.length || (r.country && au.countries.includes(r.country))));
    },
    async markTelegramSent(id: string, n: number) {
      await db.update(announcements).set({ telegramSentAt: new Date(), telegramSentCount: n }).where(eq(announcements.id, id));
    },
  };

  // ========== 后台 ==========
  const audit = async (adminId: string | null, action: string, target?: { type: string; id: string }, before?: unknown, after?: unknown, ip?: string) => {
    await db.insert(auditLogs).values({ adminId, action, targetType: target?.type, targetId: target?.id, before: before ?? null, after: after ?? null, ip });
  };

  /** 官方数字人和大众情人的角色是同一张脸:角色换了形象图,正在用旧图的官方数字人一起换(用户自己的主播不动) */
  async function hostsFollowLook(from: string, to: string) {
    if (!from || !to || from === to) return;
    const hosts = await db.update(attuneHosts).set({ avatarUrl: to }).where(and(eq(attuneHosts.avatarUrl, from), isNull(attuneHosts.ownerId))).returning();
    for (const h of hosts) await render.ensureHost(h);
  }

  const portraitModels = async () => inOrder(portraits.models ?? [], (await settings.get("ai_models")).image);

  const adminSvc = {
    async login(email: string, password: string) {
      const [a] = await db.select().from(admins).where(eq(admins.email, email.trim().toLowerCase()));
      if (!a || !verifyPassword(password, a.passwordHash)) throw new AppError("INVALID_LOGIN", 401);
      return a;
    },
    async byId(id: string) {
      const [a] = await db.select().from(admins).where(eq(admins.id, id));
      return a;
    },
    async ensureAdmin(email: string, password: string, role = "super") {
      const e = email.trim().toLowerCase();
      const [a] = await db.select().from(admins).where(eq(admins.email, e));
      if (a) return a;
      const [n] = await db.insert(admins).values({ email: e, passwordHash: hashPassword(password), role }).returning();
      return n!;
    },
    async setTotp(adminId: string, secret: string | null, enabled: boolean) {
      await db.update(admins).set({ totpSecret: secret, totpEnabled: enabled }).where(eq(admins.id, adminId));
    },

    /** 首页数据:今日 / 昨日 / 累计。channel: all | web | telegram */
    async dashboard(channel: "all" | "web" | "telegram" = "all") {
      const today = startOfDay();
      const yesterday = startOfDay(new Date(), -1);
      const userCh = channel === "all" ? sql`true` : sql`${users.source} = ${channel}`;
      const orderCh = channel === "all" ? sql`true` : sql`${orders.channel} = ${channel}`;
      const range = (col: any, from?: Date, to?: Date) =>
        from && to ? sql`${col} >= ${from.toISOString()} and ${col} < ${to.toISOString()}` : from ? sql`${col} >= ${from.toISOString()}` : sql`true`;

      async function metric(from?: Date, to?: Date) {
        const [reg] = await db.select({ n: count() }).from(users).where(sql`${userCh} and ${range(users.createdAt, from, to)} and ${users.status} <> 'merged'`);
        const [o] = await db.select({
          orders: count(),
          amount: sql<number>`coalesce(sum(${orders.amountUsdCents}),0)::int`,
          paidOrders: sql<number>`count(*) filter (where ${orders.status} = 'paid')::int`,
          paidAmount: sql<number>`coalesce(sum(${orders.amountUsdCents}) filter (where ${orders.status} = 'paid'),0)::int`,
          payingUsers: sql<number>`count(distinct ${orders.userId}) filter (where ${orders.status} = 'paid')::int`,
        }).from(orders).where(sql`${orderCh} and ${range(orders.createdAt, from, to)}`);
        const [spend] = await db.select({ n: sql<number>`coalesce(-sum(${ledgerEntries.purchasedDelta} + ${ledgerEntries.rewardDelta}),0)::int` })
          .from(ledgerEntries).where(sql`${ledgerEntries.type} in ('hold','refund') and ${range(ledgerEntries.createdAt, from, to)}`);
        const ordersN = Number(o!.orders);
        return {
          registrations: Number(reg!.n), payingUsers: Number(o!.payingUsers), orders: ordersN, paidOrders: Number(o!.paidOrders),
          amountUsdCents: Number(o!.amount), paidAmountUsdCents: Number(o!.paidAmount),
          paySuccessRate: ordersN ? Math.round((Number(o!.paidOrders) / ordersN) * 1000) / 10 : null,
          creditsSpent: Number(spend!.n),
        };
      }
      const [t, y, all] = await Promise.all([metric(today), metric(yesterday, today), metric()]);
      const countries = await db.select({ country: users.country, n: count() }).from(users)
        .where(sql`${userCh} and ${users.status} <> 'merged'`).groupBy(users.country).orderBy(desc(count())).limit(20);
      const channels = await db.select({ source: users.source, n: count() }).from(users).where(sql`${users.status} <> 'merged'`).groupBy(users.source);
      const byProvider = await db.select({
        provider: orders.provider, orders: count(),
        paid: sql<number>`count(*) filter (where ${orders.status} = 'paid')::int`,
      }).from(orders).where(range(orders.createdAt, startOfDay(new Date(), -6))).groupBy(orders.provider);
      return {
        today: t, yesterday: y, total: all,
        countries: countries.map((c) => ({ country: c.country ?? "??", users: Number(c.n) })),
        channels: channels.map((c) => ({ source: c.source, users: Number(c.n) })),
        paymentChannels7d: byProvider.map((p) => ({ provider: p.provider, orders: Number(p.orders), paid: Number(p.paid), rate: Number(p.orders) ? Math.round((Number(p.paid) / Number(p.orders)) * 1000) / 10 : null })),
        upstream24h: await db.select({ provider: providerCalls.provider, feature: providerCalls.feature, status: providerCalls.status, n: count() })
          .from(providerCalls).where(range(providerCalls.createdAt, new Date(Date.now() - 86400_000))).groupBy(providerCalls.provider, providerCalls.feature, providerCalls.status),
      };
    },

    async listUsers(q: { search?: string; source?: string; status?: string; page?: number }) {
      const page = Math.max(1, q.page ?? 1);
      const conds = [sql`${users.status} <> 'merged'`];
      if (q.search) conds.push(or(ilike(users.email, `%${q.search}%`), ilike(users.displayName, `%${q.search}%`), ilike(users.telegramUsername, `%${q.search}%`))!);
      if (q.source) conds.push(eq(users.source, q.source));
      if (q.status) conds.push(eq(users.status, q.status));
      const where = and(...conds);
      const rows = await db.select({
        id: users.id, email: users.email, displayName: users.displayName, telegramId: users.telegramId, telegramUsername: users.telegramUsername,
        source: users.source, status: users.status, country: users.country, locale: users.locale, createdAt: users.createdAt, lastActiveAt: users.lastActiveAt,
        google: sql<boolean>`${users.googleSub} is not null`, emailVerified: sql<boolean>`${users.emailVerifiedAt} is not null`,
        purchased: sql<number>`coalesce((select purchased from wallets w where w.user_id = ${users.id}),0)`,
        reward: sql<number>`coalesce((select reward from wallets w where w.user_id = ${users.id}),0)`,
        paidUsdCents: sql<number>`coalesce((select sum(amount_usd_cents) from orders o where o.user_id = ${users.id} and o.status='paid'),0)::int`,
      }).from(users).where(where).orderBy(desc(users.createdAt)).limit(50).offset((page - 1) * 50);
      const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(users).where(where);
      return { rows, total: Number(n), page };
    },

    async userDetail(id: string) {
      const u = await accounts.byId(id);
      if (!u) throw new AppError("USER_NOT_FOUND", 404);
      const { passwordHash: _ph, ...safe } = u;
      return {
        user: safe,
        balance: await ledger.balance(id),
        ledger: await db.select().from(ledgerEntries).where(eq(ledgerEntries.userId, id)).orderBy(desc(ledgerEntries.createdAt)).limit(100),
        orders: await db.select().from(orders).where(eq(orders.userId, id)).orderBy(desc(orders.createdAt)).limit(50),
        ageConfirmations: await db.select().from(ageConfirmations).where(eq(ageConfirmations.userId, id)).orderBy(desc(ageConfirmations.createdAt)),
        conversations: await (async () => {
          const icfg = await intimacyCfg();
          const rows = await db.select({ conv: conversations, name: characters.name }).from(conversations).leftJoin(characters, eq(characters.id, conversations.characterId)).where(eq(conversations.userId, id));
          return rows.map(({ conv, name }) => {
            const it = intimacyInfo(conv, icfg, "zh-CN");
            return { characterId: conv.characterId, name, lastMessageAt: conv.lastMessageAt, lastInteractionAt: conv.lastInteractionAt, memorySince: conv.memorySince, resetCount: conv.resetCount, lastResetAt: conv.lastResetAt, intimacy: it.value, intimacyLevel: `${it.emoji} ${it.name}`, intimacyToday: it.todayGained };
          });
        })(),
      };
    },

    async setUserStatus(adminId: string, id: string, status: "active" | "banned", ip?: string) {
      const u = await accounts.byId(id);
      if (!u) throw new AppError("USER_NOT_FOUND", 404);
      await db.update(users).set({ status }).where(eq(users.id, id));
      await audit(adminId, `user.${status === "banned" ? "ban" : "unban"}`, { type: "user", id }, { status: u.status }, { status }, ip);
    },

    async adjustCredits(adminId: string, userId: string, delta: number, bucket: "purchased" | "reward", reason: string, requestId: string, ip?: string) {
      const before = await ledger.balance(userId);
      await ledger.adminAdjust(userId, delta, bucket, requestId, reason, adminId, (await settings.get("credits")).adminGrantValidDays).catch((e) => {
        if ((e as Error).message === "LEDGER_NEGATIVE_BALANCE") throw new AppError("LEDGER_NEGATIVE_BALANCE", 400, { available: before[bucket] }); // 扣得比余额多
        throw e;
      });
      const after = await ledger.balance(userId);
      await audit(adminId, "user.adjust_credits", { type: "user", id: userId }, before, { ...after, delta, bucket, reason }, ip);
      return after;
    },

    async listOrders(q: { status?: string; provider?: string; channel?: string; page?: number }) {
      const page = Math.max(1, q.page ?? 1);
      const conds = [sql`true`];
      if (q.status) conds.push(eq(orders.status, q.status));
      if (q.provider) conds.push(eq(orders.provider, q.provider));
      if (q.channel) conds.push(eq(orders.channel, q.channel));
      const where = and(...conds);
      const rows = await db.select({
        id: orders.id, userId: orders.userId, email: users.email, telegramUsername: users.telegramUsername, channel: orders.channel,
        provider: orders.provider, status: orders.status, amountUsdCents: orders.amountUsdCents, credits: orders.credits, bonusCredits: orders.bonusCredits,
        payCurrency: orders.payCurrency, payoutAddress: sql<string | null>`${orders.payDetails}->>'payoutAddress'`, txHash: orders.txHash, createdAt: orders.createdAt, paidAt: orders.paidAt,
      }).from(orders).leftJoin(users, eq(users.id, orders.userId)).where(where).orderBy(desc(orders.createdAt)).limit(50).offset((page - 1) * 50);
      const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(orders).where(where);
      return { rows, total: Number(n), page };
    },

    // ----- 角色 -----
    async listCharacters() { return db.select().from(characters).where(isNull(characters.ownerId)).orderBy(asc(characters.sort), asc(characters.name)); },
    async saveCharacter(adminId: string, input: Partial<typeof characters.$inferInsert> & { slug: string; name: string; persona: string }, id?: string, ip?: string) {
      if (!/^[a-z0-9-]{2,40}$/.test(input.slug)) throw new AppError("INVALID_SLUG");
      if (input.age && input.age > 0 && input.age < 18) throw new AppError("AGE_UNDER_18"); // 硬规则:角色必须成年
      const catIds = [...new Set(input.categoryIds ?? [])];
      if (catIds.length) {
        const found = await db.select({ id: characterCategories.id }).from(characterCategories).where(inArray(characterCategories.id, catIds));
        if (found.length !== catIds.length) throw new AppError("CATEGORY_NOT_FOUND");
      }
      const values = {
        slug: input.slug, name: input.name, persona: input.persona, tagline: input.tagline ?? {}, greeting: input.greeting ?? {},
        imagePrompt: input.imagePrompt ?? "", avatarUrl: input.avatarUrl ?? "", tags: input.tags ?? [], isActive: input.isActive ?? true, sort: input.sort ?? 0,
        categoryIds: catIds, age: input.age ?? 0, personality: input.personality ?? "", knowledge: input.knowledge ?? "", featured: input.featured ?? false, voiceId: input.voiceId ?? "",
      };
      const [taken] = await db.select({ id: characters.id }).from(characters).where(eq(characters.slug, input.slug));
      if (taken && taken.id !== id) throw new AppError("SLUG_TAKEN", 409);
      if (id) {
        const before = await chars.byId(id);
        const [c] = await db.update(characters).set(values).where(eq(characters.id, id)).returning();
        await audit(adminId, "character.update", { type: "character", id }, before, c, ip);
        if (before && !before.ownerId) await hostsFollowLook(before.avatarUrl, values.avatarUrl);
        return c;
      }
      const [c] = await db.insert(characters).values(values).returning();
      await audit(adminId, "character.create", { type: "character", id: c!.id }, null, c, ip);
      return c;
    },

    // ----- 角色形象图(写实照片)-----
    portraitLive: portraits.name !== "mock",
    /** 生成形象图时先用哪个模型(按后台的图片模型顺序) */
    async portraitStatus() {
      const [first] = await portraitModels();
      return { provider: portraits.name, model: first?.key ?? portraits.model ?? "", live: adminSvc.portraitLive, usdPerImage: first?.usd ?? portraits.usdPerImage ?? 0 };
    },
    /** 生成一张形象图,只返回地址,不改角色(后台编辑框里先预览,点保存才生效) */
    async previewPortrait(input: { imagePrompt: string; age: number }) {
      const prompt = portraitPrompt(input);
      const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(providerCalls)
        .where(and(eq(providerCalls.feature, "character_portrait"), gte(providerCalls.createdAt, new Date(Date.now() - 86400_000))));
      if (Number(n) >= PORTRAIT_DAILY_LIMIT) throw new AppError("PORTRAIT_DAILY_LIMIT", 429);
      const requestId = `portrait:${crypto.randomUUID()}`, started = Date.now();
      let r;
      const kindOf = (e: unknown) => (e instanceof ProviderError ? e.kind : "error");
      try { r = await imageInOrder({ ...portraits, models: await portraitModels() }, prompt, (model, e) => logProvider(requestId, "character_portrait", { provider: portraits.name, model }, kindOf(e), started, (e as Error).message)); }
      catch (e) {
        const kind = kindOf(e);
        throw new AppError(kind === "blocked" ? "CONTENT_BLOCKED" : kind === "timeout" ? "UPSTREAM_TIMEOUT" : "UPSTREAM_ERROR", 502);
      }
      await logProvider(requestId, "character_portrait", r, "ok", started);
      return { url: (await saveMedia(r.data, r.mime)).url };
    },
    /** 按角色资料里的外貌描述生成形象图,直接换上(操作记录里留着旧图地址,可以填回去) */
    async generatePortrait(adminId: string, id: string, ip?: string) {
      const before = await chars.byId(id);
      if (!before || before.ownerId) throw new AppError("CHARACTER_NOT_FOUND", 404);
      const { url } = await adminSvc.previewPortrait(before);
      const [c] = await db.update(characters).set({ avatarUrl: url }).where(eq(characters.id, id)).returning();
      await audit(adminId, "character.portrait", { type: "character", id }, { avatarUrl: before.avatarUrl }, { avatarUrl: url }, ip);
      await hostsFollowLook(before.avatarUrl, url);
      return c!;
    },

    // ----- 角色分类 -----
    async listCategories() {
      const cats = await db.select().from(characterCategories).orderBy(asc(characterCategories.sort), asc(characterCategories.createdAt));
      const rows = await db.select({ ids: characters.categoryIds }).from(characters).where(isNull(characters.ownerId));
      return cats.map((c) => ({ ...c, count: rows.filter((r) => r.ids.includes(c.id)).length }));
    },
    async saveCategory(adminId: string, input: { slug: string; name: Record<string, string>; icon?: string; sort?: number; isActive?: boolean; hiddenCountries?: string[] }, id?: string, ip?: string) {
      if (!/^[a-z0-9-]{2,40}$/.test(input.slug)) throw new AppError("INVALID_SLUG");
      if (!Object.values(input.name ?? {}).some((v) => v.trim())) throw new AppError("NAME_REQUIRED");
      const values = { slug: input.slug, name: input.name, icon: input.icon ?? "", sort: input.sort ?? 0, isActive: input.isActive ?? true, hiddenCountries: (input.hiddenCountries ?? []).map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)) };
      if (id) {
        const [before] = await db.select().from(characterCategories).where(eq(characterCategories.id, id));
        if (!before) throw new AppError("CATEGORY_NOT_FOUND", 404);
        if (before.kind === "gender" && values.slug !== before.slug) throw new AppError("BUILTIN_CATEGORY_SLUG"); // 内置分类的标识不能改
        const [c] = await db.update(characterCategories).set(values).where(eq(characterCategories.id, id)).returning();
        await audit(adminId, "category.update", { type: "character_category", id }, before, c, ip);
        return c;
      }
      const [dup] = await db.select().from(characterCategories).where(eq(characterCategories.slug, values.slug));
      if (dup) throw new AppError("SLUG_TAKEN");
      const [c] = await db.insert(characterCategories).values({ ...values, kind: "special" }).returning();
      await audit(adminId, "category.create", { type: "character_category", id: c!.id }, null, c, ip);
      return c;
    },
    /** 只能删特殊栏目;内置的 女 / 男 / 跨性别 只能隐藏。删除后从所有角色上去掉这个分类 */
    async deleteCategory(adminId: string, id: string, ip?: string) {
      const [c] = await db.select().from(characterCategories).where(eq(characterCategories.id, id));
      if (!c) throw new AppError("CATEGORY_NOT_FOUND", 404);
      if (c.kind === "gender") throw new AppError("BUILTIN_CATEGORY");
      await db.transaction(async (tx) => {
        const rows = await tx.select().from(characters);
        for (const r of rows) if (r.categoryIds.includes(id)) await tx.update(characters).set({ categoryIds: r.categoryIds.filter((x) => x !== id) }).where(eq(characters.id, r.id));
        await tx.delete(characterCategories).where(eq(characterCategories.id, id));
      });
      await audit(adminId, "category.delete", { type: "character_category", id }, c, null, ip);
      return { ok: true };
    },

    // ----- 积分包 -----
    async listPackages() { return db.select().from(creditPackages).orderBy(asc(creditPackages.sort)); },
    async savePackage(adminId: string, input: typeof creditPackages.$inferInsert, id?: string, ip?: string) {
      if (input.priceUsdCents <= 0 || input.credits < 0) throw new AppError("INVALID_PACKAGE");
      const values = { name: input.name, priceUsdCents: input.priceUsdCents, credits: input.credits, bonusCredits: input.bonusCredits ?? 0, starsPrice: input.starsPrice ?? 0, isActive: input.isActive ?? true, sort: input.sort ?? 0, tierGrant: input.tierGrant || null, tierDays: input.tierDays ?? 0 };
      if (id) {
        const [before] = await db.select().from(creditPackages).where(eq(creditPackages.id, id));
        const [p] = await db.update(creditPackages).set(values).where(eq(creditPackages.id, id)).returning();
        await audit(adminId, "package.update", { type: "package", id }, before, p, ip);
        return p;
      }
      const [p] = await db.insert(creditPackages).values(values).returning();
      await audit(adminId, "package.create", { type: "package", id: p!.id }, null, p, ip);
      return p;
    },

    // ----- 公告 -----
    async listAnnouncements() {
      const rows = await db.select().from(announcements).orderBy(desc(announcements.createdAt));
      const acks = await db.select({ id: announcementAcks.announcementId, n: count() }).from(announcementAcks).groupBy(announcementAcks.announcementId);
      const m = new Map(acks.map((a) => [a.id, Number(a.n)]));
      return rows.map((r) => ({ ...r, ackCount: m.get(r.id) ?? 0 }));
    },
    async saveAnnouncement(adminId: string, input: {
      type: string; title: Record<string, string>; body: Record<string, string>; placements: string[];
      audience?: { locales?: string[]; countries?: string[]; segment?: "all" | "free" | "paying" };
      requireAck?: boolean; pinned?: boolean; startsAt?: string | null; endsAt?: string | null;
    }, id?: string, ip?: string) {
      if (!input.placements?.length) throw new AppError("PLACEMENT_REQUIRED");
      if (!Object.values(input.title ?? {}).some((v) => v.trim())) throw new AppError("TITLE_REQUIRED");
      const clean = (m: Record<string, string>) => Object.fromEntries(Object.entries(m ?? {}).filter(([, v]) => v && v.trim()));
      const values = {
        type: input.type, title: clean(input.title), body: clean(input.body), placements: input.placements, audience: input.audience ?? {},
        requireAck: !!input.requireAck, pinned: !!input.pinned,
        startsAt: input.startsAt ? new Date(input.startsAt) : new Date(Date.now() - 1000),
        endsAt: input.endsAt ? new Date(input.endsAt) : null, createdBy: adminId,
      };
      if (id) {
        const [before] = await db.select().from(announcements).where(eq(announcements.id, id));
        const [a] = await db.update(announcements).set(values).where(eq(announcements.id, id)).returning();
        await audit(adminId, "announcement.update", { type: "announcement", id }, before, a, ip);
        return a;
      }
      const [a] = await db.insert(announcements).values(values).returning();
      await audit(adminId, "announcement.create", { type: "announcement", id: a!.id }, null, a, ip);
      return a;
    },
    async endAnnouncement(adminId: string, id: string, ip?: string) {
      const [a] = await db.update(announcements).set({ endsAt: new Date() }).where(eq(announcements.id, id)).returning({ id: announcements.id });
      if (!a) throw new AppError("NOT_FOUND", 404); // 不存在的公告不写操作日志
      await audit(adminId, "announcement.end", { type: "announcement", id }, null, null, ip);
    },

    // ----- 设置 -----
    async getSettings() { return settings.all(); },
    async saveSetting(adminId: string, key: Parameters<typeof settings.set>[0], value: any, ip?: string) {
      const before = await settings.get(key);
      await settings.set(key, value);
      await audit(adminId, `settings.${key}`, { type: "settings", id: key }, before, value, ip);
    },

    async auditLogs(page = 1) {
      return db.select({
        id: auditLogs.id, action: auditLogs.action, targetType: auditLogs.targetType, targetId: auditLogs.targetId,
        before: auditLogs.before, after: auditLogs.after, ip: auditLogs.ip, createdAt: auditLogs.createdAt, adminEmail: admins.email,
      }).from(auditLogs).leftJoin(admins, eq(admins.id, auditLogs.adminId)).orderBy(desc(auditLogs.createdAt)).limit(100).offset((page - 1) * 100);
    },

    async generations(page = 1) {
      return db.select().from(providerCalls).orderBy(desc(providerCalls.createdAt)).limit(100).offset((page - 1) * 100);
    },

    // ===== 推广联盟(后台)=====
    async listAffiliates(q: { search?: string; star?: number; onlyPromoters?: boolean; page?: number }) {
      const page = Math.max(1, q.page ?? 1);
      const conds = [sql`${users.status} <> 'merged'`];
      if (q.search) conds.push(or(ilike(users.email, `%${q.search}%`), ilike(affiliateProfiles.code, `%${q.search}%`), ilike(users.telegramUsername, `%${q.search}%`))!);
      if (q.star !== undefined && !Number.isNaN(q.star)) conds.push(eq(affiliateProfiles.star, q.star));
      if (q.onlyPromoters) conds.push(sql`exists (select 1 from affiliate_profiles c where c.referrer_id = ${affiliateProfiles.userId})`);
      const where = and(...conds);
      const rows = await db.select({
        userId: affiliateProfiles.userId, code: affiliateProfiles.code, star: affiliateProfiles.star, status: affiliateProfiles.status,
        selfReferral: affiliateProfiles.selfReferral, customL1Bp: affiliateProfiles.customL1Bp, createdAt: affiliateProfiles.createdAt,
        email: users.email, telegramUsername: users.telegramUsername, displayName: users.displayName, country: users.country,
        referrerCode: sql<string | null>`(select code from affiliate_profiles r where r.user_id = ${affiliateProfiles.referrerId})`,
        directs: sql<number>`(select count(*) from affiliate_profiles c where c.referrer_id = ${affiliateProfiles.userId})::int`,
        paidCents: sql<number>`coalesce((select sum(amount_usd_cents) from orders o where o.user_id = ${affiliateProfiles.userId} and o.status='paid'),0)::int`,
        earnedCents: sql<number>`coalesce((select sum(released_cents) from commissions c where c.beneficiary_id = ${affiliateProfiles.userId} and c.status='active' and c.release_mode <> 'credits'),0)::int`,
        balanceCents: sql<number>`coalesce((select sum(delta_cents) from affiliate_ledger l where l.user_id = ${affiliateProfiles.userId}),0)::int`,
      }).from(affiliateProfiles).innerJoin(users, eq(users.id, affiliateProfiles.userId)).where(where)
        .orderBy(desc(sql`(select count(*) from affiliate_profiles c where c.referrer_id = ${affiliateProfiles.userId})`), desc(affiliateProfiles.createdAt))
        .limit(50).offset((page - 1) * 50);
      const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(affiliateProfiles).innerJoin(users, eq(users.id, affiliateProfiles.userId)).where(where);
      return { rows, total: Number(n), page };
    },
    async affiliateDetail(userId: string) {
      const center = await affiliate.center(userId);
      const u = await accounts.byId(userId);
      const p = await affiliate.profile(userId);
      const directs = await db.select({
        userId: affiliateProfiles.userId, code: affiliateProfiles.code, star: affiliateProfiles.star, email: users.email, telegramUsername: users.telegramUsername,
        selfReferral: affiliateProfiles.selfReferral, createdAt: affiliateProfiles.createdAt,
        paidCents: sql<number>`coalesce((select sum(amount_usd_cents) from orders o where o.user_id = ${affiliateProfiles.userId} and o.status='paid'),0)::int`,
      }).from(affiliateProfiles).innerJoin(users, eq(users.id, affiliateProfiles.userId)).where(eq(affiliateProfiles.referrerId, userId)).orderBy(desc(affiliateProfiles.createdAt)).limit(200);
      const uplines = (await affiliate.uplines(userId, 5)).map((x) => ({ userId: x.userId, code: x.code, star: x.star }));
      const ledgerRows = await db.select().from(affiliateLedger).where(eq(affiliateLedger.userId, userId)).orderBy(desc(affiliateLedger.createdAt)).limit(100);
      return { user: { id: u?.id, email: u?.email, telegramUsername: u?.telegramUsername, country: u?.country }, profile: p, center, directs, uplines, ledger: ledgerRows };
    },
    async ranking(days = 30) {
      const since = new Date(Date.now() - days * 86400_000);
      const byCommission = await db.select({
        userId: commissions.beneficiaryId, cents: sql<number>`sum(${commissions.amountCents})::int`,
        email: users.email, telegramUsername: users.telegramUsername, code: affiliateProfiles.code, star: affiliateProfiles.star,
      }).from(commissions).innerJoin(users, eq(users.id, commissions.beneficiaryId)).innerJoin(affiliateProfiles, eq(affiliateProfiles.userId, commissions.beneficiaryId))
        .where(and(eq(commissions.status, "active"), gte(commissions.createdAt, since)))
        .groupBy(commissions.beneficiaryId, users.email, users.telegramUsername, affiliateProfiles.code, affiliateProfiles.star)
        .orderBy(desc(sql`sum(${commissions.amountCents})`)).limit(50);
      const byInvites = await db.select({
        userId: affiliateProfiles.referrerId, n: count(), email: users.email, telegramUsername: users.telegramUsername,
      }).from(affiliateProfiles).innerJoin(users, eq(users.id, affiliateProfiles.referrerId))
        .where(and(isNotNull(affiliateProfiles.referrerId), gte(affiliateProfiles.createdAt, since)))
        .groupBy(affiliateProfiles.referrerId, users.email, users.telegramUsername).orderBy(desc(count())).limit(50);
      const byTeam = await db.select({ userId: affiliateProfiles.userId, code: affiliateProfiles.code, star: affiliateProfiles.star, stats: affiliateProfiles.starStats, email: users.email, telegramUsername: users.telegramUsername })
        .from(affiliateProfiles).innerJoin(users, eq(users.id, affiliateProfiles.userId))
        .where(sql`(${affiliateProfiles.starStats}->>'teamCents')::int > 0`).orderBy(desc(sql`(${affiliateProfiles.starStats}->>'teamCents')::int`)).limit(50);
      return { byCommission, byInvites: byInvites.map((r) => ({ ...r, n: Number(r.n) })), byTeam };
    },
    async affiliateOverview() {
      const today = startOfDay();
      const yesterday = startOfDay(new Date(), -1);
      const range = (col: any, from?: Date, to?: Date) =>
        from && to ? sql`${col} >= ${from.toISOString()} and ${col} < ${to.toISOString()}` : from ? sql`${col} >= ${from.toISOString()}` : sql`true`;
      async function m(from?: Date, to?: Date) {
        const [inv] = await db.select({ n: count() }).from(affiliateProfiles).where(sql`${affiliateProfiles.referrerId} is not null and ${range(affiliateProfiles.createdAt, from, to)}`);
        const [ref] = await db.select({ s: sql<number>`coalesce(sum(${orders.amountUsdCents}),0)::int` }).from(orders)
          .where(sql`${orders.status} = 'paid' and ${range(orders.paidAt, from, to)} and exists (select 1 from affiliate_profiles p where p.user_id = ${orders.userId} and p.referrer_id is not null)`);
        const [com] = await db.select({
          cash: sql<number>`coalesce(sum(${commissions.amountCents}) filter (where ${commissions.releaseMode} <> 'credits'),0)::int`,
          credit: sql<number>`coalesce(sum(${commissions.amountCents}) filter (where ${commissions.releaseMode} = 'credits'),0)::int`,
        }).from(commissions).where(sql`${commissions.status} = 'active' and ${range(commissions.createdAt, from, to)}`);
        const referred = Number(ref!.s);
        const total = Number(com!.cash) + Number(com!.credit);
        return { newInvitees: Number(inv!.n), referredPaidCents: referred, commissionCashCents: Number(com!.cash), commissionCreditCents: Number(com!.credit),
          payoutRatio: referred ? Math.round((total / referred) * 1000) / 10 : null };
      }
      const [t, y, all] = await Promise.all([m(today), m(yesterday, today), m()]);
      const now = new Date().toISOString();
      const [bal] = await db.select({
        available: sql<number>`coalesce(sum(${affiliateLedger.deltaCents}) filter (where ${affiliateLedger.availableAt} <= ${now}),0)::int`,
        frozen: sql<number>`coalesce(sum(${affiliateLedger.deltaCents}) filter (where ${affiliateLedger.availableAt} > ${now}),0)::int`,
      }).from(affiliateLedger);
      const [pend] = await db.select({ s: sql<number>`coalesce(sum(${commissions.amountCents} - ${commissions.releasedCents}) filter (where ${commissions.releaseMode}='on_consume' and ${commissions.status}='active'),0)::int` }).from(commissions);
      const [wd] = await db.select({ n: count(), s: sql<number>`coalesce(sum(${withdrawals.amountCents}),0)::int` }).from(withdrawals).where(eq(withdrawals.status, "pending"));
      const [paidWd] = await db.select({ s: sql<number>`coalesce(sum(${withdrawals.netCents}),0)::int`, f: sql<number>`coalesce(sum(${withdrawals.feeCents}),0)::int` }).from(withdrawals).where(eq(withdrawals.status, "paid"));
      const stars = await db.select({ star: affiliateProfiles.star, n: count() }).from(affiliateProfiles).groupBy(affiliateProfiles.star).orderBy(affiliateProfiles.star);
      const [self] = await db.select({ n: count() }).from(affiliateProfiles).where(eq(affiliateProfiles.selfReferral, true));
      const [lastRated] = await db.select({ at: sql<string | null>`max(${affiliateProfiles.starRatedAt})` }).from(affiliateProfiles);
      const c = await settings.get("affiliate");
      return {
        today: t, yesterday: y, total: all, scheme: c.scheme, countryOverrides: c.countryOverrides,
        liabilities: { availableCents: Number(bal!.available), frozenCents: Number(bal!.frozen), pendingReleaseCents: Number(pend!.s) },
        withdrawals: { pendingCount: Number(wd!.n), pendingCents: Number(wd!.s), paidNetCents: Number(paidWd!.s), feeIncomeCents: Number(paidWd!.f) },
        stars: stars.map((s) => ({ star: s.star, n: Number(s.n) })), selfReferralFlags: Number(self!.n), lastRatedAt: lastRated?.at ?? null,
      };
    },
    async setAgent(adminId: string, userId: string, l1Bp: number | null, note: string, ip?: string) {
      const p = await affiliate.profile(userId);
      if (!p) throw new AppError("NOT_FOUND", 404);
      const cap = (await settings.get("affiliate")).capBp;
      if (l1Bp !== null && (l1Bp < 0 || l1Bp > cap)) throw new AppError("RATE_OVER_CAP");
      await db.update(affiliateProfiles).set({ customL1Bp: l1Bp, agentNote: note || null }).where(eq(affiliateProfiles.userId, userId));
      await audit(adminId, l1Bp === null ? "affiliate.agent_remove" : "affiliate.agent_set", { type: "user", id: userId }, { customL1Bp: p.customL1Bp }, { customL1Bp: l1Bp, note }, ip);
    },
    async agentByEmailOrCode(q: string) {
      const v = q.trim();
      const [r] = await db.select({ userId: affiliateProfiles.userId }).from(affiliateProfiles).innerJoin(users, eq(users.id, affiliateProfiles.userId))
        .where(or(eq(users.email, v.toLowerCase()), eq(affiliateProfiles.code, v.toUpperCase())));
      if (!r) throw new AppError("NOT_FOUND", 404);
      return r.userId;
    },
    async listAgents() {
      return db.select({ userId: affiliateProfiles.userId, code: affiliateProfiles.code, customL1Bp: affiliateProfiles.customL1Bp, agentNote: affiliateProfiles.agentNote, email: users.email, telegramUsername: users.telegramUsername,
        directs: sql<number>`(select count(*) from affiliate_profiles c where c.referrer_id = ${affiliateProfiles.userId})::int`,
        earnedCents: sql<number>`coalesce((select sum(released_cents) from commissions c where c.beneficiary_id = ${affiliateProfiles.userId} and c.status='active'),0)::int` })
        .from(affiliateProfiles).innerJoin(users, eq(users.id, affiliateProfiles.userId)).where(isNotNull(affiliateProfiles.customL1Bp));
    },
    async setAffiliateStatus(adminId: string, userId: string, status: "active" | "frozen", reason: string, ip?: string) {
      if (!reason.trim()) throw new AppError("REASON_REQUIRED");
      const p = await affiliate.profile(userId);
      if (!p) throw new AppError("NOT_FOUND", 404);
      await db.update(affiliateProfiles).set({ status }).where(eq(affiliateProfiles.userId, userId));
      await audit(adminId, `affiliate.${status === "frozen" ? "freeze" : "unfreeze"}`, { type: "user", id: userId }, { status: p.status }, { status, reason }, ip);
    },
    async listWithdrawals(status?: string) {
      return db.select({
        id: withdrawals.id, userId: withdrawals.userId, source: withdrawals.source, coinsMilli: withdrawals.coinsMilli, email: users.email, telegramUsername: users.telegramUsername, network: withdrawals.network, address: withdrawals.address,
        amountCents: withdrawals.amountCents, feeCents: withdrawals.feeCents, netCents: withdrawals.netCents, status: withdrawals.status, txHash: withdrawals.txHash,
        reviewNote: withdrawals.reviewNote, eta: withdrawals.eta, createdAt: withdrawals.createdAt, reviewedAt: withdrawals.reviewedAt,
        selfReferral: affiliateProfiles.selfReferral, accountAgeDays: sql<number>`extract(day from now() - ${users.createdAt})::int`,
        addressUpdatedAt: affiliateProfiles.addressUpdatedAt,
        sameAddressUsers: sql<number>`(select count(*) from affiliate_profiles x where (x.bep20_address = ${withdrawals.address} or x.trc20_address = ${withdrawals.address}))::int`,
      }).from(withdrawals).leftJoin(users, eq(users.id, withdrawals.userId)).leftJoin(affiliateProfiles, eq(affiliateProfiles.userId, withdrawals.userId))
        .where(status ? eq(withdrawals.status, status) : sql`true`).orderBy(desc(withdrawals.createdAt)).limit(200);
    },
    async reviewWithdrawal(adminId: string, id: string, decision: "paid" | "rejected", note: string, txHash?: string, ip?: string) {
      try {
        const w = await affiliate.reviewWithdraw(adminId, id, decision, note, txHash);
        await audit(adminId, `withdrawal.${decision}`, { type: "withdrawal", id }, { status: "pending" }, { status: decision, note, txHash, amountCents: w.amountCents, netCents: w.netCents }, ip);
        return w;
      } catch (e) {
        if (e instanceof AffiliateError) throw new AppError(e.code, e.status);
        throw e;
      }
    },
    async rateStars(adminId: string | null, ip?: string) {
      const r = await affiliate.rateStars();
      await audit(adminId, "affiliate.rate_stars", undefined, null, r, ip);
      return r;
    },

    // ===== 管理员账号 =====
    async listAdmins() {
      return db.select({ id: admins.id, email: admins.email, role: admins.role, totpEnabled: admins.totpEnabled, createdAt: admins.createdAt,
        lastLoginAt: sql<string | null>`(select max(created_at) from audit_logs a where a.admin_id = ${admins.id} and a.action = 'admin.login')` }).from(admins).orderBy(asc(admins.createdAt));
    },
    async createAdmin(actorId: string, email: string, password: string, role: string, ip?: string) {
      if (password.length < 10) throw new AppError("PASSWORD_TOO_SHORT");
      const [exists] = await db.select({ id: admins.id }).from(admins).where(eq(admins.email, email.trim().toLowerCase()));
      if (exists) throw new AppError("EMAIL_TAKEN", 409);
      const a = await adminSvc.ensureAdmin(email, password, role);
      await audit(actorId, "admin.create", { type: "admin", id: a.id }, null, { email: a.email, role }, ip);
      return a;
    },
    async updateAdmin(actorId: string, id: string, p: { role?: string; password?: string; resetTotp?: boolean }, ip?: string) {
      if (actorId === id && p.role && p.role !== "super") throw new AppError("CANNOT_DEMOTE_SELF");
      if (p.password !== undefined && p.password.length < 10) throw new AppError("PASSWORD_TOO_SHORT");
      const [before] = await db.select({ role: admins.role }).from(admins).where(eq(admins.id, id));
      if (!before) throw new AppError("NOT_FOUND", 404);
      await db.update(admins).set({
        ...(p.role ? { role: p.role } : {}), ...(p.password ? { passwordHash: hashPassword(p.password) } : {}),
        ...(p.resetTotp ? { totpEnabled: false, totpSecret: null } : {}),
      }).where(eq(admins.id, id));
      await audit(actorId, "admin.update", { type: "admin", id }, before, { role: p.role, passwordChanged: !!p.password, resetTotp: !!p.resetTotp }, ip);
    },
    async loginLogs() {
      return db.select({ id: auditLogs.id, createdAt: auditLogs.createdAt, ip: auditLogs.ip, email: admins.email, action: auditLogs.action })
        .from(auditLogs).leftJoin(admins, eq(admins.id, auditLogs.adminId))
        .where(inArray(auditLogs.action, ["admin.login", "admin.login_failed", "admin.totp_enable"])).orderBy(desc(auditLogs.createdAt)).limit(200);
    },

    async reconcile() {
      const mismatches = await ledger.reconcile();
      const openHolds = await db.select({ n: count() }).from(holds).where(and(eq(holds.status, "held"), lt(holds.createdAt, new Date(Date.now() - 10 * 60_000))));
      const paidNoCredit = await db.execute(sql`
        select o.id from orders o where o.status = 'paid'
        and not exists (select 1 from ledger_entries l where l.request_id = 'order:' || o.id::text and l.type = 'topup')`);
      const list = ((paidNoCredit as any).rows ?? paidNoCredit) as { id: string }[];
      const aff = await affiliate.reconcile();
      const at = await attune.reconcile();
      return { negativeCoinBalances: at.negativeCoinBalances, walletMismatches: mismatches, staleHolds: Number(openHolds[0]?.n ?? 0), paidOrdersWithoutCredit: list.map((r) => r.id), commissionOverCap: aff.ordersOverCap, negativeCommissionBalances: aff.negativeBalances };
    },
  };

  const attuneBridge = createAttuneBridge(db, ledger, settings, {
    attune, userTier: (uid) => canvas.userTier(uid),
    tierRank: async (key) => (await settings.get("canvas")).tiers.findIndex((t) => t.key === key),
  });
  return { db, ledger, settings, aiModels, affiliate, canvas, attune, render, attuneBridge, region, gate, accounts, signup, emailVerify, passwordReset, mailer, chars, chat, billing, payments: deps.payments, notices, admin: adminSvc, audit, saveMedia, mediaPath: resolveLocal, chatMedia: media };
}

export type Core = ReturnType<typeof createCore>;
