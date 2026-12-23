"use client";
import { useEffect, useState } from "react";
import { api, errText } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

interface Status {
  settings: { googleEnabled: boolean; emailEnabled: boolean; captchaOnRegister: boolean; captchaOnLogin: boolean; captchaOnReset: boolean; codeTtlMinutes: number; resendSeconds: number; maxCodesPerHour: number; maxAttempts: number };
  google: { configured: boolean; mock: boolean; redirectUri: string };
  captcha: { provider: string; live: boolean };
  mailer: { provider: string; live: boolean };
  production: boolean;
}

/** 登录与注册:Google 登录、邮箱验证码注册、人机验证的开关和参数 */
export default function AuthSettings() {
  const [st, setSt] = useState<Status | null>(null);
  const [v, setV] = useState<Status["settings"] | null>(null);
  const [msg, setMsg] = useState("");
  const load = () => api<Status>("/auth/status").then((r) => { setSt(r); setV(r.settings); });
  useEffect(() => { load(); }, []);
  if (!st || !v) return null;
  const dirty = JSON.stringify(v) !== JSON.stringify(st.settings);
  const set = (patch: Partial<Status["settings"]>) => setV({ ...v, ...patch });
  async function save() {
    setMsg("");
    try { await api("/settings/auth", { method: "PUT", body: { value: v } }); setMsg("✅ 已保存,立即生效"); load(); }
    catch (e) { setMsg(errText(e)); }
  }
  const ok = (good: boolean, yes: string, no: string) => <span className={good ? "text-emerald-700" : "text-amber-700"}>{good ? "✅ " + yes : "⚠️ " + no}</span>;
  const num = (val: number, on: (n: number) => void, min: number, max: number, testid: string) =>
    <input className="field w-20" type="number" min={min} max={max} value={val} onChange={(e) => on(Number(e.target.value))} data-testid={testid} />;

  return (
    <div className="max-w-4xl space-y-4 text-sm">
      <PageTitle title="登录与注册" sub="网站用户可以用 Google 一键注册登录(推荐),或用邮箱 + 安全密码 + 邮箱验证码注册;注册和登录都可以加人机验证。推广链接打开后注册自动成为下级,手动注册也可以填 8 位邀请码。"
        right={<span className={dirty ? "text-amber-700" : "text-gray-400"}>{dirty ? "有未保存修改" : "无修改"}</span>} />

      <div className="panel space-y-1 p-4" data-testid="auth-status">
        <h2 className="mb-1 font-semibold">接入状态</h2>
        <div><b>Google 登录:</b>{st.google.configured ? ok(true, "已配置 GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET", "") : st.google.mock ? ok(false, "", "还没配置,目前是开发用的「模拟 Google」页面(随便填一个邮箱就能登录,仅测试环境有)") : ok(false, "", "还没配置,网站上不会显示 Google 按钮")}</div>
        <div className="text-xs text-gray-500">在 Google Cloud 控制台创建 OAuth 客户端(类型:Web 应用),「已获授权的重定向 URI」填:<code className="rounded bg-gray-100 px-1" data-testid="redirect-uri">{st.google.redirectUri}</code></div>
        <div><b>人机验证:</b>{st.captcha.live ? ok(true, "Cloudflare Turnstile 已配置", "") : st.captcha.provider === "missing" ? ok(false, "", "生产环境没配置 Turnstile:开着人机验证时所有人都无法通过!请在 .env 填 TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY,或先在下面关掉人机验证") : ok(false, "", "模拟(网页上显示「我是真人(开发模式)」勾选框)。上线前在 .env 填 TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY")}</div>
        <div><b>验证码邮件:</b>{st.mailer.live ? ok(true, `已接通(${st.mailer.provider})`, "") : ok(false, "", "模拟(邮件不会真的发出,开发环境可在 /api/dev/outbox 查看)。上线前设置 EMAIL_PROVIDER=resend、RESEND_API_KEY、MAIL_FROM")}</div>
      </div>

      <div className="panel space-y-3 p-4">
        <h2 className="font-semibold">注册登录方式</h2>
        <label className="flex items-center gap-2"><input type="checkbox" checked={v.googleEnabled} onChange={(e) => set({ googleEnabled: e.target.checked })} data-testid="auth-google" /> 允许 Google 注册 / 登录(推荐:不用设密码、不用收验证码,转化率最高)</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={v.emailEnabled} onChange={(e) => set({ emailEnabled: e.target.checked })} data-testid="auth-email" /> 允许邮箱注册 / 登录(填完资料直接进站;充值、提现、绑定 Telegram 前必须先验证邮箱,注册赠送也在验证后才发)</label>
        <p className="text-xs text-gray-500">两种至少保留一种。关掉邮箱后,已用邮箱注册的老用户也只能用同一邮箱的 Google 账号登录。</p>
      </div>

      <div className="panel space-y-3 p-4">
        <h2 className="font-semibold">人机验证</h2>
        <label className="flex items-center gap-2"><input type="checkbox" checked={v.captchaOnRegister} onChange={(e) => set({ captchaOnRegister: e.target.checked })} data-testid="auth-captcha-register" /> 邮箱注册时需要人机验证</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={v.captchaOnLogin} onChange={(e) => set({ captchaOnLogin: e.target.checked })} data-testid="auth-captcha-login" /> 邮箱登录时需要人机验证</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={v.captchaOnReset} onChange={(e) => set({ captchaOnReset: e.target.checked })} data-testid="auth-captcha-reset" /> 忘记密码(发重设验证码)时需要人机验证</label>
        <p className="text-xs text-gray-500">Google 登录由 Google 自己做风控,不需要再验证。</p>
      </div>

      <div className="panel space-y-3 p-4">
        <h2 className="font-semibold">邮箱验证码</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>验证码有效期 {num(v.codeTtlMinutes, (n) => set({ codeTtlMinutes: n }), 3, 60, "auth-ttl")} 分钟 <span className="text-xs text-gray-400">(3–60)</span></label>
          <label>重发间隔 {num(v.resendSeconds, (n) => set({ resendSeconds: n }), 30, 600, "auth-resend")} 秒 <span className="text-xs text-gray-400">(30–600)</span></label>
          <label>每个邮箱每小时最多发 {num(v.maxCodesPerHour, (n) => set({ maxCodesPerHour: n }), 1, 20, "auth-max-codes")} 次</label>
          <label>每个验证码最多输错 {num(v.maxAttempts, (n) => set({ maxAttempts: n }), 3, 10, "auth-max-attempts")} 次(超过要重新获取)</label>
        </div>
      </div>

      <div className="panel space-y-1 p-4 text-xs text-gray-600">
        <h2 className="mb-1 text-sm font-semibold text-gray-800">规则说明(固定)</h2>
        <p>· 安全密码:8–128 位,必须同时包含字母和数字;注册时要输入两次。</p>
        <p>· 邀请码:每个用户注册后自动生成 8 位大写字母 + 数字组合(去掉了容易看错的 0 / O / 1 / I),在「推广联盟」里可以看到和复制。</p>
        <p>· 推广链接(?ref=邀请码)打开后会记住 30 天,先到先得;注册(邮箱或 Google)时自动成为该用户的下级。</p>
        <p>· 手动注册时可以选填邀请码:填了以手动填写的为准,填错会提示「邀请码不存在」;没填就用推广链接记住的。</p>
        <p>· 已用邮箱注册的人用同一邮箱的 Google 账号登录,会自动绑定到原账号(不会重复建号)。</p>
        <p>· 忘记密码:登录页「忘记密码?」→ 填邮箱 → 收 6 位验证码 → 填验证码和两次新密码。不管邮箱有没有注册,页面提示都一样(防止有人试探邮箱);重设后其他设备上的登录全部退出。用 Google 注册的账号也可以用这个方法加一个密码。验证码有效期、重发间隔、次数上限和注册共用「邮箱验证码」里的设置。</p>
      </div>

      <div className="flex items-center gap-3">
        <button className="btn" onClick={save} disabled={!dirty} data-testid="auth-save">保存</button>
        {msg && <span data-testid="auth-msg">{msg}</span>}
      </div>
    </div>
  );
}
