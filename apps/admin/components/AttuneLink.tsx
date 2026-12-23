"use client";
import { useEffect, useState } from "react";
import { api, errText } from "@/lib/api";

interface Link { internalUrl: string; activeUrl: string; secretFrom: "admin" | "env" | "unreadable" }
type Result = "ok" | "wrong_secret" | "not_embedded" | "unreachable" | "bad_response";

const RESULT: Record<Result, string> = {
  ok: "✅ 已连接",
  wrong_secret: "❌ 密钥不一致:请确认两边填的是同一个密钥",
  not_embedded: "❌ 对方不是嵌入版:这个地址可能是独立版知音,或者还没有更新到支持接入的版本",
  unreachable: "❌ 打不开这个地址:请检查有没有写错,或稍后再试(知音刚醒来时会慢一点)",
  bad_response: "❌ 这个地址有回应,但不是知音:请检查地址有没有写错",
};
const SECRET_STATE: Record<Link["secretFrom"], string> = {
  admin: "已保存(不显示)。要更换就填新的,留空表示不变",
  env: "现在用的是服务器环境变量里的密钥",
  unreadable: "⚠️ 之前保存的密钥读不出来了,请重新填写",
};
const newSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");

/** 知音嵌入版的连接:地址 + 密钥 + 测试连接。密钥只能填,保存后不再显示 */
export function AttuneLink({ onChange }: { onChange: () => void }) {
  const [link, setLink] = useState<Link | null>(null);
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const show = (l: Link) => { setLink(l); setUrl(l.internalUrl); setSecret(""); };
  useEffect(() => { api<Link>("/attune/link").then(show).catch((e) => setMsg(errText(e))); }, []);
  if (!link) return msg ? <div className="panel p-4 text-rose-700">{msg}</div> : null;

  const run = async (work: () => Promise<string>) => {
    setBusy(true); setMsg("");
    try { setMsg(await work()); } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  };
  const save = (body: object) => run(async () => { show(await api<Link>("/attune/link", { method: "PUT", body })); onChange(); return "✅ 已保存,马上生效"; });
  const test = () => run(async () => {
    const r = await api<{ result: Result; version?: string }>("/attune/link/test", { method: "POST" });
    onChange();
    return RESULT[r.result] + (r.version ? `(知音版本 ${r.version})` : "");
  });
  const dirty = url !== link.internalUrl || !!secret;
  const reset = () => { if (confirm("清空后会改用服务器环境变量里的地址和密钥。确定吗?")) void save({ internalUrl: "", secret: null }); };

  return (
    <div className="panel space-y-3 p-4" data-testid="al-panel">
      <h2 className="font-semibold">连接设置</h2>
      <p className="text-xs text-gray-500">只有超级管理员能改。密钥要和嵌入版知音的 ATTUNE_BRIDGE_SECRET 完全一样;换地址时必须重新填密钥。</p>
      <label className="block max-w-xl">嵌入版知音的地址(留空用服务器环境变量,现在是 {link.activeUrl})
        <input className="field" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value.trim())} data-testid="al-url" /></label>
      <div className="max-w-xl">
        <label className="block" htmlFor="al-secret">连接密钥(至少 32 位)</label>
        <div className="flex gap-2">
          <input id="al-secret" className="field font-mono" autoComplete="off" spellCheck={false} value={secret} onChange={(e) => setSecret(e.target.value.trim())} data-testid="al-secret" />
          <button type="button" className="btn-line shrink-0" onClick={() => setSecret(newSecret())} data-testid="al-new">生成新的</button>
        </div>
        <p className={`mt-1 text-xs ${link.secretFrom === "unreadable" ? "text-rose-700" : "text-gray-500"}`} data-testid="al-secret-state">{secret ? "保存后就看不到了,请先复制,填到嵌入版知音那边" : SECRET_STATE[link.secretFrom]}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-dark" disabled={busy || !dirty} onClick={() => save({ internalUrl: url, ...(secret ? { secret } : {}) })} data-testid="al-save">保存连接</button>
        <button type="button" className="btn-line" disabled={busy || dirty} title={dirty ? "请先保存" : undefined} onClick={test} data-testid="al-test">测试连接</button>
        {(link.internalUrl || link.secretFrom !== "env") && <button type="button" className="btn-line" disabled={busy} onClick={reset} data-testid="al-reset">改回环境变量</button>}
        <span role="status" data-testid="al-msg">{busy ? "请稍等…" : msg}</span>
      </div>
    </div>
  );
}
