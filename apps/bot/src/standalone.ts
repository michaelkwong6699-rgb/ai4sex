// 单独运行 Bot(生产环境、使用 PostgreSQL 时)。本地开发默认随 API 一起启动,无需运行本文件。
import path from "node:path";
import { connectDb, createCore, providersFromEnv, mockPayments } from "@ai4sex/core";
import { createBot } from "./bot.js";

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error("TELEGRAM_BOT_TOKEN 未设置");
if (!process.env.DATABASE_URL) throw new Error("单独运行 Bot 需要 DATABASE_URL(PGlite 只能被一个进程使用)");
const { db } = await connectDb();
const p = providersFromEnv();
const core = createCore({
  db, chat: p.chat, image: p.image, payments: mockPayments(process.env.WEB_URL ?? ""),
  mediaDir: path.resolve(process.env.MEDIA_DIR ?? "../../data/media"), mediaBaseUrl: "/media",
});
const b = createBot(core, { token, webUrl: process.env.WEB_URL ?? "http://localhost:3000", apiRoot: process.env.TELEGRAM_API_ROOT || undefined });
await b.start();
