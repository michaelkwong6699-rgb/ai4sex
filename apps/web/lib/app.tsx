"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { EN, LOAD, LOCALES, RTL, detectLocale, type DictKey, type Locale } from "./dict";
import { api } from "./api";

export interface Me {
  id: string; email: string | null; displayName: string; nickname: string | null; nicknameForAi: string | null; locale: Locale;
  telegramLinked: boolean; telegramUsername: string | null; needsGate: boolean; needsEmailVerify: boolean;
  balance: { purchased: number; reward: number; total: number };
}
export interface Config {
  disclaimerVersion: string; country: string | null; prices: { chat_message: number; photo: number };
  signupBonus: { credits: number; validDays: number }; paymentMode: string; telegramBot: string | null;
  auth?: {
    google: boolean; email: boolean; codeTtlMinutes: number; resendSeconds: number;
    captcha: { provider: "mock" | "turnstile" | "missing" | string; siteKey: string | null; onRegister: boolean; onLogin: boolean; onReset?: boolean };
  };
}

interface Ctx {
  locale: Locale; setLocale: (l: Locale) => void; t: (k: DictKey, v?: Record<string, string | number>) => string;
  me: Me | null; config: Config | null; ready: boolean; refresh: () => Promise<void>; blocked: boolean;
  setBalance: (b: Me["balance"]) => void;
}
const AppCtx = createContext<Ctx>(null as any);
export const useApp = () => useContext(AppCtx);

function readCookie(name: string) {
  return typeof document === "undefined" ? undefined : document.cookie.split("; ").find((c) => c.startsWith(name + "="))?.split("=")[1];
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [{ locale, dict }, setLang] = useState<{ locale: Locale; dict: Partial<typeof EN> }>({ locale: "en", dict: EN });
  const [me, setMe] = useState<Me | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [ready, setReady] = useState(false);
  const [blocked, setBlocked] = useState(false);

  // 先加载文字再切换,不会闪一下别的语言;连点几次时以最后一次为准;加载失败就留在原来的语言
  const wanted = useRef<Locale>("en");
  const applyLocale = useCallback(async (l: Locale) => {
    wanted.current = l;
    const dict = l === "en" ? EN : await LOAD[l]().then((m) => m.default, () => null);
    if (dict && wanted.current === l) setLang({ locale: l, dict });
  }, []);

  const setLocale = useCallback((l: Locale) => {
    applyLocale(l);
    document.cookie = `locale=${l}; path=/; max-age=31536000; samesite=lax`;
    if (me) api("/api/me", { method: "PATCH", body: { locale: l } }).catch(() => {});
  }, [me, applyLocale]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = RTL.includes(locale) ? "rtl" : "ltr";
  }, [locale]);

  const refresh = useCallback(async () => {
    try {
      const [c, m] = await Promise.all([api<Config>("/api/config"), api<{ user: Me | null }>("/api/me")]);
      setConfig(c);
      setMe(m.user);
      const saved = readCookie("locale") as Locale | undefined;
      await applyLocale(m.user?.locale ?? (saved && LOCALES.includes(saved) ? saved : detectLocale(navigator.language)));
    } catch (e: any) {
      if (e?.status === 451) { setBlocked(true); await applyLocale(detectLocale(navigator.language)); }
    } finally {
      setReady(true);
    }
  }, [applyLocale]);

  useEffect(() => { refresh(); }, [refresh]);

  const t = useCallback((k: DictKey, v: Record<string, string | number> = {}) =>
    (dict[k] ?? EN[k] ?? k).replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? "")), [dict]);

  const value = useMemo<Ctx>(() => ({
    locale, setLocale, t, me, config, ready, refresh, blocked,
    setBalance: (b) => setMe((m) => (m ? { ...m, balance: b } : m)),
  }), [locale, setLocale, t, me, config, ready, refresh, blocked]);

  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}

export function gateOk(config: Config | null, me: Me | null) {
  if (!config) return false;
  if (me) return !me.needsGate;
  return readCookie("age_ok") === config.disclaimerVersion;
}
