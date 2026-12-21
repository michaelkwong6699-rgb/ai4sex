import { createRuntime } from "./runtime.js";

// 自己的服务器 / 本地开发:常驻进程,setInterval 定时跑后台任务。部署到 Vercel 见 serverless.ts。
const env = process.env;
const { app, bot, ticks, summary } = await createRuntime();

bot?.start().catch((e) => console.error("[bot] 启动失败:", e.message));

setInterval(ticks.canvas, 2000);
setInterval(ticks.attuneReply, 2000);
setInterval(ticks.attuneBilling, 15_000);
setInterval(ticks.render, 2000);
setInterval(ticks.chatVideo, 3000);
setTimeout(ticks.memory, 20_000);
setInterval(ticks.memory, Number(env.MEMORY_TICK_MS ?? 10 * 60_000));
setInterval(ticks.hourly, 3600_000);

const port = Number(env.API_PORT ?? 4000);
await app.listen({ port, host: "0.0.0.0" });
console.log(`API 已启动:http://localhost:${port}  (${summary})`);
