/**
 * 注册登录用到的外部服务:发邮件(验证码)、人类验证(Cloudflare Turnstile)。
 * 没配置时用模拟实现:邮件存在内存「发件箱」里(开发 / 测试读取验证码),人类验证接受 dev-pass。
 */

export interface MailMessage { to: string; subject: string; text: string; html: string; at: number }
export interface Mailer { name: string; send(m: Omit<MailMessage, "at">): Promise<void>; outbox?: MailMessage[] }

export function mockMailer(log = true): Mailer {
  const outbox: MailMessage[] = [];
  return {
    name: "mock", outbox,
    async send(m) {
      outbox.push({ ...m, at: Date.now() });
      if (outbox.length > 500) outbox.splice(0, outbox.length - 500);
      if (log) console.log(`[mail:mock] → ${m.to} · ${m.subject}`);
    },
  };
}

/** Resend(https://resend.com):一个 HTTP 接口发邮件 */
export function resendMailer(apiKey: string, from: string): Mailer {
  return {
    name: "resend",
    async send(m) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text, html: m.html }), signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`resend HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    },
  };
}

export function mailerFromEnv(env = process.env): Mailer {
  if (env.EMAIL_PROVIDER === "resend" && env.RESEND_API_KEY) return resendMailer(env.RESEND_API_KEY, env.MAIL_FROM ?? "Ai4Sex <no-reply@example.com>");
  return mockMailer();
}

export interface Captcha { name: string; siteKey: string | null; verify(token: string | undefined | null, ip?: string): Promise<boolean> }

/** 模拟:网页上勾「我是真人(开发模式)」会得到 dev-pass */
export const mockCaptcha: Captcha = { name: "mock", siteKey: null, async verify(token) { return token === "dev-pass"; } };

/** Cloudflare Turnstile:免费、无需用户点图,对成人站友好 */
export function turnstileCaptcha(siteKey: string, secret: string): Captcha {
  return {
    name: "turnstile", siteKey,
    async verify(token, ip) {
      if (!token) return false;
      try {
        const body = new URLSearchParams({ secret, response: token, ...(ip ? { remoteip: ip } : {}) });
        const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body, signal: AbortSignal.timeout(10_000) });
        const json = (await res.json()) as { success?: boolean };
        return !!json.success;
      } catch { return false; }
    },
  };
}

/** 生产环境没配置 Turnstile 时:一律不通过(防止模拟口令 dev-pass 被人利用);后台可以临时关掉人机验证 */
export const missingCaptcha: Captcha = { name: "missing", siteKey: null, async verify() { return false; } };

export function captchaFromEnv(env = process.env): Captcha {
  if (env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY) return turnstileCaptcha(env.TURNSTILE_SITE_KEY, env.TURNSTILE_SECRET_KEY);
  return env.NODE_ENV === "production" ? missingCaptcha : mockCaptcha;
}

/** 验证码邮件(8 种语言) */
const MAIL: Record<string, { subject: string; line: string; expire: string; ignore: string }> = {
  en: { subject: "Your Ai4Sex verification code: {code}", line: "Your verification code is", expire: "It expires in {m} minutes.", ignore: "If you didn't sign up for Ai4Sex, you can ignore this email." },
  "zh-CN": { subject: "Ai4Sex 验证码:{code}", line: "你的验证码是", expire: "{m} 分钟内有效。", ignore: "如果你没有注册 Ai4Sex,请忽略这封邮件。" },
  "zh-TW": { subject: "Ai4Sex 驗證碼:{code}", line: "你的驗證碼是", expire: "{m} 分鐘內有效。", ignore: "如果你沒有註冊 Ai4Sex,請忽略這封郵件。" },
  es: { subject: "Tu código de verificación de Ai4Sex: {code}", line: "Tu código de verificación es", expire: "Caduca en {m} minutos.", ignore: "Si no te registraste en Ai4Sex, ignora este correo." },
  ja: { subject: "Ai4Sex 認証コード:{code}", line: "認証コードは", expire: "{m} 分間有効です。", ignore: "Ai4Sex に登録していない場合は、このメールを無視してください。" },
  ko: { subject: "Ai4Sex 인증 코드: {code}", line: "인증 코드는", expire: "{m}분 동안 유효합니다.", ignore: "Ai4Sex에 가입하지 않으셨다면 이 메일을 무시하세요." },
  ar: { subject: "رمز التحقق من Ai4Sex: {code}", line: "رمز التحقق الخاص بك هو", expire: "ينتهي خلال {m} دقيقة.", ignore: "إذا لم تسجّل في Ai4Sex فتجاهل هذه الرسالة." },
  hi: { subject: "Ai4Sex सत्यापन कोड: {code}", line: "आपका सत्यापन कोड है", expire: "यह {m} मिनट में समाप्त हो जाएगा।", ignore: "अगर आपने Ai4Sex पर साइन अप नहीं किया, तो इस ईमेल को अनदेखा करें।" },
};
/** 重设密码邮件(8 种语言) */
const RESET_MAIL: Record<string, { subject: string; line: string; expire: string; ignore: string }> = {
  en: { subject: "Reset your Ai4Sex password: {code}", line: "Your password reset code is", expire: "It expires in {m} minutes.", ignore: "If you didn't ask to reset your password, ignore this email — your password won't change." },
  "zh-CN": { subject: "Ai4Sex 重设密码验证码:{code}", line: "你的重设密码验证码是", expire: "{m} 分钟内有效。", ignore: "如果不是你本人操作,请忽略这封邮件,你的密码不会改变。" },
  "zh-TW": { subject: "Ai4Sex 重設密碼驗證碼:{code}", line: "你的重設密碼驗證碼是", expire: "{m} 分鐘內有效。", ignore: "如果不是你本人操作,請忽略這封郵件,你的密碼不會改變。" },
  es: { subject: "Restablece tu contraseña de Ai4Sex: {code}", line: "Tu código para restablecer la contraseña es", expire: "Caduca en {m} minutos.", ignore: "Si no pediste restablecer tu contraseña, ignora este correo: tu contraseña no cambiará." },
  ja: { subject: "Ai4Sex パスワード再設定コード:{code}", line: "パスワード再設定コードは", expire: "{m} 分間有効です。", ignore: "心当たりがない場合はこのメールを無視してください。パスワードは変更されません。" },
  ko: { subject: "Ai4Sex 비밀번호 재설정 코드: {code}", line: "비밀번호 재설정 코드는", expire: "{m}분 동안 유효합니다.", ignore: "본인이 요청하지 않았다면 이 메일을 무시하세요. 비밀번호는 바뀌지 않습니다." },
  ar: { subject: "إعادة تعيين كلمة مرور Ai4Sex: {code}", line: "رمز إعادة تعيين كلمة المرور هو", expire: "ينتهي خلال {m} دقيقة.", ignore: "إذا لم تطلب إعادة التعيين فتجاهل هذه الرسالة، ولن تتغير كلمة المرور." },
  hi: { subject: "Ai4Sex पासवर्ड रीसेट कोड: {code}", line: "आपका पासवर्ड रीसेट कोड है", expire: "यह {m} मिनट में समाप्त हो जाएगा।", ignore: "अगर आपने पासवर्ड रीसेट नहीं माँगा, तो इस ईमेल को अनदेखा करें — आपका पासवर्ड नहीं बदलेगा।" },
};
export function resetMail(locale: string, code: string, minutes: number) {
  return codeMail(RESET_MAIL[locale] ?? RESET_MAIL.en!, locale, code, minutes);
}
export function verificationMail(locale: string, code: string, minutes: number) {
  return codeMail(MAIL[locale] ?? MAIL.en!, locale, code, minutes);
}
function codeMail(m: { subject: string; line: string; expire: string; ignore: string }, locale: string, code: string, minutes: number) {
  const f = (s: string) => s.replace("{code}", code).replace("{m}", String(minutes));
  const dir = locale === "ar" ? "rtl" : "ltr";
  return {
    subject: f(m.subject),
    text: `${m.line}: ${code}\n${f(m.expire)}\n\n${m.ignore}`,
    html: `<div dir="${dir}" style="font-family:Arial,sans-serif;max-width:420px;margin:auto;padding:24px;background:#140818;color:#fff;border-radius:16px">
<div style="font-size:22px;font-weight:bold;margin-bottom:12px"><span style="color:#fff">Ai</span><span style="color:#d12bd8">4</span><i style="color:#ff4f9a">Sex</i></div>
<p style="margin:0 0 8px">${m.line}</p><div style="font-size:34px;letter-spacing:8px;font-weight:bold;color:#ff7ab8;margin:8px 0 16px">${code}</div>
<p style="color:#c9b6c4;font-size:13px;margin:0 0 4px">${f(m.expire)}</p><p style="color:#8d7a89;font-size:12px;margin:0">${m.ignore}</p></div>`,
  };
}
