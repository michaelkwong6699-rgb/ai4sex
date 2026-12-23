"use client";
import { useEffect, useState } from "react";
import { useApp } from "@/lib/app";
import { api, ApiError } from "@/lib/api";
import { authErr, authT } from "./authText";
import { DemoCodeNote } from "./DemoCodeNote";

/** 验证邮箱卡片:没验证的用户才看得到。验证后领注册赠送,才能充值和提现 */
export function VerifyEmail() {
  const { t, locale, me, config, refresh } = useApp();
  const at = (k: string, v?: Record<string, string | number>) => authT(locale, k, v);
  const [step, setStep] = useState<"email" | "code" | "done">("email");
  const [email, setEmail] = useState<string | null>(null); // null = 用注册时的邮箱;点「修改邮箱」后可以换
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (wait <= 0) return; const id = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(id); }, [wait]);

  const bonus = config?.signupBonus.credits ?? 0;
  if (step === "done") return <p className="rounded-xl bg-emerald-500/15 p-3 text-sm text-emerald-200" role="status" data-testid="verify-done">✅ {bonus > 0 ? at("verify_done_bonus", { n: bonus }) : at("verify_done")}</p>;
  if (!me?.needsEmailVerify) return null;

  const showError = (e: unknown) => {
    const c = e instanceof ApiError ? e.code : "";
    const d = e instanceof ApiError ? e.data : {};
    if (c === "EMAIL_ALREADY_VERIFIED") { refresh(); return; } // 在别的窗口验证过了
    setErr(authErr(locale, c, { n: d?.remaining ?? 0, s: d?.retryAfter ?? 60 }) ?? t("err_generic"));
  };
  async function send(e?: React.FormEvent) {
    e?.preventDefault(); setErr(""); setBusy(true);
    const to = email ?? me!.email!;
    try {
      const r = await api<{ email: string; resendInSeconds: number; demoCode?: string }>("/api/me/email/start", { body: { email: to } });
      setSentTo(r.email); setWait(r.resendInSeconds); setCode(r.demoCode ?? ""); setDemoCode(r.demoCode ?? null); setStep("code");
    } catch (x) {
      // 刚发过一次(比如离开页面又回来):上一个验证码还有效,直接让用户填
      if (x instanceof ApiError && x.code === "CODE_TOO_SOON" && x.data?.email) { setSentTo(x.data.email); setWait(x.data.retryAfter ?? 60); setStep("code"); }
      showError(x);
    } finally { setBusy(false); }
  }
  async function verify(e: React.FormEvent) {
    e.preventDefault(); setErr(""); setBusy(true);
    try { await api("/api/me/email/verify", { body: { code } }); setStep("done"); await refresh(); }
    catch (x) { showError(x); } finally { setBusy(false); }
  }

  const errBox = err && <p className="rounded-lg bg-rose-500/10 p-2 text-sm text-rose-300" role="alert" data-testid="verify-error">{err}</p>;
  return (
    <form onSubmit={step === "email" ? send : verify} className="card space-y-3 border-amber-400/40 p-5" data-testid="verify-email">
      <div>
        <h2 className="font-semibold">📩 {bonus > 0 ? at("verify_bonus", { n: bonus }) : at("verify_title")}</h2>
        <p className="mt-1 text-sm text-white/60">{at("verify_need")}</p>
      </div>
      {step === "email" ? <>
        {email === null
          ? <p className="flex flex-wrap items-center gap-x-3 text-sm"><span className="break-all" dir="ltr" data-testid="verify-address">{me.email}</span><button type="button" className="text-rose-300 underline" onClick={() => setEmail(me.email ?? "")} data-testid="verify-change">{at("change_email")}</button></p>
          : <input className="input" type="email" required maxLength={200} autoComplete="email" aria-label={t("email")} placeholder={t("email")} value={email} onChange={(e) => setEmail(e.target.value)} data-testid="verify-new-email" autoFocus />}
        {errBox}
        <button className="btn-primary w-full" disabled={busy} data-testid="verify-send">{at("send_code")}</button>
      </> : <>
        <p className="text-sm text-white/80" data-testid="verify-sent">{at("code_sent", { email: sentTo, m: config?.auth?.codeTtlMinutes ?? 10 })}</p>
        <p className="text-xs text-white/50">{at("code_spam")}</p>
        {demoCode && <DemoCodeNote code={demoCode} />}
        <input className="input text-center font-mono text-2xl tracking-[0.5em] placeholder:font-sans placeholder:text-base placeholder:tracking-normal" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required
          aria-label={at("code_ph")} placeholder={at("code_ph")} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} data-testid="verify-code" autoFocus />
        {errBox}
        <button className="btn-primary w-full" disabled={busy || code.length !== 6} data-testid="verify-submit">{at("verify_submit")}</button>
        <div className="flex items-center justify-between text-sm">
          <button type="button" className="text-white/60 hover:text-white" onClick={() => { setStep("email"); setEmail(sentTo); setErr(""); }} data-testid="verify-back">{at("change_email")}</button>
          <button type="button" className="text-rose-300 disabled:text-white/40" disabled={wait > 0 || busy} onClick={() => send()} data-testid="verify-resend">{wait > 0 ? at("resend_in", { s: wait }) : at("resend")}</button>
        </div>
      </>}
    </form>
  );
}
