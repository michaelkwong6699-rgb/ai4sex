import path from "node:path";
import { connectDb } from "./db/client.js";
import { createCore } from "./services.js";
import { providersFromEnv, mockPayments } from "./index.js";
import { seed } from "./seed.js";

if (process.env.NODE_ENV === "production" && (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD.length < 10 || process.env.ADMIN_PASSWORD === "changeme123")) {
  throw new Error("生产环境必须设置 ADMIN_PASSWORD(至少 10 位,不能用示例密码 changeme123)");
}
const { db, close } = await connectDb();
const p = providersFromEnv();
const core = createCore({ db, chat: p.chat, image: p.image, payments: mockPayments(""), mediaDir: path.resolve("../../data/media"), mediaBaseUrl: "/media" });
await seed(core, { adminEmail: process.env.ADMIN_EMAIL ?? "admin@ai4sex.local", adminPassword: process.env.ADMIN_PASSWORD ?? "changeme123" });
console.log("seed done");
await close();
