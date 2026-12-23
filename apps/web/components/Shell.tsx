"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useApp, gateOk } from "@/lib/app";
import { api } from "@/lib/api";
import { LANG_LABELS, LOCALES, type Locale } from "@/lib/dict";
import { Gate } from "./Gate";
import { authT } from "./authText";

/** 这些页面里已经有验证邮箱卡片,顶部不再重复提醒 */
const HAS_VERIFY_CARD = ["/me", "/wallet", "/affiliate", "/studio"];

interface Notice { id: string; type: string; title: string; body: string; requireAck: boolean; acked: boolean }

export function Shell({ children }: { children: React.ReactNode }) {
  const { t, me, config, ready, locale, setLocale, blocked, refresh } = useApp();
  const path = usePathname();
  const router = useRouter();
  const [passed, setPassed] = useState(false);
  const [banner, setBanner] = useState<Notice[]>([]);
  const [popup, setPopup] = useState<Notice | null>(null);
  const isLegal = path.startsWith("/legal");

  useEffect(() => { if (ready) setPassed(gateOk(config, me)); }, [ready, config, me]);

  // 推荐链接 ?ref=CODE:记住推荐码(注册时锁定推荐人)
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get("ref");
    if (ref && /^[A-Za-z0-9]{4,12}$/.test(ref)) {
      api<{ ok: boolean; inviteeBonusPct: number; code?: string }>("/api/ref", { body: { code: ref } })
        .then((r) => { if (r.ok) { sessionStorage.setItem("invitee_bonus", String(r.inviteeBonusPct)); if (r.code) sessionStorage.setItem("ref_code", r.code); } }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!passed) return;
    api<{ announcements: Notice[] }>(`/api/announcements?placement=web_banner&locale=${locale}`).then((r) => setBanner(r.announcements)).catch(() => {});
    api<{ announcements: Notice[] }>(`/api/announcements?placement=web_popup&locale=${locale}`).then((r) => {
      const seen = JSON.parse(sessionStorage.getItem("seen_popups") ?? "[]") as string[];
      setPopup(r.announcements.find((a) => (a.requireAck ? !a.acked : !seen.includes(a.id))) ?? null);
    }).catch(() => {});
  }, [passed, locale, me?.id]);

  if (!ready) return <div className="flex min-h-screen items-center justify-center text-white/40">…</div>;
  if (blocked) return <div className="flex min-h-screen items-center justify-center p-6 text-center">{t("region_blocked")}</div>;
  if (!passed && !isLegal) return <Gate onDone={() => setPassed(true)} />;

  async function closePopup(ack: boolean) {
    if (!popup) return;
    if (ack && me) await api(`/api/announcements/${popup.id}/ack`, { body: {} }).catch(() => {});
    const seen = JSON.parse(sessionStorage.getItem("seen_popups") ?? "[]");
    sessionStorage.setItem("seen_popups", JSON.stringify([...seen, popup.id]));
    setPopup(null);
  }

  async function logout() {
    await api("/api/auth/logout", { body: {} });
    await refresh();
    router.push("/");
  }

  return (
    <div className="flex min-h-screen flex-col">
      {banner.map((b) => (
        <div key={b.id} className="bg-gradient-to-r from-rose-600/80 to-fuchsia-700/80 px-4 py-2 text-center text-sm">
          <b>{b.title}</b>{b.body ? ` — ${b.body}` : ""}
        </div>
      ))}
      {me?.needsEmailVerify && !HAS_VERIFY_CARD.includes(path) && (
        <Link href="/me" className="block bg-amber-500/20 px-4 py-2 text-center text-sm text-amber-100 hover:bg-amber-500/30" data-testid="verify-banner">
          📩 <span className="underline">{config && config.signupBonus.credits > 0 ? authT(locale, "verify_bonus", { n: config.signupBonus.credits }) : authT(locale, "verify_title")}</span>
        </Link>
      )}
      <header className="sticky top-0 z-20 border-b border-white/10 bg-[#0d0a12]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-3 py-3 sm:gap-3 sm:px-4">
          <Link href="/" className="flex shrink-0 items-center gap-1.5" aria-label="Ai4Sex" data-testid="brand-logo">
            <img src="/brand/ai4sex-logo.svg" alt="Ai4Sex" className="h-8 w-auto sm:h-11" />
            <span className="hidden rounded bg-rose-600 px-1.5 text-xs font-bold sm:inline">18+</span>
          </Link>
          <nav className="ms-4 hidden gap-4 text-sm text-white/70 sm:flex">
            <Link href="/">{t("nav_companions")}</Link>
            <Link href="/canvas">{t("nav_canvas")}</Link>
            <Link href="/live" className="flex items-center gap-1"><img src="/brand/ai4live-mark.svg" alt="" className="h-5 w-5" />{t("nav_live")}</Link>
            {me && <Link href="/wallet">{t("nav_wallet")}</Link>}
            {me && <Link href="/affiliate">{t("nav_affiliate")}</Link>}
            {me && <Link href="/me">{t("nav_me")}</Link>}
          </nav>
          <div className="ms-auto flex items-center gap-2">
            <select aria-label="language" className="rounded-lg bg-white/5 px-2 py-1.5 text-sm" value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
              {LOCALES.map((l) => <option key={l} value={l}>{LANG_LABELS[l]}</option>)}
            </select>
            {me ? (
              <>
                <Link href="/wallet" className="rounded-lg bg-white/5 px-3 py-1.5 text-sm" data-testid="balance">💎 {me.balance.total}</Link>
                <button onClick={logout} className="hidden text-sm text-white/60 sm:block">{t("nav_logout")}</button>
              </>
            ) : (
              <>
                <Link href="/login" className="text-sm text-white/80">{t("nav_login")}</Link>
                <Link href="/register" className="btn-primary !py-1.5 text-sm">{t("nav_register")}</Link>
              </>
            )}
          </div>
        </div>
        {me && (
          <nav className="flex justify-around border-t border-white/5 py-2 text-sm text-white/70 sm:hidden">
            <Link href="/">{t("nav_companions")}</Link><Link href="/canvas">{t("nav_canvas")}</Link><Link href="/live">{t("nav_live")}</Link><Link href="/wallet">{t("nav_wallet")}</Link><Link href="/affiliate">{t("nav_affiliate")}</Link><Link href="/me">{t("nav_me")}</Link>
          </nav>
        )}
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
      <footer className="border-t border-white/10 px-4 py-6 text-center text-xs text-white/40">
        {t("footer")} · <Link href="/legal" className="underline">{t("legal_title")}</Link>
      </footer>
      {popup && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4">
          <div className="card max-w-md p-6">
            <h2 className="mb-2 text-lg font-semibold">{popup.title}</h2>
            <p className="mb-5 whitespace-pre-line text-sm text-white/75">{popup.body}</p>
            <div className="flex justify-end gap-2">
              {popup.requireAck
                ? <button className="btn-primary" onClick={() => closePopup(true)}>{t("ack")}</button>
                : <button className="btn-ghost" onClick={() => closePopup(false)}>{t("close")}</button>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
