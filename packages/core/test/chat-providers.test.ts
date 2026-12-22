import { describe, it, expect, afterEach, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { cottokenChat, mockImage, providersFromEnv, veniceChat, withBackup } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";

/** Venice(OpenAI 兼容接口)。不调用真实接口:只替换 fetch */
const input = { persona: "You are a baker.", characterName: "Luna", history: [{ role: "user" as const, content: "hey" }, { role: "assistant" as const, content: "hi" }], userText: "how are you?", locale: "zh-CN", nickname: "Max" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
const reply = (content: string, finish = "stop") => json({ choices: [{ message: { role: "assistant", content }, finish_reason: finish }], usage: { prompt_tokens: 1000, completion_tokens: 200 } });
const upstream = (fn: () => Response) => {
  const sent: { url: string; auth: string; body: any }[] = [];
  vi.stubGlobal("fetch", async (url: any, init: any) => { sent.push({ url: String(url), auth: new Headers(init.headers).get("authorization") ?? "", body: JSON.parse(init.body) }); return fn(); });
  return sent;
};
afterEach(() => { vi.unstubAllGlobals(); });

describe("Venice 聊天", () => {
  it("成功:带上人设、历史、语言和称呼,返回回复和成本", async () => {
    const sent = upstream(() => reply("我很好呀,Max。"));
    const r = await veniceChat("k1").chat(input);
    expect(r).toMatchObject({ text: "我很好呀,Max。", provider: "venice", costUsdMicros: 135 }); // 1000×0.075 + 200×0.3(每百万 token 美元价)
    expect(sent[0]!.url).toBe("https://api.venice.ai/api/v1/chat/completions");
    expect(sent[0]!.auth).toBe("Bearer k1");
    const [system, ...rest] = sent[0]!.body.messages;
    expect(system.role).toBe("system");
    for (const part of ["You are a baker.", "Luna", "Simplified Chinese", "Max"]) expect(system.content).toContain(part);
    expect(rest).toEqual([...input.history, { role: "user", content: "how are you?" }]);
    expect(sent[0]!.body.model).toBe(r.model);
  });
  it("系统提示词固定写明:角色都是成年人,拒绝涉及未成年人的内容", async () => {
    const sent = upstream(() => reply("ok"));
    await veniceChat("k1").chat({ ...input, persona: "" });
    expect(sent[0]!.body.messages[0].content).toMatch(/adult/i);
    expect(sent[0]!.body.messages[0].content).toMatch(/minor/i);
  });
  it("余额不足、限流、5xx、返回的不是 JSON、空回复:都算上游错误", async () => {
    for (const res of [() => json({ error: "Insufficient balance" }, 402), () => json({ error: "slow down" }, 429), () => new Response("<html>bad gateway</html>", { status: 502 }), () => reply("  ")]) {
      upstream(res);
      await expect(veniceChat("k1").chat(input)).rejects.toMatchObject({ kind: "error" });
    }
  });
  it("超时 → timeout;被内容审核拦截 → blocked", async () => {
    vi.stubGlobal("fetch", async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); });
    await expect(veniceChat("k1").chat(input)).rejects.toMatchObject({ kind: "timeout" });
    upstream(() => reply("", "content_filter"));
    await expect(veniceChat("k1").chat(input)).rejects.toMatchObject({ kind: "blocked" });
  });
  it("PROVIDER_CHAT=venice 且有密钥才启用;没有密钥用模拟", () => {
    expect(providersFromEnv({ PROVIDER_CHAT: "venice", VENICE_API_KEY: "k1" }).chat.name).toBe("venice");
    expect(providersFromEnv({ PROVIDER_CHAT: "venice" }).chat.name).toBe("mock");
    expect(providersFromEnv({ VENICE_API_KEY: "k1" }).chat.name).toBe("mock");
  });
  it("Venice 出错时,用户的积分自动退还", async () => {
    const ctx = await freshDb();
    try {
      const core = createCore({ db: ctx.db, chat: veniceChat("k1"), image: mockImage, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "ai4sex-test-media"), mediaBaseUrl: "/media" });
      await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
      const u = await core.accounts.register({ email: "x@y.io", password: "password1", ageConfirmed: true, country: "US", locale: "en" });
      const luna = (await core.chars.bySlug("luna"))!;
      upstream(() => json({ error: "Insufficient balance" }, 402));
      await expect(core.chat.send({ userId: u.id, characterId: luna.id, text: "hi", requestId: "v1", channel: "web" })).rejects.toMatchObject({ code: "UPSTREAM_ERROR" });
      expect((await core.ledger.balance(u.id)).total).toBe(30);
      upstream(() => reply("Hello you."));
      expect((await core.chat.send({ userId: u.id, characterId: luna.id, text: "hi", requestId: "v2", channel: "web" })).balance.total).toBe(29);
    } finally { await ctx.close(); }
  });
});

describe("备用上游 cottoken", () => {
  const VENICE = "https://api.venice.ai/", COTTOKEN = "https://api.cottoken.com/v1/chat/completions";
  /** 按地址分别决定两家的返回 */
  const both = (venice: () => Response, cottoken: () => Response) => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: any) => { asked.push(String(url)); return String(url).startsWith(VENICE) ? venice() : cottoken(); });
    return asked;
  };
  const chat = () => withBackup(veniceChat("k1"), cottokenChat("k2"));
  afterEach(() => { vi.restoreAllMocks(); });

  it("Venice 正常时不碰备用", async () => {
    const asked = both(() => reply("from venice"), () => reply("from cottoken"));
    expect(await chat().chat(input)).toMatchObject({ text: "from venice", provider: "venice" });
    expect(asked).toHaveLength(1);
  });
  it("Venice 出错或超时:自动换备用,结果记在备用名下,并留下日志", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const asked = both(() => json({ error: "Insufficient balance" }, 402), () => reply("from cottoken"));
    expect(await chat().chat(input)).toMatchObject({ text: "from cottoken", provider: "cottoken" });
    expect(asked[1]).toBe(COTTOKEN);
    both(() => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); }, () => reply("from cottoken"));
    expect((await chat().chat(input)).provider).toBe("cottoken");
    expect(warn).toHaveBeenCalledTimes(2);
  });
  it("内容被 Venice 拦截:不换备用去绕过审核", async () => {
    const asked = both(() => reply("", "content_filter"), () => reply("from cottoken"));
    await expect(chat().chat(input)).rejects.toMatchObject({ kind: "blocked" });
    expect(asked).toHaveLength(1);
  });
  it("两家都失败:报错(积分由上层退还)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    both(() => json({}, 500), () => json({}, 500));
    await expect(chat().chat(input)).rejects.toMatchObject({ kind: "error" });
  });
  it("PROVIDER_CHAT_BACKUP=cottoken 且有密钥时才启用备用", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    both(() => json({}, 500), () => reply("from cottoken"));
    const env = { PROVIDER_CHAT: "venice", VENICE_API_KEY: "k1", COTTOKEN_API_KEY: "k2" };
    expect((await providersFromEnv({ ...env, PROVIDER_CHAT_BACKUP: "cottoken" }).chat.chat(input)).provider).toBe("cottoken");
    await expect(providersFromEnv(env).chat.chat(input)).rejects.toMatchObject({ kind: "error" });
  });
});
