"use client";
import { useState } from "react";
import { api, errText } from "@/lib/api";
import { useAdmin, PageTitle } from "@/components/Layout";

export default function Security() {
  const admin = useAdmin();
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");
  if (admin?.totpEnabled) return <div><PageTitle title="两步验证" /><div className="panel p-4 text-emerald-700">✅ 已开启两步验证</div></div>;
  return (
    <div className="max-w-lg space-y-4 text-sm">
      <PageTitle title="开启两步验证" sub="正式环境强制开启。使用 Google Authenticator、1Password 等验证器 App。" />
      {!setup ? <button className="btn-dark" onClick={async () => setSetup(await api("/totp/setup", { body: {} }))}>开始设置</button> : (
        <div className="panel space-y-3 p-4">
          <p>1. 在验证器 App 中"手动输入密钥":</p>
          <code className="block break-all rounded bg-gray-100 p-2">{setup.secret}</code>
          <p className="text-xs text-gray-500">或复制此链接到支持的 App:<br /><span className="break-all">{setup.otpauthUrl}</span></p>
          <p>2. 输入 App 显示的 6 位数字:</p>
          <input className="field max-w-40" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="btn-dark" onClick={async () => { try { await api("/totp/enable", { body: { code } }); location.href = "/"; } catch (e) { setMsg(errText(e)); } }}>确认开启</button>
          {msg && <p className="text-rose-600">{msg}</p>}
        </div>
      )}
    </div>
  );
}
