"use client";
import { useState } from "react";
import { api, errText, ApiError } from "@/lib/api";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [needTotp, setNeedTotp] = useState(false);
  const [err, setErr] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    try {
      await api("/login", { body: { email, password, totp: totp || undefined } });
      location.href = "/";
    } catch (x) {
      if (x instanceof ApiError && x.code === "TOTP_REQUIRED") setNeedTotp(true);
      setErr(errText(x));
    }
  }
  return (
    <div className="flex min-h-screen items-center justify-center">
      <form onSubmit={submit} className="panel w-80 space-y-3 p-6">
        <h1 className="text-lg font-bold">Ai4Sex 管理后台</h1>
        <input className="field" placeholder="管理员邮箱" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="admin-email" />
        <input className="field" type="password" placeholder="密码" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="admin-password" />
        {needTotp && <input className="field" placeholder="两步验证码(6 位)" value={totp} onChange={(e) => setTotp(e.target.value)} />}
        {err && <p className="text-sm text-rose-600">{err}</p>}
        <button className="btn-dark w-full" data-testid="admin-submit">登录</button>
      </form>
    </div>
  );
}
