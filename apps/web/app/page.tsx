"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/lib/app";
import { api } from "@/lib/api";
import { memLeft, memT, type Memory } from "@/components/memoryText";

interface Char { id: string; slug: string; name: string; tagline: string; avatarUrl: string; tags: string[]; age: number | null; featured: boolean; categories: string[] }
interface Cat { slug: string; name: string; icon: string; kind: string; count: number }

export default function Home() {
  const { t, locale, me, config } = useApp();
  const [chars, setChars] = useState<Char[]>([]);
  const [cats, setCats] = useState<Cat[]>([]);
  const [cat, setCat] = useState<string>("all");
  const [mine, setMine] = useState<{ id: string; slug: string; name: string; avatarUrl: string }[]>([]);
  useEffect(() => {
    api<{ characters: Char[]; categories: Cat[] }>(`/api/characters?locale=${locale}`).then((r) => { setChars(r.characters); setCats(r.categories ?? []); }).catch(() => {});
  }, [locale]);
  useEffect(() => { if (me) api<{ companions: typeof mine }>("/api/companions").then((r) => setMine(r.companions)).catch(() => {}); }, [me?.id]);
  // 和每个角色的记忆还剩多久(角色卡右上角)
  const [mem, setMem] = useState<Record<string, Memory>>({});
  useEffect(() => { if (me) api<{ memories: (Memory & { slug: string })[] }>("/api/me/memories").then((r) => setMem(Object.fromEntries(r.memories.map((m) => [m.slug, m])))).catch(() => {}); }, [me?.id]);
  const memBadge = (slug: string) => {
    const m = mem[slug];
    if (!m?.expiresAt) return null;
    const ms = new Date(m.expiresAt).getTime() - Date.now();
    const soon = ms < Math.max(m.remindHoursBefore, 24) * 3600_000;
    return <>
      <span className={`absolute end-2 top-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${soon ? "bg-rose-600 text-white" : "bg-black/60 text-white/90"}`} data-testid={`mem-${slug}`}>{memT(locale, soon ? "card_soon" : "card", { t: memLeft(locale, ms) })}</span>
      {m.intimacy?.enabled && <span className="absolute bottom-2 start-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white" data-testid={`int-${slug}`}>{m.intimacy.emoji} {m.intimacy.name} · {m.intimacy.value}</span>}
    </>;
  };
  // 记住地址栏里的分类(?cat=male),方便分享
  useEffect(() => { const c = new URLSearchParams(window.location.search).get("cat"); if (c) setCat(c); }, []);
  const choose = (c: string) => { setCat(c); const u = new URL(window.location.href); if (c === "all") u.searchParams.delete("cat"); else u.searchParams.set("cat", c); window.history.replaceState(null, "", u); };
  const shown = useMemo(() => (cat === "all" ? chars : chars.filter((c) => c.categories.includes(cat))), [chars, cat]);
  const price = config?.prices?.chat_message;
  const reward = me?.balance.reward ?? 0;

  return (
    <div>
      <section className="mb-8 rounded-3xl bg-gradient-to-br from-rose-600/30 via-fuchsia-700/20 to-transparent p-6 sm:p-10">
        <h1 className="mb-2 text-3xl font-bold sm:text-4xl">{t("hero_title")}</h1>
        <p className="mb-4 text-white/75">{t("hero_sub")}</p>
        <div className="flex flex-wrap gap-2">
          {!me && config && <Link href="/register" className="btn-primary">🎁 {t("bonus_hint", { n: config.signupBonus.credits })}</Link>}
          <Link href="/canvas" className="btn-ghost">🎨 {t("cv_cta")}</Link>
        </div>
        {me && reward > 0 && <p className="mt-3 text-sm text-amber-200" data-testid="free-hint">🎁 {t("free_chat_hint", { n: reward })}</p>}
      </section>
      {mine.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 font-semibold">{t("cv_my_companions")}</h2>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {mine.map((c) => (
              <Link key={c.id} href={`/chat/${c.slug}`} className="w-28 shrink-0 text-center" data-testid={`mine-${c.slug}`}>
                <div className="relative"><img src={c.avatarUrl} alt="" className="mb-1 aspect-[3/4] w-28 rounded-xl object-cover" />{memBadge(c.slug)}</div>
                <div className="truncate text-sm">{c.name}</div>
              </Link>
            ))}
          </div>
        </section>
      )}
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl font-semibold">{t("pc_title")}</h2>
            <p className="text-sm text-white/60">{t("pc_sub")}</p>
          </div>
          {price != null && <span className="text-xs text-white/50">💬 {t("msg_price", { n: price })}</span>}
        </div>
        {cats.length > 0 && (
          <div className="mb-4 flex gap-2 overflow-x-auto pb-1" role="tablist" data-testid="cat-tabs">
            {[{ slug: "all", name: t("cat_all"), icon: "✨", count: chars.length }, ...cats].map((c) => (
              <button key={c.slug} role="tab" aria-selected={cat === c.slug} data-testid={`cat-${c.slug}`} onClick={() => choose(c.slug)}
                className={`shrink-0 rounded-full border px-4 py-1.5 text-sm transition ${cat === c.slug ? "border-rose-400 bg-rose-500/20 text-white" : "border-white/15 text-white/70 hover:bg-white/5"}`}>
                {c.icon} {c.name} <span className="text-white/40">{c.count}</span>
              </button>
            ))}
          </div>
        )}
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {shown.map((c) => (
            <Link key={c.id} href={`/chat/${c.slug}`} className="card group relative overflow-hidden" data-testid={`char-${c.slug}`}>
              <div className="relative aspect-[3/4] overflow-hidden bg-white/5">
                {c.avatarUrl && <img src={c.avatarUrl} alt={c.name} className="h-full w-full object-cover transition group-hover:scale-105" />}
                {memBadge(c.slug)}
              </div>
              {c.featured && <span className="absolute start-2 top-2 rounded-full bg-rose-500 px-2 py-0.5 text-xs font-semibold">🔥 {t("badge_hot")}</span>}
              <div className="p-3">
                <div className="font-semibold">{c.name}{c.age ? <span className="ms-2 inline-block text-sm font-normal text-white/50">{t("age_n", { n: c.age })}</span> : null}</div>
                <div className="line-clamp-2 text-xs text-white/60">{c.tagline}</div>
                <div className="mt-2 text-xs text-rose-300">{t("start_chat")} →</div>
              </div>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
