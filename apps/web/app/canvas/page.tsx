"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useApp } from "@/lib/app";
import { api, ApiError, rid } from "@/lib/api";
import type { DictKey } from "@/lib/dict";

type Opt = { key: string; label: string; locked: boolean; minTier: string; ethnicities: string[] };
type Tier = { key: string; label: string; rank: number; maxSeconds: number; paidCents: number; next: { key: string; minPaidCents: number; maxSeconds: number } | null };
interface Options {
  enabled: boolean; comingSoon?: { image: boolean; video: boolean }; options: Record<string, Opt[]>; tier: Tier | null; tiers: { key: string; label: string; minPaidCents: number; maxSeconds: number }[];
  durations: number[]; resolution2kMinTier: string; maxGroupSize: number;
  imageModels?: { key: string; label: string; credits: number }[];
  prices: { image: Record<string, number>; videoPerSec: Record<string, Record<string, number>>; companion: number };
}
interface Creation { id: string; kind: "image" | "video"; size: string; persons: number; status: string; mediaUrl: string | null; creditsCost: number; seconds: number | null; resolution: string | null; parentId: string | null; createdAt: string }

const PERSON_CATS = ["gender", "age", "ethnicity", "skin", "hair_style", "hair_color", "face", "body", "outfit"] as const;
const TIER_NAMES: Record<string, Record<string, string>> = {
  en: { free: "Free", standard: "Standard", silver: "Silver", gold: "Gold", diamond: "Diamond" },
  "zh-CN": { free: "免费", standard: "标准", silver: "白银", gold: "黄金", diamond: "钻石" },
  "zh-TW": { free: "免費", standard: "標準", silver: "白銀", gold: "黃金", diamond: "鑽石" },
};
const sizeOf = (n: number) => (n <= 1 ? "single" : n === 2 ? "duo" : n === 3 ? "trio" : "group");
const randomOf = (list: Opt[] = []) => { const ok = list.filter((o) => !o.locked); return ok[Math.floor(Math.random() * ok.length)]?.key ?? ""; };

export default function CanvasPage() {
  const { t, me, locale, setBalance } = useApp();
  const router = useRouter();
  const [o, setO] = useState<Options | null>(null);
  const [step, setStep] = useState(0);
  const [count, setCount] = useState(1);
  const [persons, setPersons] = useState<Record<string, string>[]>([]);
  const [active, setActive] = useState(0);
  const [era, setEra] = useState("modern");
  const [scene, setScene] = useState("");
  const [action, setAction] = useState("");
  const [model, setModel] = useState(""); // 出图模型;空 = 默认(第一个)
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<Creation | null>(null);
  const [video, setVideo] = useState({ seconds: 5, resolution: "768p" });
  const [notice, setNotice] = useState("");
  const [works, setWorks] = useState<Creation[]>([]);
  const [companion, setCompanion] = useState<{ open: boolean; name: string; personality: string }>({ open: false, name: "", personality: "sweet" });

  const tierName = (k: string) => TIER_NAMES[locale]?.[k] ?? TIER_NAMES.en![k] ?? k;
  const firstFree = useCallback((cat: string) => (o?.options[cat] ?? []).find((x) => !x.locked)?.key ?? "", [o]);
  const defaultPerson = useCallback(() => Object.fromEntries(PERSON_CATS.map((c) => [c, firstFree(c)])), [firstFree]);

  useEffect(() => { api<Options>(`/api/canvas/options?locale=${locale}`).then(setO).catch(() => {}); }, [locale, me?.id]);
  useEffect(() => { if (o && persons.length === 0) { setPersons([defaultPerson()]); setScene(firstFree("scene")); setAction(firstFree("action_single")); } }, [o]);
  const loadWorks = useCallback(() => { if (me) api<{ creations: Creation[]; balance: any }>("/api/canvas/creations").then((r) => { setWorks(r.creations); setBalance(r.balance); }).catch(() => {}); }, [me?.id]);
  useEffect(() => { loadWorks(); }, [loadWorks]);
  useEffect(() => {
    if (!works.some((w) => w.status === "queued" || w.status === "running")) return;
    const id = setInterval(loadWorks, 3000);
    return () => clearInterval(id);
  }, [works, loadWorks]);

  // 人数变化时补齐 / 截断人物
  function setSize(n: number) {
    setCount(n);
    setPersons((ps) => Array.from({ length: n }, (_, i) => ps[i] ?? { ...(ps[0] ?? defaultPerson()) }));
    setActive(0);
    setAction(firstFree(n === 1 ? "action_single" : "action_group"));
  }

  const ethnicities = useMemo(() => persons.map((p) => p.ethnicity), [persons]);
  const eras = (o?.options.era ?? []).filter((e) => !e.ethnicities.length || e.ethnicities.some((x) => ethnicities.includes(x)));
  useEffect(() => { if (o && !eras.some((e) => e.key === era)) setEra(eras[0]?.key ?? "modern"); }, [ethnicities.join(","), o]);

  if (!o) return null;
  if (!me) return (
    <div className="card mx-auto mt-8 max-w-md space-y-3 p-6 text-center">
      <h1 className="text-xl font-bold">{t("cv_title")}</h1><p className="text-white/70">{t("cv_sub")}</p>
      <Link className="btn-primary" href="/login?next=/canvas">{t("nav_login")}</Link>
    </div>
  );

  const size = sizeOf(count);
  const models = o.imageModels ?? [];
  const picked = models.find((m) => m.key === model) ?? models[0];
  const imagePrice = picked?.credits ?? o.prices.image[size]!;
  const videoPrice = Math.ceil((o.prices.videoPerSec[video.resolution]?.[result ? sizeOf(result.persons) : size] ?? 0) * video.seconds);
  const tier = o.tier!;
  const tierRank = (k: string) => o.tiers.findIndex((x) => x.key === k);
  const lockedTierFor = (secs: number) => o.tiers.find((x) => x.maxSeconds >= secs)?.key ?? "diamond";

  const errText = (e: unknown) => {
    const code = e instanceof ApiError ? e.code : "";
    if (code === "INSUFFICIENT_CREDITS") return t("no_credits");
    if (code === "CONTENT_BLOCKED") return t("err_blocked");
    if (code === "COMING_SOON") return t("coming_soon");
    if (code.startsWith("UPSTREAM")) return t("err_refunded");
    const k = `cv_err_${code}` as DictKey;
    const v = t(k);
    return v === k ? t("err_generic") : v;
  };

  async function generate() {
    setBusy(true); setErr(""); setNotice("");
    try {
      const r = await api<{ creation: Creation; balance: any }>("/api/canvas/image", { body: { spec: { persons, era, scene, action }, requestId: rid(), model: picked?.key } });
      setResult(r.creation); setBalance(r.balance); loadWorks();
      setVideo({ seconds: o!.durations[0] ?? 5, resolution: "768p" });
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  async function makeVideo() {
    if (!result) return;
    setBusy(true); setErr("");
    try {
      const r = await api<{ creation: Creation; balance: any }>("/api/canvas/video", { body: { sourceId: result.id, seconds: video.seconds, resolution: video.resolution, requestId: rid() } });
      setBalance(r.balance); setNotice(t("cv_video_queued")); loadWorks();
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  async function createCompanion() {
    if (!result) return;
    setBusy(true);
    try {
      const r = await api<{ character: { slug: string } }>(`/api/canvas/creations/${result.id}/companion`, { body: { name: companion.name, personality: companion.personality } });
      router.push(`/chat/${r.character.slug}`);
    } catch (e) { setErr(errText(e)); setBusy(false); }
  }

  const Chips = ({ list, value, onPick, testid }: { list: Opt[]; value: string; onPick: (k: string) => void; testid?: string }) => (
    <div className="flex flex-wrap gap-2" data-testid={testid}>
      {list.map((x) => (
        <button key={x.key} type="button" disabled={x.locked} title={x.locked ? t("cv_locked", { tier: tierName(x.minTier) }) : ""}
          onClick={() => onPick(x.key)}
          className={`rounded-full border px-3 py-1.5 text-sm transition ${value === x.key ? "border-rose-400 bg-rose-500/25 text-white" : "border-white/15 text-white/80 hover:bg-white/5"} ${x.locked ? "cursor-not-allowed opacity-40" : ""}`}>
          {x.label}{x.locked && " 🔒"}
        </button>
      ))}
    </div>
  );
  const Field = ({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) => (
    <div className="space-y-2"><div className="text-sm font-medium text-white/80">{label}</div>{children}{hint && <p className="text-xs text-white/40">{hint}</p>}</div>
  );
  const steps = [t("cv_step_people"), t("cv_step_look"), t("cv_step_world"), t("cv_step_action")];
  const p = persons[active] ?? {};

  return (
    <div className="mx-auto max-w-3xl space-y-5 pb-28">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h1 className="text-2xl font-bold">{t("cv_title")}</h1><p className="text-sm text-white/60">{t("cv_sub")}</p></div>
        <div className="text-end text-xs">
          <div className="rounded-full bg-white/10 px-3 py-1" data-testid="cv-tier">💠 {t("cv_tier", { tier: tierName(tier.key), s: tier.maxSeconds })}</div>
          {tier.next && <Link href="/wallet" className="mt-1 block text-rose-300">{t("cv_upgrade", { n: (tier.next.minPaidCents / 100).toFixed(0), s: tier.next.maxSeconds })}</Link>}
        </div>
      </div>

      {/* 步骤条 */}
      <div className="flex gap-1">
        {steps.map((s, i) => (
          <button key={i} onClick={() => setStep(i)} className={`flex-1 rounded-lg px-2 py-2 text-xs sm:text-sm ${step === i ? "bg-rose-600 text-white" : i < step ? "bg-white/10 text-white/80" : "bg-white/5 text-white/40"}`}>{i + 1}. {s}</button>
        ))}
      </div>

      <div className="card space-y-5 p-5">
        {step === 0 && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {([["single", 1], ["duo", 2], ["trio", 3], ["group", 4]] as const).map(([k, n]) => (
                <button key={k} onClick={() => setSize(k === "group" ? Math.max(4, count) : n)} data-testid={`cv-size-${k}`}
                  className={`rounded-2xl border p-4 text-start ${size === k ? "border-rose-400 bg-rose-500/20" : "border-white/10 hover:bg-white/5"}`}>
                  <div className="text-2xl">{k === "single" ? "👤" : k === "duo" ? "👥" : k === "trio" ? "👨‍👩‍👧" : "👨‍👩‍👧‍👦"}</div>
                  <div className="font-semibold">{t(`cv_${k}` as DictKey)}</div>
                  <div className="text-xs text-white/50">{k === "group" ? `4–${o.maxGroupSize}` : n} · {t("cv_from", { n: o.prices.image[k]! })}</div>
                </button>
              ))}
            </div>
            {size === "group" && (
              <div className="flex items-center gap-3">
                <input type="range" min={4} max={o.maxGroupSize} value={count} onChange={(e) => setSize(Number(e.target.value))} className="flex-1 accent-rose-500" data-testid="cv-group-count" />
                <span className="w-16 text-end">{t("cv_group_count", { n: count })}</span>
              </div>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            {count > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                {persons.map((_, i) => (
                  <button key={i} onClick={() => setActive(i)} className={`rounded-lg px-3 py-1 text-sm ${active === i ? "bg-rose-600" : "bg-white/10"}`}>{t("cv_person", { n: i + 1 })}</button>
                ))}
              </div>
            )}
            <div className="flex gap-2">
              <button className="btn-ghost !py-1 text-sm" onClick={() => setPersons((ps) => ps.map((x, i) => (i === active ? Object.fromEntries(PERSON_CATS.map((c) => [c, randomOf(o.options[c])])) : x)))}>{t("cv_random")}</button>
              {active > 0 && <button className="btn-ghost !py-1 text-sm" onClick={() => setPersons((ps) => ps.map((x, i) => (i === active ? { ...ps[0]! } : x)))}>{t("cv_same_as_first")}</button>}
            </div>
            {PERSON_CATS.map((cat) => (
              <Field key={cat} label={t(`cv_cat_${cat}` as DictKey)}>
                <Chips list={o.options[cat] ?? []} value={p[cat] ?? ""} testid={`cv-${cat}`} onPick={(k) => setPersons((ps) => ps.map((x, i) => (i === active ? { ...x, [cat]: k } : x)))} />
              </Field>
            ))}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <Field label={t("cv_cat_era")} hint={t("cv_era_hint")}><Chips list={eras} value={era} onPick={setEra} testid="cv-era" /></Field>
            <Field label={t("cv_cat_scene")}><Chips list={o.options.scene ?? []} value={scene} onPick={setScene} testid="cv-scene" /></Field>
          </div>
        )}

        {step === 3 && (
          <Field label={t("cv_cat_action")}><Chips list={o.options[count === 1 ? "action_single" : "action_group"] ?? []} value={action} onPick={setAction} testid="cv-action" /></Field>
        )}

        <div className="flex justify-between">
          <button className="btn-ghost" disabled={step === 0} onClick={() => setStep(step - 1)}>{t("cv_back")}</button>
          {step < 3 && <button className="btn-ghost" onClick={() => setStep(step + 1)} data-testid="cv-next">{t("cv_next")}</button>}
        </div>
      </div>

      {models.length > 1 && !o.comingSoon?.image && (
        <div className="card space-y-2 p-5" data-testid="cv-models">
          <div className="text-sm font-medium text-white/80">{t("vd_model")}</div>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("vd_model")}>
            {models.map((m) => (
              <button key={m.key} type="button" role="radio" aria-checked={picked?.key === m.key} onClick={() => setModel(m.key)} data-testid={`cv-model-${m.key}`}
                className={`rounded-full border px-3 py-1.5 text-sm transition ${picked?.key === m.key ? "border-rose-400 bg-rose-500/25 text-white" : "border-white/15 text-white/80 hover:bg-white/5"}`}>{m.label} · {t("per_photo", { n: m.credits })}</button>
            ))}
          </div>
          <p className="text-xs text-white/60">{t("im_fallback")}</p>
        </div>
      )}

      {err && <div className="flex items-center justify-between rounded-xl bg-rose-500/15 px-4 py-2 text-sm text-rose-200" data-testid="cv-error"><span>{err}</span>{err === t("no_credits") && <Link href="/wallet" className="btn-primary !py-1 text-sm">{t("topup_now")}</Link>}</div>}
      {notice && <div className="rounded-xl bg-emerald-500/15 px-4 py-2 text-sm text-emerald-200" data-testid="cv-notice">{notice}</div>}

      {result && (
        <div className="card space-y-4 p-5" data-testid="cv-result">
          {result.mediaUrl && <img src={result.mediaUrl} alt="" className="mx-auto max-h-[480px] rounded-xl" />}
          <div className="space-y-3">
            <div className="font-semibold">🎬 {t("cv_make_video")}</div>
            {o.comingSoon?.video ? <button className="btn-ghost w-full" disabled data-testid="cv-video-soon">🔒 {t("coming_soon")}</button> : <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-white/60">{t("cv_duration")}</span>
              {o.durations.map((d) => {
                const locked = d > tier.maxSeconds;
                return <button key={d} disabled={locked} onClick={() => setVideo({ ...video, seconds: d })} title={locked ? t("cv_locked", { tier: tierName(lockedTierFor(d)) }) : ""}
                  className={`rounded-full border px-3 py-1 text-sm ${video.seconds === d ? "border-rose-400 bg-rose-500/25" : "border-white/15"} ${locked ? "opacity-40" : ""}`}>{d}s{locked && " 🔒"}</button>;
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-white/60">{t("cv_resolution")}</span>
              {(["768p", "2k"] as const).map((r) => {
                const locked = r === "2k" && tier.rank < tierRank(o.resolution2kMinTier);
                return <button key={r} disabled={locked} onClick={() => setVideo({ ...video, resolution: r })}
                  className={`rounded-full border px-3 py-1 text-sm ${video.resolution === r ? "border-rose-400 bg-rose-500/25" : "border-white/15"} ${locked ? "opacity-40" : ""}`}>{r.toUpperCase()}{locked && ` 🔒 ${tierName(o.resolution2kMinTier)}`}</button>;
              })}
            </div>
            <button className="btn-primary w-full" disabled={busy} onClick={makeVideo} data-testid="cv-video">{t("cv_video_go", { n: videoPrice })}</button>
            </>}
          </div>
          {result.persons === 1 && (
            <div className="space-y-2 border-t border-white/10 pt-4">
              {!companion.open ? <button className="btn-ghost w-full" onClick={() => setCompanion({ ...companion, open: true })} data-testid="cv-companion">💞 {t("cv_set_companion")}</button> : (
                <div className="space-y-2">
                  <input className="input" placeholder={t("cv_companion_name")} value={companion.name} maxLength={30} onChange={(e) => setCompanion({ ...companion, name: e.target.value })} data-testid="cv-companion-name" />
                  <div className="flex flex-wrap gap-2">{["sweet", "confident", "shy", "passionate", "intellectual"].map((k) => (
                    <button key={k} onClick={() => setCompanion({ ...companion, personality: k })} className={`rounded-full border px-3 py-1 text-sm ${companion.personality === k ? "border-rose-400 bg-rose-500/25" : "border-white/15"}`}>{t(`cv_p_${k}` as DictKey)}</button>
                  ))}</div>
                  <button className="btn-primary w-full" disabled={!companion.name.trim() || busy} onClick={createCompanion} data-testid="cv-companion-create">{t("cv_create_companion")}{o.prices.companion ? ` · ${o.prices.companion} 💎` : ""}</button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {works.length > 0 && (
        <div className="space-y-3">
          <h2 className="font-semibold">{t("cv_my_works")}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="cv-works">
            {works.map((w) => (
              <div key={w.id} className="card overflow-hidden">
                <div className="flex aspect-[3/4] items-center justify-center bg-white/5">
                  {w.status === "done" && w.mediaUrl ? (w.kind === "video"
                    ? <video src={w.mediaUrl} controls playsInline loop className="h-full w-full object-cover" />
                    : <img src={w.mediaUrl} alt="" className="h-full w-full cursor-pointer object-cover" onClick={() => setResult(w)} />)
                    : <span className="px-2 text-center text-xs text-white/50">{t(`cv_status_${w.status}` as DictKey)}</span>}
                </div>
                <div className="flex justify-between p-2 text-xs text-white/50">
                  <span>{w.kind === "video" ? `🎬 ${w.seconds}s` : "🖼"} · {t(`cv_${w.size}` as DictKey)}</span><span>{w.creditsCost} 💎</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 底部生成栏 */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#0d0a12]/95 p-3 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3">
          <div className="text-xs text-white/60">{t(`cv_${size}` as DictKey)}{size === "group" ? ` · ${t("cv_group_count", { n: count })}` : ""}</div>
          <button className="btn-primary ms-auto" disabled={busy || o.comingSoon?.image} onClick={generate} data-testid="cv-generate">
            {o.comingSoon?.image ? `🔒 ${t("coming_soon")}` : busy ? t("cv_generating") : result ? `${t("cv_again")} · ${imagePrice} 💎` : t("cv_generate", { n: imagePrice })}
          </button>
        </div>
      </div>
    </div>
  );
}
