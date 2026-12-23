"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useApp } from "@/lib/app";
import { api, ApiError } from "@/lib/api";
import { authErr, authT } from "./authText";

// ---------- 人机验证:Cloudflare Turnstile;开发环境是一个勾选框 ----------
declare global {
  interface Window { turnstile?: { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id?: string) => void; remove: (id?: string) => void } }
}
let turnstileLoading: Promise<void> | null = null;
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve();
  turnstileLoading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true; s.onload = () => resolve(); s.onerror = () => { turnstileLoading = null; reject(new Error("turnstile")); };
    document.head.appendChild(s);
  });
  return turnstileLoading;
}

function HumanCheck({ provider, siteKey, locale, onToken, resetKey }: { provider: string; siteKey: string | null; locale: string; onToken: (t: string | null) => void; resetKey: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [dev, setDev] = useState(false);
  useEffect(() => {
    if (provider !== "turnstile" || !siteKey || !box.current) return;
    let id: string | undefined; let gone = false;
    onToken(null);
    loadTurnstile().then(() => {
      if (gone || !box.current || !window.turnstile) return;
      id = window.turnstile.render(box.current, {
        sitekey: siteKey, theme: "dark", language: locale === "zh-CN" ? "zh-cn" : locale === "zh-TW" ? "zh-tw" : locale,
        callback: (t: string) => onToken(t), "expired-callback": () => onToken(null), "error-callback": () => onToken(null),
      });
    }).catch(() => onToken(null));
    return () => { gone = true; if (id) window.turnstile?.remove(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, siteKey, resetKey]);
  useEffect(() => { if (provider === "mock") onToken(dev ? "dev-pass" : null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [dev, provider]);
  if (provider === "turnstile") return <div ref={box} className="min-h-[65px]" data-testid="captcha-turnstile" />;
  if (provider === "mock") return (
    <label className="flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white/80">
      <input type="checkbox" checked={dev} onChange={(e) => setDev(e.target.checked)} data-testid="captcha-dev" /> 🤖 {authT(locale, "captcha_dev")}
    </label>
  );
  return <p className="rounded-lg bg-amber-500/15 p-2 text-xs text-amber-200" data-testid="captcha-missing">{authT(locale, "captcha_missing")}</p>;
}

function GoogleButton({ label, note, href }: { label: string; note?: string; href: string }) {
  return (
    <a href={href} className="flex w-full items-center justify-center gap-3 rounded-xl bg-white px-4 py-3 font-medium text-gray-800 shadow hover:bg-gray-100" data-testid="google">
      <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" /><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" /><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" /><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" /></svg>
      <span>{label}</span>
      {note && <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[11px] font-semibold text-white">{note}</span>}
    </a>
  );
}

function strength(p: string) {
  let s = 0;
  if (p.length >= 8) s++; if (p.length >= 12) s++;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++; if (/\d/.test(p)) s++; if (/[^A-Za-z0-9]/.test(p)) s++;
  const valid = p.length >= 8 && /[A-Za-z]/.test(p) && /\d/.test(p);
  return !valid ? 0 : s >= 4 ? 3 : s >= 3 ? 2 : 1;
}

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const { t, locale, refresh, config } = useApp();
  const at = (k: string, v?: Record<string, string | number>) => authT(locale, k, v);
  const router = useRouter();
  const sp = useSearchParams();
  const rawNext = sp.get("next") || "/";
  const next = rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/";
  const auth = config?.auth;
  const captchaOn = !!auth && (mode === "register" ? auth.captcha.onRegister : auth.captcha.onLogin);

  const [step, setStep] = useState<"form" | "code">("form");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [name, setName] = useState("");
  const [invite, setInvite] = useState("");
  const [fromLink, setFromLink] = useState(false);
  const [code, setCode] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [sentTo, setSentTo] = useState("");
  const [wait, setWait] = useState(0);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [renick, setRenick] = useState(false); // 等验证码时昵称被别人抢先:在验证码这一步直接换一个
  const [invited, setInvited] = useState<string | null>(null);
  const [demoCode, setDemoCode] = useState<string | null>(null);

  useEffect(() => {
    setInvited(sessionStorage.getItem("invitee_bonus"));
    const rc = sessionStorage.getItem("ref_code") || sp.get("ref") || sp.get("invite");
    if (rc && /^[A-Za-z0-9]{4,12}$/.test(rc)) { setInvite(rc.toUpperCase()); setFromLink(true); }
    const e = sp.get("error");
    if (e) setErr(authErr(locale, e) ?? t("err_generic"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  const showError = (e: unknown) => {
    const code = e instanceof ApiError ? e.code : "ERROR";
    const d = e instanceof ApiError ? e.data : {};
    if (code.startsWith("NICKNAME_")) setRenick(true);
    if (code === "CODE_TOO_SOON" && d?.retryAfter) setWait(d.retryAfter);
    setErr(authErr(locale, code, { n: d?.remaining ?? 0, s: d?.retryAfter ?? 60 }) ?? t("err_generic"));
  };
  const afterLogin = async () => {
    sessionStorage.removeItem("ref_code");
    await refresh();
    // 知音单点登录等后端地址要整页跳转
    if (next.startsWith("/api/")) window.location.href = next; else router.push(next);
  };
  const needToken = () => {
    if (captchaOn && auth?.captcha.provider !== "missing" && !token) { setErr(at("captcha_hint")); return true; }
    return false;
  };
  const used = () => { if (auth?.captcha.provider === "turnstile") { setToken(null); setResetKey((k) => k + 1); } }; // Turnstile 口令只能用一次

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (needToken()) return;
    setBusy(true);
    try { await api("/api/auth/login", { body: { email, password, captchaToken: token ?? undefined } }); await afterLogin(); }
    catch (e) { showError(e); used(); } finally { setBusy(false); }
  }

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    setErr("");
    if (password !== password2) { setErr(authErr(locale, "PASSWORD_MISMATCH")!); return; }
    if (strength(password) === 0) { setErr(authErr(locale, "PASSWORD_WEAK")!); return; }
    if (needToken()) return;
    setBusy(true);
    try {
      const r = await api<{ email: string; resendInSeconds: number; demoCode?: string }>("/api/auth/register/start", {
        body: { email, password, passwordConfirm: password2, inviteCode: invite.trim() || undefined, nickname: name, locale, captchaToken: token ?? undefined },
      });
      setRenick(false); setSentTo(r.email); setWait(r.resendInSeconds); setStep("code"); setCode(r.demoCode ?? ""); setDemoCode(r.demoCode ?? null);
    } catch (e) { showError(e); } finally { setBusy(false); used(); }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setErr(""); setBusy(true);
    try { await api("/api/auth/register/verify", { body: { email: sentTo, code: code.trim(), nickname: renick ? name : undefined } }); await afterLogin(); }
    catch (e) { showError(e); } finally { setBusy(false); }
  }

  const googleHref = `/api/auth/google?next=${encodeURIComponent(next)}`;
  const st = strength(password);
  const mismatch = password2.length > 0 && password !== password2;
  const human = captchaOn && auth ? <HumanCheck provider={auth.captcha.provider} siteKey={auth.captcha.siteKey} locale={locale} onToken={setToken} resetKey={resetKey} /> : null;
  const errBox = err && <p className="rounded-lg bg-rose-500/10 p-2 text-sm text-rose-300" data-testid="auth-error">{err}</p>;
  const pwToggle = (
    <button type="button" className="absolute end-2 top-1/2 -translate-y-1/2 text-xs text-white/50 hover:text-white" onClick={() => setShowPw((v) => !v)} data-testid="pw-toggle">
      {showPw ? at("hide") : at("show")}
    </button>
  );

  // ---------- 第二步:填邮箱验证码 ----------
  if (mode === "register" && step === "code") return (
    <form onSubmit={verify} className="card mx-auto mt-6 max-w-sm space-y-3 p-6" data-testid="code-step">
      <p className="text-xs text-white/50">{at("step", { n: 2 })}</p>
      <h1 className="text-xl font-semibold">{t("register_title")}</h1>
      <p className="text-sm text-white/80" data-testid="code-sent">📩 {at("code_sent", { email: sentTo, m: auth?.codeTtlMinutes ?? 10 })}</p>
      <p className="text-xs text-white/50">{at("code_spam")}</p>
      {demoCode && <DemoCodeNote code={demoCode} />}
      <input className="input text-center font-mono text-2xl tracking-[0.5em] placeholder:font-sans placeholder:text-base placeholder:tracking-normal" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required pattern="\d{6}"
        placeholder={at("code_ph")} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} data-testid="code" autoFocus />
      {renick && <input className="input" dir={name ? "auto" : undefined} required minLength={2} maxLength={20} autoComplete="off" placeholder={at("nick_ph")} aria-label={at("nick_label")} value={name} onChange={(e) => setName(e.target.value)} data-testid="display-name" />}
      {errBox}
      <button className="btn-primary w-full" disabled={busy || code.length !== 6} data-testid="verify">{at("verify")}</button>
      {wait <= 0 && human}
      <div className="flex items-center justify-between text-sm">
        <button type="button" className="text-white/60 hover:text-white" onClick={() => { setStep("form"); setErr(""); }} data-testid="change-email">← {at("change_email")}</button>
        <button type="button" className="text-rose-300 disabled:text-white/40" disabled={wait > 0 || busy} onClick={() => sendCode()} data-testid="resend">
          {wait > 0 ? at("resend_in", { s: wait }) : at("resend")}
        </button>
      </div>
    </form>
  );

  // ---------- 登录 / 注册第一步 ----------
  return (
    <form onSubmit={mode === "login" ? login : sendCode} className="card mx-auto mt-6 max-w-sm space-y-3 p-6">
      {mode === "register" && auth?.email !== false && <p className="text-xs text-white/50">{at("step", { n: 1 })}</p>}
      <h1 className="mb-2 text-xl font-semibold">{mode === "login" ? t("login_title") : t("register_title")}</h1>
      {mode === "register" && invited && Number(invited) > 0 && <p className="rounded-lg bg-rose-500/15 p-2 text-sm text-rose-200" data-testid="invited">🎁 {t("aff_invited_bonus", { n: invited })}</p>}

      {auth?.google && (
        <div className="space-y-1">
          <GoogleButton label={at("google")} note={at("recommended")} href={googleHref} />
          {mode === "register" && <p className="text-center text-xs text-white/50">{at("google_note")}</p>}
        </div>
      )}
      {auth?.google && auth.email && (
        <div className="flex items-center gap-3 py-1 text-xs text-white/40"><span className="h-px flex-1 bg-white/15" />{at("or_email")}<span className="h-px flex-1 bg-white/15" /></div>
      )}

      {auth?.email !== false && <>
        {mode === "register" && <div><input className="input" dir={name ? "auto" : undefined} required minLength={2} maxLength={20} autoComplete="off" placeholder={at("nick_ph")} aria-label={at("nick_label")} value={name} onChange={(e) => setName(e.target.value)} data-testid="display-name" /><p className="mt-1 text-xs text-white/50">{at("nick_hint")}</p></div>}
        <input className="input" type="email" required autoComplete="email" placeholder={t("email")} value={email} onChange={(e) => setEmail(e.target.value)} data-testid="email" />
        <div className="relative">
          <input className="input pe-14" type={showPw ? "text" : "password"} required minLength={8} maxLength={128} autoComplete={mode === "login" ? "current-password" : "new-password"}
            placeholder={mode === "register" ? at("pw_hint") : t("password")} value={password} onChange={(e) => setPassword(e.target.value)} data-testid="password" />
          {pwToggle}
        </div>
        {mode === "register" && <>
          {password && (
            <div className="flex items-center gap-2 text-xs" data-testid="pw-strength">
              <div className="flex flex-1 gap-1">{[1, 2, 3].map((i) => <span key={i} className={`h-1 flex-1 rounded ${st >= i ? (st === 1 ? "bg-amber-400" : st === 2 ? "bg-lime-400" : "bg-emerald-400") : "bg-white/15"}`} />)}</div>
              <span className={st === 0 ? "text-rose-300" : "text-white/60"}>{st === 0 ? at("pw_hint") : st === 1 ? at("pw_weak") : st === 2 ? at("pw_ok") : at("pw_strong")}</span>
            </div>
          )}
          <input className="input" type={showPw ? "text" : "password"} required minLength={8} maxLength={128} autoComplete="new-password"
            placeholder={at("pw2")} value={password2} onChange={(e) => setPassword2(e.target.value)} data-testid="password2" />
          {mismatch && <p className="text-xs text-rose-300" data-testid="pw-mismatch">{at("pw_mismatch")}</p>}
          <div>
            <input className="input font-mono uppercase tracking-widest" placeholder={at("invite")} value={invite} maxLength={12}
              onChange={(e) => { setInvite(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "")); setFromLink(false); }} data-testid="invite-code" />
            {fromLink && invite && <p className="mt-1 text-xs text-emerald-300" data-testid="invite-from-link">✓ {at("invite_from_link")}</p>}
          </div>
        </>}
        {mode === "login" && <div className="-mt-1 text-end text-xs"><Link className="text-white/60 hover:text-rose-300" href="/forgot-password" data-testid="forgot">{at("forgot")}</Link></div>}
        {human}
        {errBox}
        <button className="btn-primary w-full" disabled={busy || (mode === "register" && mismatch)} data-testid="submit">
          {mode === "login" ? t("submit_login") : at("send_code")}
        </button>
      </>}
      {auth?.email === false && errBox}

      <p className="text-center text-sm text-white/60">
        {mode === "login" ? <>{t("no_account")} <Link className="text-rose-300" href={`/register${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`}>{t("nav_register")}</Link></>
          : <>{t("have_account")} <Link className="text-rose-300" href={`/login${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`}>{t("nav_login")}</Link></>}
      </p>
    </form>
  );
}

// ---------- 忘记密码 / 重设密码 ----------
export function ResetForm() {
  const { t, locale, refresh, config } = useApp();
  const at = (k: string, v?: Record<string, string | number>) => authT(locale, k, v);
  const router = useRouter();
  const auth = config?.auth;
  const captchaOn = !!auth && auth.captcha.onReset !== false;
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [wait, setWait] = useState(0);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [demoCode, setDemoCode] = useState<string | null>(null);
  useEffect(() => { if (wait <= 0) return; const id = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(id); }, [wait]);
  const showError = (e: unknown) => {
    const c = e instanceof ApiError ? e.code : "ERROR";
    const d = e instanceof ApiError ? e.data : {};
    setErr(authErr(locale, c, { n: d?.remaining ?? 0, s: d?.retryAfter ?? 60 }) ?? t("err_generic"));
  };
  async function send(e?: React.FormEvent) {
    e?.preventDefault(); setErr("");
    if (captchaOn && auth?.captcha.provider !== "missing" && !token) { setErr(at("captcha_hint")); return; }
    setBusy(true);
    try {
      const r = await api<{ email: string; resendInSeconds: number; demoCode?: string }>("/api/auth/reset/start", { body: { email, locale, captchaToken: token ?? undefined } });
      setSentTo(r.email); setWait(r.resendInSeconds); setStep("code"); if (r.demoCode) setCode(r.demoCode); setDemoCode(r.demoCode ?? null);
    } catch (e) { showError(e); } finally {
      setBusy(false);
      if (auth?.captcha.provider === "turnstile") { setToken(null); setResetKey((k) => k + 1); }
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    if (password !== password2) { setErr(authErr(locale, "PASSWORD_MISMATCH")!); return; }
    if (strength(password) === 0) { setErr(authErr(locale, "PASSWORD_WEAK")!); return; }
    setBusy(true);
    try { await api("/api/auth/reset/verify", { body: { email: sentTo, code: code.trim(), password, passwordConfirm: password2 } }); await refresh(); router.push("/"); }
    catch (e) { showError(e); } finally { setBusy(false); }
  }
  const human = captchaOn && auth ? <HumanCheck provider={auth.captcha.provider} siteKey={auth.captcha.siteKey} locale={locale} onToken={setToken} resetKey={resetKey} /> : null;
  const errBox = err && <p className="rounded-lg bg-rose-500/10 p-2 text-sm text-rose-300" data-testid="auth-error">{err}</p>;
  const back = <p className="text-center text-sm"><Link className="text-rose-300" href="/login" data-testid="back-login">← {at("back_login")}</Link></p>;

  if (step === "email") return (
    <form onSubmit={send} className="card mx-auto mt-6 max-w-sm space-y-3 p-6" data-testid="reset-email-step">
      <h1 className="text-xl font-semibold">{at("reset_title")}</h1>
      <p className="text-sm text-white/70">{at("reset_desc")}</p>
      <input className="input" type="email" required autoComplete="email" placeholder={t("email")} value={email} onChange={(e) => setEmail(e.target.value)} data-testid="email" />
      {human}
      {errBox}
      <button className="btn-primary w-full" disabled={busy} data-testid="reset-send">{at("reset_send")}</button>
      {back}
    </form>
  );
  const st = strength(password);
  const mismatch = password2.length > 0 && password !== password2;
  return (
    <form onSubmit={submit} className="card mx-auto mt-6 max-w-sm space-y-3 p-6" data-testid="reset-code-step">
      <h1 className="text-xl font-semibold">{at("reset_title")}</h1>
      <p className="text-sm text-white/80" data-testid="reset-sent">📩 {at("reset_sent", { email: sentTo, m: auth?.codeTtlMinutes ?? 10 })}</p>
      <p className="text-xs text-white/50">{at("code_spam")}</p>
      {demoCode && <DemoCodeNote code={demoCode} />}
      <input className="input text-center font-mono text-2xl tracking-[0.5em] placeholder:font-sans placeholder:text-base placeholder:tracking-normal" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required
        placeholder={at("code_ph")} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} data-testid="code" />
      <div className="relative">
        <input className="input pe-14" type={showPw ? "text" : "password"} required minLength={8} maxLength={128} autoComplete="new-password" placeholder={at("new_pw")} value={password} onChange={(e) => setPassword(e.target.value)} data-testid="password" />
        <button type="button" className="absolute end-2 top-1/2 -translate-y-1/2 text-xs text-white/50 hover:text-white" onClick={() => setShowPw((v) => !v)}>{showPw ? at("hide") : at("show")}</button>
      </div>
      {password && st === 0 && <p className="text-xs text-rose-300">{at("pw_hint")}</p>}
      <input className="input" type={showPw ? "text" : "password"} required minLength={8} maxLength={128} autoComplete="new-password" placeholder={at("new_pw2")} value={password2} onChange={(e) => setPassword2(e.target.value)} data-testid="password2" />
      {mismatch && <p className="text-xs text-rose-300" data-testid="pw-mismatch">{at("pw_mismatch")}</p>}
      <p className="text-xs text-white/50">{at("reset_note")}</p>
      {errBox}
      <button className="btn-primary w-full" disabled={busy || code.length !== 6 || mismatch} data-testid="reset-submit">{at("reset_submit")}</button>
      {wait <= 0 && human}
      <div className="flex items-center justify-between text-sm">
        <button type="button" className="text-white/60 hover:text-white" onClick={() => { setStep("email"); setErr(""); }} data-testid="change-email">← {at("change_email")}</button>
        <button type="button" className="text-rose-300 disabled:text-white/40" disabled={wait > 0 || busy} onClick={() => send()} data-testid="resend">{wait > 0 ? at("resend_in", { s: wait }) : at("resend")}</button>
      </div>
    </form>
  );
}

/** 演示站:验证码不发邮件,直接显示在这里(只有服务器开了演示模式才会出现) */
function DemoCodeNote({ code }: { code: string }) {
  return (
    <p className="rounded-lg bg-amber-500/15 p-2 text-sm text-amber-200" data-testid="demo-code">
      演示站 Demo:验证码 <span className="font-mono font-semibold">{code}</span>(已自动填入 / filled in for you)
    </p>
  );
}
