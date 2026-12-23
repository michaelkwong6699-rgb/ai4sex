import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import os from "node:os";
import type { AddressInfo } from "node:net";
import { connectDb, createCore, mockChat, mockImage, mockPayments, schema, seed } from "@ai4sex/core";
import { buildApp } from "../src/app.js";

const ENV_SECRET = "env-secret-env-secret-env-secret-env-1";
const NEW_SECRET = "new-secret-new-secret-new-secret-new-2";
let close: () => Promise<void>;
let app: Awaited<ReturnType<typeof buildApp>>;
let core: ReturnType<typeof createCore>;
let attune: http.Server;
let attuneUrl = "";
let mode: "ok" | "old" | "redirect" | "html" = "ok";
let attuneSecret = NEW_SECRET;
const seen: string[] = [];
const jars: Record<string, Record<string, string>> = {};

const build = (sessionSecret: string, production = false) => buildApp(core, {
  sessionSecret, production, paymentMode: "mock", mediaDir: os.tmpdir(), staticDir: os.tmpdir(), adminRequire2fa: false,
  attune: { secret: ENV_SECRET, publicUrl: "http://localhost:1", internalUrl: "http://localhost:1" },
});

beforeAll(async () => {
  attune = http.createServer((req, res) => {
    const key = String(req.headers["x-attune-bridge"] ?? ""); seen.push(`${req.url} ${key}`);
    if (mode === "redirect") { res.writeHead(302, { location: `${attuneUrl}/stolen` }).end(); return; }
    if (mode === "html") { res.writeHead(200, { "content-type": "text/html" }).end("<p>hi</p>"); return; }
    if (mode === "old") { res.writeHead(404).end("{}"); return; }
    if (key !== attuneSecret) { res.writeHead(403).end("{}"); return; }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(req.url === "/api/bridge/ping" ? { ok: true, version: "0.9.0" } : { rooms: [] }));
  });
  await new Promise<void>((r) => attune.listen(0, "127.0.0.1", r));
  attuneUrl = `http://127.0.0.1:${(attune.address() as AddressInfo).port}`;
  const c = await connectDb({ url: "", pgliteDir: "memory" });
  close = c.close;
  core = createCore({ db: c.db, chat: mockChat, image: mockImage, payments: mockPayments("http://web"), mediaDir: os.tmpdir(), mediaBaseUrl: "/media" });
  await seed(core, { adminEmail: "admin@t.io", adminPassword: "password1" });
  app = await build("test-secret-test-secret-test-secret");
  const boss = await core.admin.login("admin@t.io", "password1");
  await core.admin.createAdmin(boss.id, "ops@t.io", "password-12", "ops");
  for (const [k, email, password] of [["super", "admin@t.io", "password1"], ["ops", "ops@t.io", "password-12"]] as const) {
    const r = await app.inject({ method: "POST", url: "/admin-api/login", payload: { email, password } });
    jars[k] = Object.fromEntries(r.cookies.map((x) => [x.name, x.value]));
  }
}, 60_000);
afterAll(async () => { await app.close(); attune.close(); await close(); });
beforeEach(async () => { mode = "ok"; attuneSecret = NEW_SECRET; seen.length = 0; await save("super", { internalUrl: "", secret: null }); });

const call = (who: string, method: "GET" | "PUT" | "POST", url: string, payload?: object) => app.inject({ method, url, payload, cookies: jars[who] ?? {} });
const link = (who = "super") => call(who, "GET", "/admin-api/attune/link");
const save = (who: string, body: object) => call(who, "PUT", "/admin-api/attune/link", body);
const test = (who = "super") => call(who, "POST", "/admin-api/attune/link/test");
const internal = (secret: string) => app.inject({ method: "GET", url: "/internal/attune/settings", headers: { "x-attune-bridge": secret } });

describe("后台设置知音连接", () => {
  it("没填时用环境变量;只有超级管理员能改和测试", async () => {
    expect((await link("nobody")).statusCode).toBe(401);
    expect((await link()).json()).toEqual({ internalUrl: "", activeUrl: "http://localhost:1", secretFrom: "env" });
    expect((await save("ops", { internalUrl: attuneUrl, secret: NEW_SECRET })).statusCode).toBe(403);
    expect((await test("ops")).statusCode).toBe(403);
    expect((await internal(ENV_SECRET)).statusCode).toBe(200);
  });

  it("保存后马上生效:测试连接成功,新密钥能用、旧密钥不能用", async () => {
    expect((await save("super", { internalUrl: `${attuneUrl}/`, secret: NEW_SECRET })).statusCode).toBe(200);
    expect((await link()).json()).toEqual({ internalUrl: attuneUrl, activeUrl: attuneUrl, secretFrom: "admin" });
    expect((await test()).json()).toEqual({ result: "ok", version: "0.9.0" });
    expect((await internal(NEW_SECRET)).statusCode).toBe(200);
    expect((await internal(ENV_SECRET)).statusCode).toBe(403);
    expect((await call("super", "GET", "/admin-api/attune/embed-status")).json()).toMatchObject({ online: true, internalUrl: attuneUrl, publicUrl: attuneUrl });
  });

  it("密钥加密保存,任何后台接口和操作记录都不返回", async () => {
    await save("super", { internalUrl: attuneUrl, secret: NEW_SECRET });
    expect(JSON.stringify(await core.db.select().from(schema.settings))).not.toContain(NEW_SECRET);
    expect(JSON.stringify(await core.db.select().from(schema.auditLogs))).not.toContain(NEW_SECRET);
    const all = (await call("super", "GET", "/admin-api/settings")).body;
    expect(all).not.toContain(NEW_SECRET);
    expect(Object.keys(JSON.parse(all).settings)).not.toContain("attune_link");
  });

  it("换地址必须重新填密钥,旧密钥不会发给新地址;地址不变可以不填", async () => {
    await save("super", { internalUrl: attuneUrl, secret: NEW_SECRET });
    const r = await save("super", { internalUrl: "https://other.example.com" });
    expect([r.statusCode, r.json().error]).toEqual([400, "SECRET_REQUIRED"]);
    expect((await link()).json().internalUrl).toBe(attuneUrl);
    expect((await save("super", { internalUrl: attuneUrl })).statusCode).toBe(200);
    expect((await test()).json().result).toBe("ok");
  });

  it("地址和密钥格式不对不能保存;正式环境必须 https", async () => {
    for (const internalUrl of ["ftp://a.com", "not a url", "https://user:pw@a.com"]) expect((await save("super", { internalUrl, secret: NEW_SECRET })).statusCode).toBe(400);
    expect((await save("super", { internalUrl: attuneUrl, secret: "short" })).statusCode).toBe(400);
    const prod = await build("test-secret-test-secret-test-secret", true);
    const put = (internalUrl: string) => prod.inject({ method: "PUT", url: "/admin-api/attune/link", payload: { internalUrl, secret: NEW_SECRET }, cookies: jars.super! });
    expect((await put("http://a.example.com")).statusCode).toBe(400);
    expect((await put("https://a.example.com")).statusCode).toBe(200);
    await prod.close();
  });

  it("测试连接说清楚原因:密钥不对、不是嵌入版、连不上、返回的不是知音", async () => {
    await save("super", { internalUrl: attuneUrl, secret: NEW_SECRET });
    attuneSecret = "something-else"; expect((await test()).json().result).toBe("wrong_secret");
    mode = "old"; expect((await test()).json().result).toBe("not_embedded");
    mode = "html"; expect((await test()).json().result).toBe("bad_response");
    mode = "redirect"; seen.length = 0; expect((await test()).json().result).toBe("bad_response");
    expect(seen.some((x) => x.startsWith("/stolen"))).toBe(false); // 不跟着跳转,密钥不会被带走
    await save("super", { internalUrl: "http://127.0.0.1:9", secret: NEW_SECRET });
    expect((await test()).json().result).toBe("unreachable");
  });

  it("服务器的 SESSION_SECRET 换了,存的密钥解不开:退回环境变量并提示重新填写", async () => {
    await save("super", { internalUrl: attuneUrl, secret: NEW_SECRET });
    const other = await build("another-secret-another-secret-another");
    const login = await other.inject({ method: "POST", url: "/admin-api/login", payload: { email: "admin@t.io", password: "password1" } });
    const r = await other.inject({ method: "GET", url: "/admin-api/attune/link", cookies: Object.fromEntries(login.cookies.map((x) => [x.name, x.value])) });
    expect(r.json().secretFrom).toBe("unreadable");
    await other.close();
  });
});
