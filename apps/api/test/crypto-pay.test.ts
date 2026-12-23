import { describe, it, expect, beforeAll, afterAll } from "vitest";
import os from "node:os";
import { connectDb, createCore, mockChat, mockImage, seed, type PaymentProvider } from "@ai4sex/core";
import { buildApp } from "../src/app.js";

const TRON = "TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW";
const BSC = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
let close: () => Promise<void>;
let app: Awaited<ReturnType<typeof buildApp>>;
let core: ReturnType<typeof createCore>;
const jars: Record<string, Record<string, string>> = {};

beforeAll(async () => {
  const c = await connectDb({ url: "", pgliteDir: "memory" });
  close = c.close;
  const payments: PaymentProvider = {
    name: "nowpayments",
    createInvoice: async () => { throw new Error("不该走跳转付款"); },
    crypto: {
      ready: true, sandbox: false,
      create: async () => ({ paymentId: "p1", payAddress: "TPayHere", payAmount: "5.12", expiresAt: "2030-01-01T00:00:00.000Z" }),
      status: async () => ({ paymentId: "p1", status: "confirming", payCurrency: "usdttrc20" }),
      coins: async () => [{ key: "usdttrc20", enabled: true, minUsd: 3 }],
    },
  };
  core = createCore({ db: c.db, chat: mockChat, image: mockImage, payments, webUrl: "http://web", mediaDir: os.tmpdir(), mediaBaseUrl: "/media" });
  await seed(core, { adminEmail: "admin@t.io", adminPassword: "password1" });
  app = await buildApp(core, { sessionSecret: "test-secret-test-secret-test-secret", production: false, paymentMode: "nowpayments", mediaDir: os.tmpdir(), staticDir: os.tmpdir(), adminRequire2fa: false });
  const boss = await core.admin.byId((await core.admin.login("admin@t.io", "password1")).id);
  for (const role of ["finance", "support"]) await core.admin.createAdmin(boss!.id, `${role}@t.io`, "password-12", role);
  for (const [k, email] of [["super", "admin@t.io"], ["finance", "finance@t.io"], ["support", "support@t.io"]] as const) {
    const r = await app.inject({ method: "POST", url: "/admin-api/login", payload: { email, password: k === "super" ? "password1" : "password-12" } });
    jars[k] = Object.fromEntries(r.cookies.map((x) => [x.name, x.value]));
  }
  for (const k of ["buyer", "other"]) {
    const g = await app.inject({ method: "POST", url: "/api/gate", payload: { age: true, terms: true } });
    const jar = Object.fromEntries(g.cookies.map((x) => [x.name, x.value]));
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: `${k}@b.io`, password: "password1" }, cookies: jar });
    jars[k] = { ...jar, ...Object.fromEntries(r.cookies.map((x) => [x.name, x.value])) };
  }
});
afterAll(async () => { await app.close(); await close(); });

const call = (who: string, method: "GET" | "POST" | "PUT", url: string, payload?: object) => app.inject({ method, url, payload, cookies: jars[who] ?? {} });
const coins = { usdttrc20: true, usdtbsc: true, usdcbsc: false };
const good = { trc20: TRON, bep20: BSC, coins, password: "password1" };

describe("后台收款设置", () => {
  it("只有超级管理员能改;财务能看;客服和没登录的人都不行", async () => {
    expect((await call("finance", "PUT", "/admin-api/payout", good)).statusCode).toBe(403);
    expect((await call("support", "GET", "/admin-api/payout")).statusCode).toBe(403);
    expect((await call("nobody", "PUT", "/admin-api/payout", good)).statusCode).toBe(401);
    const r = await call("finance", "GET", "/admin-api/payout");
    expect(r.json()).toMatchObject({ mode: "nowpayments", ready: true, sandbox: false, payout: { trc20: "", bep20: "" } });
  });
  it("要再输一次登录密码;输错不改,并记到操作日志", async () => {
    const r = await call("super", "PUT", "/admin-api/payout", { ...good, password: "wrong" });
    expect([r.statusCode, r.json().error]).toEqual([403, "WRONG_PASSWORD"]);
    expect((await core.settings.get("crypto_payout")).trc20).toBe("");
    expect((await core.admin.auditLogs()).some((l) => l.action === "payout.password_failed")).toBe(true);
  });
  it("地址填错不能保存,并说明是哪一条", async () => {
    let r = await call("super", "PUT", "/admin-api/payout", { ...good, trc20: BSC });
    expect(r.json()).toMatchObject({ error: "INVALID_ADDRESS", network: "trc20" });
    r = await call("super", "PUT", "/admin-api/payout", { ...good, bep20: "0x55d398326f99059fF775485246999027B3197955" });
    expect(r.json()).toMatchObject({ error: "CONTRACT_ADDRESS", network: "bep20" });
  });
  it("不能绕过密码,从通用设置接口改", async () => {
    expect((await call("super", "PUT", "/admin-api/settings/crypto_payout", { value: good })).statusCode).toBe(400);
  });
  it("保存成功,日志里有新旧地址,没有密码", async () => {
    expect((await call("super", "PUT", "/admin-api/payout", good)).statusCode).toBe(200);
    const log = (await core.admin.auditLogs()).find((l) => l.action === "settings.crypto_payout")!;
    expect(log.after).toEqual({ trc20: TRON, bep20: BSC, coins });
    expect(JSON.stringify(log)).not.toContain("password1");
  });
  it("检查连接:列出账户里开通的币", async () => {
    expect((await call("super", "POST", "/admin-api/payout/check", {})).json().coins).toEqual([{ key: "usdttrc20", enabled: true, minUsd: 3 }]);
  });
});

describe("用户付款", () => {
  it("钱包列出能选的币;下单后付款页只有本人能看;不透露我们的收款地址", async () => {
    const w = (await call("buyer", "GET", "/api/wallet")).json();
    expect(w.payCoins.map((c: any) => c.key)).toEqual(["usdttrc20", "usdtbsc"]);
    const bad = await call("buyer", "POST", "/api/orders", { packageId: w.packages[0].id, payCoin: "usdcbsc" });
    expect([bad.statusCode, bad.json().error]).toEqual([409, "PAY_COIN_UNAVAILABLE"]);
    const o = (await call("buyer", "POST", "/api/orders", { packageId: w.packages[0].id, payCoin: "usdttrc20" })).json();
    expect(o.payUrl).toBe(`http://web/pay/${o.orderId}`);
    const r = await call("buyer", "GET", `/api/orders/${o.orderId}`);
    expect(r.json().order).toMatchObject({ status: "confirming", pay: { coin: "USDT", network: "TRC20", address: "TPayHere", amount: "5.12", expiresAt: "2030-01-01T00:00:00.000Z" } });
    expect(r.body).not.toContain(TRON);
    expect((await call("other", "GET", `/api/orders/${o.orderId}`)).statusCode).toBe(404);
  });
});
