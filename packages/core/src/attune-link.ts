import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import type { DB } from "./db/client.js";
import { settings as settingsTable } from "./db/schema.js";
import { BridgeError } from "./attune-bridge.js";

/**
 * 本站 → 知音嵌入版的连接(地址 + 共享密钥)。
 * 后台填了就用后台的,没填用环境变量。密钥加密后存数据库,加密用的主密钥只在环境变量里(SESSION_SECRET)。
 * 单独一行存,不进 DEFAULT_SETTINGS:这样「读取全部设置」的接口不会带上它。
 */
const ROW = "attune_link";
interface Row { internalUrl: string; secretEnc: string }
export type SecretFrom = "admin" | "env" | "unreadable";
export type LinkTest = { result: "ok"; version: string } | { result: "wrong_secret" | "not_embedded" | "unreachable" | "bad_response" };

export function createAttuneLink(db: DB, cfg: { masterSecret: string; production: boolean; env: { secret: string; publicUrl: string; internalUrl: string } }) {
  const key = Buffer.from(crypto.hkdfSync("sha256", cfg.masterSecret, "", "ai4sex:attune-link:v1", 32));
  function seal(text: string) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv("aes-256-gcm", key, iv);
    const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
    return [iv, c.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
  }
  /** 解不开(主密钥换过,或数据损坏)返回 null */
  function open(sealed: string) {
    try {
      const [iv, tag, body] = sealed.split(".").map((x) => Buffer.from(x, "base64url"));
      const d = crypto.createDecipheriv("aes-256-gcm", key, iv!, { authTagLength: 16 });
      d.setAuthTag(tag!);
      return Buffer.concat([d.update(body!), d.final()]).toString("utf8");
    } catch { return null; }
  }

  async function row(): Promise<Row> {
    const [r] = await db.select().from(settingsTable).where(eq(settingsTable.key, ROW));
    return { internalUrl: "", secretEnc: "", ...(r?.value as Partial<Row> | undefined) };
  }
  async function current() {
    const r = await row();
    const saved = r.secretEnc ? open(r.secretEnc) : null;
    const secretFrom: SecretFrom = !r.secretEnc ? "env" : saved ? "admin" : "unreadable";
    // 解不开时地址也退回环境变量:不能把环境变量里的密钥发给后台填的地址
    const useSaved = r.internalUrl && secretFrom !== "unreadable";
    return {
      savedUrl: r.internalUrl, secretFrom, secret: saved ?? cfg.env.secret,
      internalUrl: useSaved ? r.internalUrl : cfg.env.internalUrl.replace(/\/$/, ""),
      publicUrl: useSaved ? r.internalUrl : cfg.env.publicUrl.replace(/\/$/, ""),
    };
  }

  function cleanUrl(raw: string) {
    let u: URL;
    try { u = new URL(raw); } catch { throw new BridgeError("INVALID_URL"); }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    const okProtocol = u.protocol === "https:" || (u.protocol === "http:" && (local || !cfg.production));
    if (!okProtocol || u.username || u.password) throw new BridgeError("INVALID_URL");
    return u.origin;
  }

  /** 请求知音的内部接口。不跟随跳转,避免把密钥带到别的网站 */
  async function request(path: string, timeoutMs: number) {
    const c = await current();
    return fetch(c.internalUrl + path, { headers: { "x-attune-bridge": c.secret }, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  }

  return {
    current, request,
    /** 给后台看的:永远不含密钥 */
    async view() {
      const c = await current();
      return { internalUrl: c.savedUrl, activeUrl: c.internalUrl, secretFrom: c.secretFrom };
    },
    /** secret:字符串 = 换新的;null = 清掉(改用环境变量);不传 = 保持不变 */
    async save(input: { internalUrl: string; secret?: string | null }) {
      const before = await row();
      const internalUrl = input.internalUrl ? cleanUrl(input.internalUrl) : "";
      // 换了地址就必须重新填密钥:否则改一下地址就能把现有密钥骗出去
      if (internalUrl && internalUrl !== before.internalUrl && !input.secret) throw new BridgeError("SECRET_REQUIRED");
      if (internalUrl && input.secret === null) throw new BridgeError("SECRET_REQUIRED");
      const secretEnc = input.secret ? seal(input.secret) : input.secret === null ? "" : before.secretEnc;
      const value: Row = { internalUrl, secretEnc };
      await db.insert(settingsTable).values({ key: ROW, value }).onConflictDoUpdate({ target: settingsTable.key, set: { value, updatedAt: new Date() } });
    },
    /** 「测试连接」;定时任务也用它唤醒知音,处理没退完的积分 */
    async test(): Promise<LinkTest> {
      let r: Response;
      try { r = await request("/api/bridge/ping", 15_000); } catch { return { result: "unreachable" }; } // 知音休眠后第一次启动较慢
      if (r.status === 403) return { result: "wrong_secret" };
      if (r.status === 404) return { result: "not_embedded" };
      const body = (r.ok ? await r.json().catch(() => null) : null) as { ok?: boolean; version?: unknown } | null;
      return body?.ok === true ? { result: "ok", version: String(body.version ?? "").slice(0, 40) } : { result: "bad_response" };
    },
  };
}
export type AttuneLink = ReturnType<typeof createAttuneLink>;
