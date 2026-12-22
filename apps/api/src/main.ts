import path from "node:path";
import { fileURLToPath } from "node:url";
import { bridgeSecret, captchaFromEnv, mailerFromEnv, connectDb, createCore, providersFromEnv, mediaProvidersFromEnv, mediaRouterFromEnv, mockPayments, nowPayments, seed } from "@ai4sex/core";
import { createBot } from "@ai4sex/bot";
import { buildApp } from "./app.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const env = process.env;
const production = env.NODE_ENV === "production";
const webUrl = env.WEB_URL ?? "http://localhost:3000";
const apiPublicUrl = env.API_PUBLIC_URL ?? webUrl;
const paymentMode = (env.PAYMENT_MODE ?? "mock") as "mock" | "nowpayments";
const mediaDir = path.resolve(env.MEDIA_DIR ?? path.join(root, "data/media"));

if (production && (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)) throw new Error("生产环境必须设置 SESSION_SECRET(至少 32 位)");
if (production && env.EMAIL_PROVIDER !== "resend") console.warn("[auth] 生产环境没有配置邮件服务(EMAIL_PROVIDER=resend),验证码邮件发不出去");
if (production && !(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY)) console.warn("[auth] 生产环境没有配置 Cloudflare Turnstile,人机验证无法通过");
if (production && (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 10 || env.ADMIN_PASSWORD === "changeme123")) throw new Error("生产环境必须设置 ADMIN_PASSWORD(至少 10 位,不能用示例密码 changeme123)");
if (production && paymentMode === "mock") throw new Error("生产环境不能使用模拟支付,请设置 PAYMENT_MODE=nowpayments");

const { db } = await connectDb({ pgliteDir: env.PGLITE_DIR ?? path.join(root, "data/pglite") });
const providers = providersFromEnv();
const media = mediaProvidersFromEnv();
const chatMedia = mediaRouterFromEnv(providers.image); // 大众情人聊天:照片 / 视频(fal.ai 聚合)+ 语音识别
const staticDir = path.join(here, "../static");
const payments = paymentMode === "nowpayments"
  ? nowPayments({ apiKey: env.NOWPAYMENTS_API_KEY ?? "", sandbox: env.NOWPAYMENTS_SANDBOX !== "false", ipnUrl: `${apiPublicUrl}/api/webhooks/nowpayments`, webUrl })
  : mockPayments(webUrl);
const core = createCore({ db, chat: providers.chat, image: providers.image, video: providers.video, payments, mediaDir, mediaBaseUrl: "/media", tts: media.tts, avatar: media.avatar, staticDir, media: chatMedia, mailer: mailerFromEnv() });

// 画布视频后台任务:每 2 秒检查一次排队 / 进行中的视频
let ticking = false;
setInterval(async () => {
  if (ticking) return;
  ticking = true;
  try { await core.canvas.workerTick(); } catch (e) { console.error("[canvas] worker", e); } finally { ticking = false; }
}, 2000);

// 知音 Attune:每 2 秒处理粉丝互动回复,每 15 秒检查开播计费
let replying = false;
setInterval(async () => {
  if (replying) return;
  replying = true;
  try { await core.attune.replyTick(); } catch (e) { console.error("[attune] reply", e); } finally { replying = false; }
}, 2000);
setInterval(() => { core.attune.billingTick().catch((e) => console.error("[attune] billing", e)); }, 15_000);
// 语音 / 口型视频渲染:每 2 秒推进一次队列
let rendering = false;
setInterval(async () => {
  if (rendering) return;
  rendering = true;
  try { await core.render.tick(); } catch (e) { console.error("[attune] render", e); } finally { rendering = false; }
}, 2000);

await seed(core, { adminEmail: env.ADMIN_EMAIL ?? "admin@ai4sex.local", adminPassword: env.ADMIN_PASSWORD ?? "changeme123" });

let bot: ReturnType<typeof createBot> | undefined;
if (env.TELEGRAM_BOT_TOKEN) {
  bot = createBot(core, { token: env.TELEGRAM_BOT_TOKEN, webUrl, apiRoot: env.TELEGRAM_API_ROOT || undefined });
  bot.start().catch((e) => console.error("[bot] 启动失败:", e.message));
}

// 大众情人聊天视频:每 3 秒推进一次;完成 / 失败的 Telegram 用户会收到通知
let videoTicking = false;
setInterval(async () => {
  if (videoTicking) return;
  videoTicking = true;
  try {
    const done = await core.chat.videoTick();
    for (const d of done) if (d.message.channel === "telegram") await bot?.notifyVideo(d).catch((e) => console.error("[bot] video notify", e));
  } catch (e) { console.error("[chat] video worker", e); } finally { videoTicking = false; }
}, 3000);

// 角色互动记忆:每 10 分钟检查一次 —— 超过保留天数没有付费互动的清零;快到期的提醒(Telegram);归档满期的旧聊天删除
let memTicking = false;
async function memoryTick() {
  if (memTicking) return;
  memTicking = true;
  try {
    const r = await core.chat.memoryTick();
    let sent = 0;
    for (const x of r.reminders) if (await bot?.notifyMemory(x).catch(() => false)) sent++;
    if (r.reset || r.reminders.length || r.purged) console.log(`[memory] reset ${r.reset}, reminded ${sent}/${r.reminders.length}, purged ${r.purged}`);
  } catch (e) { console.error("[memory] tick", e); } finally { memTicking = false; }
}
setTimeout(memoryTick, 20_000);
setInterval(memoryTick, Number(env.MEMORY_TICK_MS ?? 10 * 60_000));

const app = await buildApp(core, {
  sessionSecret: env.SESSION_SECRET ?? "dev-only-secret-change-me-dev-only-secret",
  production, paymentMode, nowpaymentsIpnSecret: env.NOWPAYMENTS_IPN_SECRET, mediaDir,
  staticDir, defaultCountry: env.DEFAULT_COUNTRY,
  telegramBotUsername: () => bot?.username, adminRequire2fa: env.ADMIN_REQUIRE_2FA ? env.ADMIN_REQUIRE_2FA === "true" : production,
  webUrl, mediaLive: chatMedia.live, sttName: chatMedia.stt.name,
  captcha: captchaFromEnv(),
  google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } : undefined,
  attune: { secret: bridgeSecret(env), publicUrl: env.ATTUNE_PUBLIC_URL ?? "http://localhost:3100", internalUrl: env.ATTUNE_INTERNAL_URL ?? "http://localhost:3100" },
});

// 启动后和每 10 分钟:退还生成途中服务中断、没人处理的预扣积分
const interrupted = () => core.chat.refundInterrupted().then((n) => { if (n) console.log(`[ledger] 退还了 ${n} 笔中断的预扣`); }).catch((e) => console.error("[ledger] interrupted", e));
interrupted();
setInterval(interrupted, 10 * 60_000);

// 每小时:过期奖励积分 + 对账检查。各步互不影响:一步出错,后面的照做
setInterval(async () => {
  for (const step of [
    () => core.ledger.expireRewards(),
    () => core.attuneBridge.autoConfirm(), // 知音嵌入版:超过 N 小时的预扣自动确认
    () => core.affiliate.releaseAll(),
  ]) await Promise.resolve().then(step).catch((e: unknown) => app.log.error(e));
  try {
    // 每月 1 日(UTC)自动做团队长评级
    const now = new Date();
    const ov = await core.admin.affiliateOverview();
    const last = ov.lastRatedAt ? new Date(ov.lastRatedAt) : null;
    if (now.getUTCDate() === 1 && (!last || last.getUTCMonth() !== now.getUTCMonth() || last.getUTCFullYear() !== now.getUTCFullYear())) {
      await core.admin.rateStars(null);
    }
    const r = await core.admin.reconcile();
    if (r.walletMismatches.length || r.paidOrdersWithoutCredit.length || r.commissionOverCap.length) app.log.error({ reconcile: r }, "对账不一致");
  } catch (e) { app.log.error(e); }
}, 3600_000);

const port = Number(env.API_PORT ?? 4000);
// 开发模式带有「读取验证码」「模拟登录」等测试接口,默认只允许本机访问;正式环境对外监听。需要时用 API_HOST 指定
await app.listen({ port, host: env.API_HOST || (production ? "0.0.0.0" : "127.0.0.1") });
console.log(`API 已启动:http://localhost:${port}  (支付模式:${paymentMode};上游:聊天=${providers.chat.name} 图片=${providers.image.name} 视频=${providers.video.name} 语音=${media.tts.name} 口型视频=${media.avatar.name} 聊天照片/视频=${chatMedia.live ? "fal.ai" : "mock"} 语音识别=${chatMedia.stt.name};Telegram Bot:${env.TELEGRAM_BOT_TOKEN ? "已开启" : "未设置 token"})`);
