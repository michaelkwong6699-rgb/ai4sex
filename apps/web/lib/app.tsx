"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { DICTS, RTL, detectLocale, type DictKey, type Locale } from "./dict";
import { api } from "./api";

export interface Me {
  id: string; email: string | null; displayName: string; nicknameForAi: string | null; locale: Locale;
  telegramLinked: boolean; telegramUsername: string | null; needsGate: boolean;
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
  const [locale, setLocaleState] = useState<Locale>("en");
  const [me, setMe] = useState<Me | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [ready, setReady] = useState(false);
  const [blocked, setBlocked] = useState(false);

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    document.cookie = `locale=${l}; path=/; max-age=31536000; samesite=lax`;
    if (me) api("/api/me", { method: "PATCH", body: { locale: l } }).catch(() => {});
  }, [me]);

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
      setLocaleState(m.user?.locale ?? (saved && DICTS[saved] ? saved : detectLocale(navigator.language)));
    } catch (e: any) {
      if (e?.status === 451) { setBlocked(true); setLocaleState(detectLocale(navigator.language)); }
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const t = useCallback((k: DictKey, v: Record<string, string | number> = {}) =>
    (DICTS[locale][k] ?? DICTS.en[k] ?? k).replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? "")), [locale]);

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
