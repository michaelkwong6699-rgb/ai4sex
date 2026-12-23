"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useApp } from "@/lib/app";
import { api } from "@/lib/api";
import type { DictKey } from "@/lib/dict";

/** 知音嵌入版:完整知音作为独立服务运行,这里是本站里的入口(正在直播列表 + 知音工作台) */

export interface EmbedInfo {
  engine: "embedded" | "builtin"; publicUrl: string; online: boolean;
  access: { tier: string; features: Record<string, boolean>; required: Record<string, string>; limits: { hosts: number }; enabled: boolean } | null;
  required: Record<string, string>;
  rooms: { id: string; name: string; character: string; image: string; lang: string; viewers: number; official: boolean; watchPath: string }[];
}

const WAKE_RETRY_MS = 10_000;

export function useEmbed(poll = 0) {
  const [e, setE] = useState<EmbedInfo | null>(null);
  useEffect(() => {
    let id: ReturnType<typeof setTimeout> | undefined, gone = false;
    const load = async () => {
      const next = await api<EmbedInfo>("/api/attune/embed").catch(() => ({ engine: "builtin" }) as EmbedInfo);
      if (gone) return;
      setE(next);
      // 知音没人用时会休眠,第一次请求可能来不及回应:连不上就每 10 秒再试,醒来后按钮自动恢复
      const wait = next.engine === "embedded" && !next.online ? Math.min(poll || WAKE_RETRY_MS, WAKE_RETRY_MS) : poll;
      if (wait) id = setTimeout(load, wait);
    };
    void load();
    return () => { gone = true; clearTimeout(id); };
  }, [poll]);
  return e;
}

export const ssoHref = (to: string) => `/api/attune/sso?to=${encodeURIComponent(to)}`;

const FEATURES = [
  { key: "live", icon: "🎙", to: "/app/rooms" },
  { key: "create", icon: "🎬", to: "/app/create" },
  { key: "director", icon: "🎞", to: "/app/director" },
  { key: "output", icon: "📡", to: "/app/rooms" },
  { key: "widget", icon: "💬", to: "/app/widgets" },
] as const;

export function TierName({ k }: { k: string }) {
  const { t } = useApp();
  return <>{k === "off" ? t("ae_off") : t(`tier_${k}` as DictKey) !== `tier_${k}` ? t(`tier_${k}` as DictKey) : k}</>;
}

/** 知音工作台:各功能是否解锁 + 进入按钮 */
export function AttuneWorkspace({ e }: { e: EmbedInfo }) {
  const { t, me } = useApp();
  const a = e.access;
  return (
    <div className="card space-y-4 p-5" data-testid="ae-workspace">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold"><img src="/brand/ai4live-mark.svg" alt="" className="h-7 w-7" />{t("ae_ws_title")}</h2>
          <p className="text-sm text-white/60">{t("ae_ws_sub")}</p>
        </div>
        {me
          ? e.online
            ? <a className="btn-primary" href={ssoHref("/app")} data-testid="ae-open">{t("ae_open")} →</a>
            : <button type="button" className="btn-primary" disabled aria-describedby="ae-offline" data-testid="ae-open">{t("ae_open")}</button>
          : <Link className="btn-primary" href={`/login?next=${encodeURIComponent("/live")}`}>{t("nav_login")}</Link>}
      </div>
      {!e.online && <p id="ae-offline" className="rounded-lg bg-amber-500/15 p-2 text-xs text-amber-200">{t("ae_offline")}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        {FEATURES.map((f) => {
          const on = !!a?.features?.[f.key];
          const need = (a?.required ?? e.required)?.[f.key] ?? "off";
          return (
            <div key={f.key} className={`flex items-start gap-3 rounded-xl border p-3 text-sm ${on ? "border-emerald-400/30 bg-emerald-500/5" : "border-white/10 bg-white/5"}`} data-testid={`ae-f-${f.key}`} data-on={on ? "1" : "0"}>
              <span className="text-xl">{f.icon}</span>
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{t(`ae_f_${f.key}` as DictKey)} {on ? "✅" : "🔒"}</div>
                <div className="text-xs text-white/60">{t(`ae_f_${f.key}_d` as DictKey)}</div>
                {!on && need !== "off" && <div className="mt-1 text-xs text-amber-200/90">{t("ae_need", { tier: "" })}<TierName k={need} /></div>}
              </div>
              {on && me && e.online && <a className="text-xs underline" href={ssoHref(f.to)}>{t("ae_go")}</a>}
            </div>
          );
        })}
      </div>
      {a && Object.values(a.features).some((v) => !v) && <Link href="/wallet" className="btn-ghost inline-block text-sm">💎 {t("ae_upgrade")}</Link>}
      {a?.features?.live && <p className="text-xs text-white/50">{t("ae_hosts_limit", { n: a.limits.hosts })}</p>}
    </div>
  );
}

/** 正在直播(知音直播间) */
export function AttuneLiveList({ e }: { e: EmbedInfo }) {
  const { t, me } = useApp();
  const watch = (r: EmbedInfo["rooms"][number]) => (me ? ssoHref(r.watchPath) : `${e.publicUrl}${r.watchPath}`);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h1 className="text-2xl font-bold"><img src="/brand/ai4live-logo.svg" alt="Ai4Live" className="mb-1 h-12 w-auto" data-testid="ai4live-logo" /><span className="sr-only">{t("lv_title")}</span></h1><p className="text-sm text-white/60">{t("lv_sub")}</p></div>
        {me && <Link href="/studio" className="btn-ghost text-sm">🎙 {t("nav_studio")}</Link>}
      </div>
      {e.rooms.length === 0 && <p className="text-white/60" data-testid="ae-no-rooms">{t("lv_none")}</p>}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {e.rooms.map((r) => (
          <a key={r.id} href={watch(r)} className="card group relative overflow-hidden" data-testid={`ae-room-${r.id}`}>
            <div className="relative aspect-[9/14] overflow-hidden bg-gradient-to-b from-fuchsia-900/40 to-black">
              {r.image && <img src={r.image} alt="" className="absolute inset-0 h-full w-full object-cover transition group-hover:scale-105" />}
              <span className="absolute left-2 top-2 rounded bg-rose-600 px-1.5 text-xs font-bold">LIVE</span>
              {r.official && <span className="absolute right-2 top-2 rounded bg-black/50 px-1.5 text-xs">{t("lv_official")}</span>}
              <span className="absolute bottom-2 left-2 rounded bg-black/50 px-1.5 text-xs">👀 {t("lv_viewers", { n: r.viewers })}</span>
            </div>
            <div className="p-3"><div className="font-semibold">{r.name}</div><div className="line-clamp-1 text-xs text-white/50">{r.character}</div></div>
          </a>
        ))}
      </div>
      <AttuneWorkspace e={e} />
    </div>
  );
}
