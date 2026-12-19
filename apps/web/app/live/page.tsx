"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useApp } from "@/lib/app";
import { api } from "@/lib/api";
import { AttuneLiveList, useEmbed } from "@/components/AttuneEmbed";

interface H { id: string; slug: string; name: string; avatarUrl: string; official: boolean; sceneUrl: string; viewers: number; topic: string }
export default function LivePage() {
  // 后台选择"完整知音"时显示知音直播间;选择"内置简化版"时用原来的列表
  const e = useEmbed(15000);
  if (!e) return null;
  return e.engine === "embedded" ? <AttuneLiveList e={e} /> : <LiveList />;
}

function LiveList() {
  const { t, locale, me } = useApp();
  const [d, setD] = useState<{ hosts: H[]; eligibility: any; enabled: boolean } | null>(null);
  useEffect(() => { api(`/api/live?locale=${locale}`).then(setD).catch(() => {}); const id = setInterval(() => api(`/api/live?locale=${locale}`).then(setD).catch(() => {}), 15000); return () => clearInterval(id); }, [locale]);
  if (!d) return null;
  if (!d.enabled) return <p className="text-center text-white/60">{t("lv_none")}</p>;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h1 className="text-2xl font-bold"><img src="/brand/ai4live-logo.svg" alt="Ai4Live" className="mb-1 h-12 w-auto" data-testid="ai4live-logo" /><span className="sr-only">{t("lv_title")}</span></h1><p className="text-sm text-white/60">{t("lv_sub")}</p></div>
        {me && <Link href="/studio" className="btn-ghost text-sm">🎙 {t("nav_studio")}</Link>}
      </div>
      {d.hosts.length === 0 && <p className="text-white/60">{t("lv_none")}</p>}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {d.hosts.map((h) => (
          <Link key={h.id} href={`/live/${h.slug}`} className="card group relative overflow-hidden" data-testid={`live-${h.slug}`}>
            <div className="relative aspect-[9/14] overflow-hidden bg-cover bg-center" style={{ backgroundImage: h.sceneUrl ? `url(${h.sceneUrl})` : undefined }}>
              {h.avatarUrl && <img src={h.avatarUrl} alt="" className="anim-idle absolute bottom-0 left-1/2 h-[80%] -translate-x-1/2 rounded-t-3xl object-cover" />}
              <span className="absolute left-2 top-2 rounded bg-rose-600 px-1.5 text-xs font-bold">LIVE</span>
              {h.official && <span className="absolute right-2 top-2 rounded bg-black/50 px-1.5 text-xs">{t("lv_official")}</span>}
              <span className="absolute bottom-2 left-2 rounded bg-black/50 px-1.5 text-xs">👀 {t("lv_viewers", { n: h.viewers })}</span>
            </div>
            <div className="p-3"><div className="font-semibold">{h.name}</div><div className="line-clamp-1 text-xs text-white/50">{h.topic}</div></div>
          </Link>
        ))}
      </div>
    </div>
  );
}
