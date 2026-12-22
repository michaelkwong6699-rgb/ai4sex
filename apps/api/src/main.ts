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
// 启动后和每 10 分钟:退还生成途中服务中断、没人处理的预扣积分
void ticks.interrupted();
setInterval(ticks.interrupted, 10 * 60_000);

const port = Number(env.API_PORT ?? 4000);
// 开发模式带有「读取验证码」「模拟登录」等测试接口,默认只允许本机访问;正式环境对外监听。需要时用 API_HOST 指定
await app.listen({ port, host: env.API_HOST || (env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1") });
console.log(`API 已启动:http://localhost:${port}  (${summary})`);
