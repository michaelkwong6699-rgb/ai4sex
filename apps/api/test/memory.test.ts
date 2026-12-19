import { describe, it, expect, beforeAll, afterAll } from "vitest";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { connectDb, createCore, mockChat, mockImage, mockPayments, schema, seed } from "@ai4sex/core";
import { buildApp } from "../src/app.js";

// 角色互动记忆:网站接口 + 后台
let close: () => Promise<void>;
let app: Awaited<ReturnType<typeof buildApp>>;
let core: ReturnType<typeof createCore>;
let jar: Record<string, string> = {};
let admin: Record<string, string> = {};
const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => Object.fromEntries(res.cookies.map((c) => [c.name, c.value]));
const DAY = 86400_000;

beforeAll(async () => {
  const c = await connectDb({ url: "", pgliteDir: "memory" });
  close = c.close;
  const mediaDir = path.join(os.tmpdir(), "ai4sex-mem-api");
  core = createCore({ db: c.db, chat: mockChat, image: mockImage, payments: mockPayments("http://web"), mediaDir, mediaBaseUrl: "/media", staticDir: path.resolve("static") });
  await seed(core, { adminEmail: "admin@t.io", adminPassword: "password1" });
  app = await buildApp(core, { sessionSecret: "test-secret-test-secret-test-secret", production: false, paymentMode: "mock", mediaDir, staticDir: path.resolve("static"), adminRequire2fa: false });
  let r = await app.inject({ method: "POST", url: "/api/gate", payload: { age: true, terms: true } });
  jar = cookiesOf(r);
  r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: "mem@t.io", password: "password1" }, cookies: jar });
  jar = { ...jar, ...cookiesOf(r) };
  r = await app.inject({ method: "POST", url: "/admin-api/login", payload: { email: "admin@t.io", password: "password1" } });
  admin = cookiesOf(r);
});
afterAll(async () => { await app.close(); await close(); });
const age = async (days: number) => core.db.update(schema.conversations).set({ lastInteractionAt: new Date(Date.now() - days * DAY) });

describe("角色互动记忆 API", () => {
  it("聊天页带记忆状态:没互动前没有倒计时;发消息后还剩 7 天", async () => {
    let r = await app.inject({ method: "GET", url: "/api/chat/luna", cookies: jar });
    expect(r.json().memory).toMatchObject({ enabled: true, retentionDays: 7, expiresAt: null, daysTogether: 0 });
    r = await app.inject({ method: "POST", url: "/api/chat/luna/messages", payload: { text: "hi", requestId: "mem-0001" }, cookies: jar });
    expect(r.json().memoryReset).toBe(false);
    const left = new Date(r.json().memory.expiresAt).getTime() - Date.now();
    expect(left).toBeGreaterThan(7 * DAY - 60_000);
    r = await app.inject({ method: "GET", url: "/api/me/memories", cookies: jar });
    expect(r.json().memories.map((m: any) => m.slug)).toEqual(["luna"]);
  });

  it("8 天没互动:打开聊天页看不到旧聊天;再发消息 memoryReset = true", async () => {
    await age(8);
    let r = await app.inject({ method: "GET", url: "/api/chat/luna", cookies: jar });
    expect(r.json().messages).toHaveLength(0);
    expect(r.json().memory.resetCount).toBe(1);
    expect(r.json().memory.resetAt).toBeTruthy();
    r = await app.inject({ method: "POST", url: "/api/chat/luna/messages", payload: { text: "hi again", requestId: "mem-0002" }, cookies: jar });
    expect(r.json().memory.daysTogether).toBe(1);
    // 再过期一次,这次在发消息时才发现
    await age(9);
    r = await app.inject({ method: "POST", url: "/api/chat/luna/messages", payload: { text: "hello?", requestId: "mem-0003" }, cookies: jar });
    expect(r.json().memoryReset).toBe(true);
    r = await app.inject({ method: "GET", url: "/api/chat/luna", cookies: jar });
    expect(r.json().messages).toHaveLength(2);
  });

  it("后台:设置 + 统计;提醒时间不能长于保留期;客服手动清零写入操作日志", async () => {
    let r = await app.inject({ method: "GET", url: "/admin-api/companion-memory", cookies: admin });
    expect(r.json().settings).toEqual({ enabled: true, retentionDays: 7, remindHoursBefore: 24, archiveDays: 30 });
    expect(r.json().stats.active).toBe(1);
    r = await app.inject({ method: "PUT", url: "/admin-api/settings/companion_memory", payload: { value: { enabled: true, retentionDays: 1, remindHoursBefore: 24, archiveDays: 30 } }, cookies: admin });
    expect(r.json().error).toBe("REMIND_TOO_EARLY");
    r = await app.inject({ method: "PUT", url: "/admin-api/settings/companion_memory", payload: { value: { enabled: true, retentionDays: 14, remindHoursBefore: 48, archiveDays: 60 } }, cookies: admin });
    expect(r.statusCode).toBe(200);
    r = await app.inject({ method: "GET", url: "/api/chat/luna", cookies: jar });
    expect(r.json().memory.retentionDays).toBe(14);
    const [u] = await core.db.select().from(schema.users).where(eq(schema.users.email, "mem@t.io"));
    const luna = (await core.chars.bySlug("luna"))!;
    r = await app.inject({ method: "GET", url: `/admin-api/users/${u!.id}`, cookies: admin });
    expect(r.json().conversations[0]).toMatchObject({ name: "Luna", resetCount: 2 });
    expect(r.json().memory.retentionDays).toBe(14);
    r = await app.inject({ method: "POST", url: `/admin-api/users/${u!.id}/memory-reset`, payload: { characterId: luna.id, reason: "用户要求清空" }, cookies: admin });
    expect(r.json()).toEqual({ ok: true });
    r = await app.inject({ method: "GET", url: "/api/chat/luna", cookies: jar });
    expect(r.json().messages).toHaveLength(0);
    const logs = await core.db.select().from(schema.auditLogs).where(eq(schema.auditLogs.action, "user.memory_reset"));
    expect(logs).toHaveLength(1);
  });
});

describe("亲密度 API", () => {
  it("聊天返回亲密度;升级时带 intimacyUp(按用户语言的称号);后台校验等级设置", async () => {
    let r = await app.inject({ method: "GET", url: "/api/chat/kai", cookies: jar });
    expect(r.json().memory.intimacy).toMatchObject({ enabled: true, value: 0, level: 1, emoji: "🤍" });
    const [u] = await core.db.select().from(schema.users).where(eq(schema.users.email, "mem@t.io"));
    const kai = (await core.chars.bySlug("kai"))!;
    r = await app.inject({ method: "POST", url: "/api/chat/kai/messages", payload: { text: "hey", requestId: "int-0001" }, cookies: jar });
    expect(r.json().memory.intimacy.value).toBe(1);
    expect(r.json().intimacyUp).toBeNull();
    await core.db.update(schema.conversations).set({ intimacy: 79 }).where(eq(schema.conversations.characterId, kai.id));
    r = await app.inject({ method: "POST", url: "/api/chat/kai/messages", payload: { text: "hey again", requestId: "int-0002" }, cookies: jar });
    expect(r.json().intimacyUp).toEqual({ level: 3, emoji: "💗", name: "Crush" });
    r = await app.inject({ method: "GET", url: "/api/me/memories", cookies: jar });
    expect(r.json().memories.find((m: any) => m.slug === "kai").intimacy).toMatchObject({ value: 80, name: "Crush" });
    // 后台
    r = await app.inject({ method: "GET", url: "/admin-api/companion-memory", cookies: admin });
    const cfg = r.json().intimacy;
    expect(cfg.levels).toHaveLength(5);
    expect(r.json().stats.intimacy.levels).toHaveLength(5);
    const bad1 = { ...cfg, levels: cfg.levels.map((l: any, i: number) => (i === 0 ? { ...l, min: 5 } : l)) };
    r = await app.inject({ method: "PUT", url: "/admin-api/settings/companion_intimacy", payload: { value: bad1 }, cookies: admin });
    expect(r.json().error).toBe("INTIMACY_FIRST_LEVEL_ZERO");
    const bad2 = { ...cfg, levels: cfg.levels.map((l: any, i: number) => (i === 2 ? { ...l, min: 10 } : l)) };
    r = await app.inject({ method: "PUT", url: "/admin-api/settings/companion_intimacy", payload: { value: bad2 }, cookies: admin });
    expect(r.json().error).toBe("INTIMACY_LEVELS_ORDER");
    const ok = { ...cfg, levels: cfg.levels.map((l: any, i: number) => (i === 2 ? { ...l, name: { ...l.name, en: "Flirting" } } : l)) };
    r = await app.inject({ method: "PUT", url: "/admin-api/settings/companion_intimacy", payload: { value: ok }, cookies: admin });
    expect(r.statusCode).toBe(200);
    r = await app.inject({ method: "GET", url: "/api/chat/kai", cookies: jar });
    expect(r.json().memory.intimacy.name).toBe("Flirting");
    r = await app.inject({ method: "GET", url: `/admin-api/users/${u!.id}`, cookies: admin });
    expect(r.json().conversations.find((c: any) => c.name === "Kai")).toMatchObject({ intimacy: 80 });
  });
});
