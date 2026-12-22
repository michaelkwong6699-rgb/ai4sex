import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import { waitUntil } from "@vercel/functions";

/**
 * Vercel 入口(打包成 dist/serverless.mjs,见 scripts/build-vercel.mjs)。
 * - 每个函数实例只组装一次 API。
 * - 没有常驻进程:后台任务在请求结束后顺带跑一会儿(有人在用时队列能及时推进),
 *   另外 Vercel Cron 每 5 分钟调用 /api/cron/tick 兜底(计费、记忆清零、每小时任务)。
 */
const distDir = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
env.MIGRATIONS_DIR ??= path.join(distDir, "drizzle");
env.PLACEHOLDER_DIR ??= path.join(distDir, "placeholders");
env.STATIC_DIR ??= path.join(distDir, "static");
env.MEDIA_DIR ??= "/tmp/ai4sex-media";
env.DB_POOL_MAX ??= "3";

/** 模拟语音要用 ffmpeg:打包时已把程序放进 dist/bin,加进 PATH */
function setupFfmpeg() {
  const bundled = path.join(distDir, "bin");
  if (fs.existsSync(path.join(bundled, "ffmpeg"))) { env.PATH = `${bundled}:${env.PATH ?? ""}`; return; }
  try {
    const bin = createRequire(import.meta.url)("ffmpeg-static") as string | null;
    if (!bin || !fs.existsSync(bin)) return;
    env.PATH = `${path.dirname(bin)}:${env.PATH ?? ""}`;
  } catch (e) { console.warn("[ffmpeg] not available:", (e as Error).message); }
}

type Runtime = Awaited<ReturnType<typeof import("./runtime.js").createRuntime>>;
let runtime: Promise<Runtime> | null = null;
function getRuntime() {
  if (!runtime) {
    runtime = (async () => {
      setupFfmpeg();
      const { createRuntime } = await import("./runtime.js");
      const rt = await createRuntime({ here: distDir });
      await rt.app.ready();
      console.log(`[vercel] API ready (${rt.summary})`);
      return rt;
    })();
    runtime.catch(() => { runtime = null; });
  }
  return runtime;
}

/** 请求结束后:每 2 秒跑一轮快任务,直到最后一次请求后 45 秒(同一实例只开一个循环) */
let pumpUntil = 0;
let pumping: Promise<void> | null = null;
function pump(rt: Runtime) {
  pumpUntil = Date.now() + 45_000;
  if (pumping) return pumping;
  pumping = (async () => {
    try {
      while (Date.now() < pumpUntil) {
        await rt.fastTicks();
        await new Promise((r) => setTimeout(r, 2000));
      }
    } finally { pumping = null; }
  })();
  return pumping;
}

async function cronTick(rt: Runtime) {
  const minute = new Date().getUTCMinutes();
  await rt.fastTicks();
  await rt.ticks.attuneBilling();
  await rt.ticks.memory();
  await rt.ticks.interrupted();
  if (minute < 5) await rt.ticks.hourly();
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const rt = await getRuntime();
  const url = req.url ?? "/";
  if (url.startsWith("/api/cron/tick")) {
    const secret = env.CRON_SECRET;
    if (!secret || req.headers.authorization !== `Bearer ${secret}`) { res.statusCode = 401; res.end("unauthorized"); return; }
    await cronTick(rt);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  await new Promise<void>((resolve) => {
    res.on("finish", resolve);
    res.on("close", resolve);
    rt.app.server.emit("request", req, res);
  });
  // 只读的静态文件不用推进队列
  if (!url.startsWith("/media/") && !url.startsWith("/static/")) waitUntil(pump(rt));
}
