import path from "node:path";
import { fileURLToPath } from "node:url";
import { bridgeSecret, createAttuneLink, captchaFromEnv, comingSoonFor, mailerFromEnv, connectDb, createCore, mediaStoreFromEnv, providersFromEnv, mediaProvidersFromEnv, mediaRouterFromEnv, mockPayments, mockCaptcha, nowPayments, seed } from "@ai4sex/core";
import { createBot } from "@ai4sex/bot";
import { buildApp } from "./app.js";

/**
 * 组装整个 API(数据库、业务核心、Fastify 应用、Telegram Bot)和各个后台任务。
 * - 自己的服务器:main.ts 用 setInterval 定时跑后台任务,再 listen 端口。
 * - Vercel:serverless.ts 每个函数实例组装一次,后台任务由定时任务(Cron)和请求结束后顺带触发。
 */
export async function createRuntime(opts: { here?: string } = {}) {
  const here = opts.here ?? path.dirname(fileURLToPath(import.meta.url));
  const env = process.env;
  const root = path.resolve(here, "../../..");
  const production = env.NODE_ENV === "production";
  const demo = env.DEMO_MODE === "1" || env.DEMO_MODE === "true";
  const behindVercel = !!env.VERCEL;
  const webUrl = env.WEB_URL ?? "http://localhost:3000";
  const apiPublicUrl = env.API_PUBLIC_URL ?? webUrl;
  const paymentMode = (env.PAYMENT_MODE ?? "mock") as "mock" | "nowpayments";
  const mediaDir = path.resolve(env.MEDIA_DIR ?? path.join(root, "data/media"));

  if (production && (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)) throw new Error("生产环境必须设置 SESSION_SECRET(至少 32 位)");
  if (production && !demo && env.EMAIL_PROVIDER !== "resend") console.warn("[auth] 生产环境没有配置邮件服务(EMAIL_PROVIDER=resend),验证码邮件发不出去");
  if (production && !demo && !(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY)) console.warn("[auth] 生产环境没有配置 Cloudflare Turnstile,人机验证无法通过");
  if (production && (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 10 || env.ADMIN_PASSWORD === "changeme123")) throw new Error("生产环境必须设置 ADMIN_PASSWORD(至少 10 位,不能用示例密码 changeme123)");
  if (production && !demo && paymentMode === "mock") throw new Error("生产环境不能使用模拟支付,请设置 PAYMENT_MODE=nowpayments(演示站可设 DEMO_MODE=1)");
  if (demo) console.warn("[demo] 演示模式:允许模拟支付和模拟人机验证,验证码显示在页面上。不要用于正式运营。");

  const { db } = await connectDb({ pgliteDir: env.PGLITE_DIR ?? path.join(root, "data/pglite") });
  const providers = providersFromEnv();
  const media = mediaProvidersFromEnv();
  const chatMedia = mediaRouterFromEnv(providers.image); // 大众情人聊天:照片 / 视频(fal.ai 聚合)+ 语音识别
  // 线上不卖占位内容:没接真实上游的照片 / 视频 / 语音显示「即将开放」;本地开发照常用模拟的
  const comingSoon = production ? comingSoonFor({ image: providers.image, video: providers.video, tts: media.tts, media: chatMedia }) : undefined;
  const renderLive = production ? { voice: media.tts.name !== "mock", video: media.avatar.name !== "mock" } : undefined;
  const mediaStore = mediaStoreFromEnv();
  const staticDir = env.STATIC_DIR ?? path.join(here, "../static");
  const payments = paymentMode === "nowpayments"
    ? nowPayments({ apiKey: env.NOWPAYMENTS_API_KEY ?? "", sandbox: env.NOWPAYMENTS_SANDBOX !== "false", ipnUrl: `${apiPublicUrl}/api/webhooks/nowpayments`, webUrl })
    : mockPayments(webUrl);
  const core = createCore({ db, chat: providers.chat, image: providers.image, portrait: providers.portrait, video: providers.video, payments, webUrl, mediaDir, mediaStore, mediaBaseUrl: "/media", tts: media.tts, avatar: media.avatar, staticDir, media: chatMedia, comingSoon, renderLive, mailer: mailerFromEnv() });

  await seed(core, { adminEmail: env.ADMIN_EMAIL ?? "admin@ai4sex.local", adminPassword: env.ADMIN_PASSWORD ?? "changeme123" });

  let bot: ReturnType<typeof createBot> | undefined;
  if (env.TELEGRAM_BOT_TOKEN) {
    bot = createBot(core, { token: env.TELEGRAM_BOT_TOKEN, webUrl, apiRoot: env.TELEGRAM_API_ROOT || undefined });
  }

  const envCaptcha = captchaFromEnv();
  const sessionSecret = env.SESSION_SECRET ?? "dev-only-secret-change-me-dev-only-secret";
  const attuneEnv = { secret: bridgeSecret(env), publicUrl: env.ATTUNE_PUBLIC_URL ?? "http://localhost:3100", internalUrl: env.ATTUNE_INTERNAL_URL ?? "http://localhost:3100" };
  const attuneLink = createAttuneLink(db, { masterSecret: sessionSecret, production, env: attuneEnv });
  const app = await buildApp(core, {
    sessionSecret,
    production, paymentMode, nowpaymentsIpnSecret: env.NOWPAYMENTS_IPN_SECRET, mediaDir,
    staticDir, defaultCountry: env.DEFAULT_COUNTRY,
    telegramBotUsername: () => bot?.username, adminRequire2fa: env.ADMIN_REQUIRE_2FA ? env.ADMIN_REQUIRE_2FA === "true" : production,
    webUrl, mediaLive: chatMedia.live, sttName: chatMedia.stt.name,
    // 演示模式且没配 Turnstile:用模拟人机验证(勾选「我是真人」)
    captcha: demo && envCaptcha.name === "missing" ? mockCaptcha : envCaptcha,
    google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } : undefined,
    attune: attuneEnv,
    demo, behindVercel,
    mediaRemoteUrl: mediaStore.remote ? (name) => mediaStore.remoteUrl(name) : undefined,
  });

  // ---------- 后台任务(每个任务同一时间只跑一个) ----------
  const guard = (name: string, fn: () => Promise<unknown>) => {
    let running = false;
    return async () => {
      if (running) return;
      running = true;
      try { await fn(); } catch (e) { console.error(`[${name}]`, e); } finally { running = false; }
    };
  };
  const ticks = {
    /** 画布视频(2 秒) */
    canvas: guard("canvas", () => core.canvas.workerTick()),
    /** 知音粉丝互动回复(2 秒) */
    attuneReply: guard("attune reply", () => core.attune.replyTick()),
    /** 知音开播计费(15 秒) */
    attuneBilling: guard("attune billing", () => core.attune.billingTick()),
    /** 语音 / 口型视频渲染(2 秒) */
    render: guard("attune render", () => core.render.tick()),
    /** 大众情人聊天视频(3 秒);完成 / 失败的 Telegram 用户会收到通知 */
    chatVideo: guard("chat video", async () => {
      const done = await core.chat.videoTick();
      for (const d of done) if (d.message.channel === "telegram") await bot?.notifyVideo(d).catch((e) => console.error("[bot] video notify", e));
    }),
    /** 角色互动记忆(10 分钟):清零、提醒、删除旧聊天 */
    memory: guard("memory", async () => {
      const r = await core.chat.memoryTick();
      let sent = 0;
      for (const x of r.reminders) if (await bot?.notifyMemory(x).catch(() => false)) sent++;
      if (r.reset || r.reminders.length || r.purged) console.log(`[memory] reset ${r.reset}, reminded ${sent}/${r.reminders.length}, purged ${r.purged}`);
    }),
    /** 退还生成途中服务中断、超过 15 分钟没人处理的预扣积分(10 分钟) */
    interrupted: guard("interrupted", async () => {
      const n = await core.chat.refundInterrupted();
      if (n) console.log(`[ledger] 退还了 ${n} 笔中断的预扣`);
    }),
    /** 每小时:过期奖励积分、预扣自动确认、佣金释放、每月评级、对账 */
    hourly: guard("hourly", async () => {
      // 各步互不影响:一步出错,后面的照做
      // 叫醒知音嵌入版:它没人用时会休眠,醒来才会处理没退完的积分
      const wakeAttune = async (): Promise<unknown> => {
        if ((await core.settings.get("attune_embed")).engine !== "embedded") return null;
        const { result } = await attuneLink.test();
        if (result !== "ok") app.log.warn({ result }, "知音嵌入版连不上");
        return result;
      };
      for (const step of [wakeAttune, () => core.ledger.expireRewards(), () => core.attuneBridge.autoConfirm(), () => core.affiliate.releaseAll()])
        await Promise.resolve().then(step).catch((e: unknown) => app.log.error(e));
      const now = new Date();
      const ov = await core.admin.affiliateOverview();
      const last = ov.lastRatedAt ? new Date(ov.lastRatedAt) : null;
      if (now.getUTCDate() === 1 && (!last || last.getUTCMonth() !== now.getUTCMonth() || last.getUTCFullYear() !== now.getUTCFullYear())) {
        await core.admin.rateStars(null);
      }
      const r = await core.admin.reconcile();
      if (r.walletMismatches.length || r.paidOrdersWithoutCredit.length || r.commissionOverCap.length) app.log.error({ reconcile: r }, "对账不一致");
    }),
  };
  /** 跑一轮「快」任务(画布、回复、渲染、聊天视频) */
  const fastTicks = () => Promise.all([ticks.canvas(), ticks.attuneReply(), ticks.render(), ticks.chatVideo()]);

  const summary = `支付模式:${paymentMode};上游:聊天=${providers.chat.name} 图片=${providers.image.name} 角色形象图=${providers.portrait.name} 视频=${providers.video.name} 语音=${media.tts.name} 口型视频=${media.avatar.name} 聊天照片/视频=${chatMedia.live ? "fal.ai" : "mock"} 语音识别=${chatMedia.stt.name};媒体副本=${mediaStore.remote ? "Vercel Blob" : "本地"};Telegram Bot:${env.TELEGRAM_BOT_TOKEN ? "已开启" : "未设置 token"}${demo ? ";演示模式" : ""}`;
  return { app, core, bot, ticks, fastTicks, summary };
}
