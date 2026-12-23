import { describe, it, expect, beforeAll, afterAll } from "vitest";
import os from "node:os";
import { chatChain, connectDb, createCore, mockChat, mockImage, mockPayments, seed } from "@ai4sex/core";
import { buildApp } from "../src/app.js";

let close: () => Promise<void>;
let app: Awaited<ReturnType<typeof buildApp>>;
const jars: Record<string, Record<string, string>> = {};
beforeAll(async () => {
  const c = await connectDb({ url: "", pgliteDir: "memory" });
  close = c.close;
  const chat = chatChain(["one", "two"].map((key) => ({ key, label: key, usdIn: 1, usdOut: 2, use: { ...mockChat, model: key } })));
  const core = createCore({ db: c.db, chat, image: mockImage, payments: mockPayments("http://web"), mediaDir: os.tmpdir(), mediaBaseUrl: "/media" });
  await seed(core, { adminEmail: "admin@t.io", adminPassword: "password1" });
  app = await buildApp(core, { sessionSecret: "test-secret-test-secret-test-secret", production: false, paymentMode: "mock", mediaDir: os.tmpdir(), staticDir: os.tmpdir(), adminRequire2fa: false });
  const boss = await core.admin.login("admin@t.io", "password1");
  await core.admin.createAdmin(boss.id, "ops@t.io", "password-12", "ops");
  for (const [k, email, password] of [["super", "admin@t.io", "password1"], ["ops", "ops@t.io", "password-12"]] as const) {
    const r = await app.inject({ method: "POST", url: "/admin-api/login", payload: { email, password } });
    jars[k] = Object.fromEntries(r.cookies.map((x) => [x.name, x.value]));
  }
}, 60_000);
afterAll(async () => { await app.close(); await close(); });
const get = (who: string) => app.inject({ method: "GET", url: "/admin-api/ai-models", cookies: jars[who] ?? {} });
const put = (who: string, value: unknown) => app.inject({ method: "PUT", url: "/admin-api/settings/ai_models", payload: { value } as object, cookies: jars[who] ?? {} });

describe("后台设置 AI 模型", () => {
  it("没登录不能看;只有超级管理员能改", async () => {
    expect((await get("nobody")).statusCode).toBe(401);
    expect((await get("ops")).json().chat.order).toEqual(["one", "two"]);
    expect((await put("ops", { chat: ["two"], image: [] })).statusCode).toBe(403);
    expect((await put("super", { chat: ["two", "one"], image: [] })).statusCode).toBe(200);
    expect((await get("super")).json().chat.order).toEqual(["two", "one"]);
  });
  it("不存在的模型不能保存,原来的设置不变", async () => {
    const r = await put("super", { chat: ["evil"], image: [] });
    expect(r.json()).toMatchObject({ error: "MODEL_NOT_AVAILABLE" });
    expect((await get("super")).json().chat.order).toEqual(["two", "one"]);
  });
});
