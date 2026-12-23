"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useApp } from "@/lib/app";
import { VerifyEmail } from "@/components/VerifyEmail";
import { api, ApiError, rid } from "@/lib/api";
import { LANG_LABELS, LOCALES, type DictKey } from "@/lib/dict";
import { AttuneWorkspace, useEmbed } from "@/components/AttuneEmbed";

const TIER_NAMES: Record<string, Record<string, string>> = {
  en: { free: "Free", standard: "Standard", silver: "Silver", gold: "Gold", diamond: "Diamond" },
  "zh-CN": { free: "免费", standard: "标准", silver: "白银", gold: "黄金", diamond: "钻石" },
  "zh-TW": { free: "免費", standard: "標準", silver: "白銀", gold: "黃金", diamond: "鑽石" },
};
const PERSONALITIES = ["sweet", "confident", "shy", "passionate", "intellectual"];
const DEFAULT_AVATARS = ["/static/avatars/luna.png", "/static/avatars/kai.png", "/static/avatars/mei.png", "/static/avatars/sofia.png"];
const $ = (c: number) => (c / 100).toFixed(2).replace(/\.00$/, "");
const blank = (mode = "tts") => ({ name: "", avatarUrl: DEFAULT_AVATARS[0]!, language: "en", personality: "sweet", sceneKey: "studio", greeting: "", script: [{ text: "", action: "wave" }], knowledge: [{ title: "", content: "" }], actionMedia: {} as Record<string, string>, renderMode: mode, voice: {} as { id?: string; rate?: number } });
const STATUS_COLOR: Record<string, string> = { done: "bg-emerald-500/20 text-emerald-200", failed: "bg-rose-500/20 text-rose-200", queued: "bg-white/10", tts: "bg-sky-500/20 text-sky-200", video: "bg-violet-500/20 text-violet-200", missing: "bg-white/10", browser: "bg-white/10" };

/** 某个主播的渲染进度(每句的语音 / 视频状态,可试听,可重做失败的) */
function RenderPanel({ hostId, t, onMsg }: { hostId: string; t: (k: DictKey, v?: Record<string, string | number>) => string; onMsg: (s: string) => void }) {
  const [r, setR] = useState<any>(null);
  const load = () => api<any>(`/api/studio/hosts/${hostId}/renders`).then(setR).catch(() => {});
  useEffect(() => { load(); const id = setInterval(load, 4000); return () => clearInterval(id); }, [hostId]);
  if (!r) return null;
  const note = (n: string | null) => (!n ? "" : n === "TOO_LONG" || n === "INSUFFICIENT_CREDITS" ? t(`st_vnote_${n}` as DictKey) : t("st_vnote_other"));
  return (
    <div className="mt-3 w-full space-y-2 rounded-xl bg-black/25 p-3 text-xs" data-testid="st-renders">
      {r.segments.map((s: any) => (
        <div key={s.index} className="flex flex-wrap items-center gap-2">
          <span className={`rounded px-1.5 py-0.5 ${STATUS_COLOR[s.status] ?? "bg-white/10"}`} data-testid={`st-rs-${s.index}`} data-status={s.status}>{t(`st_rs_${s.status}` as DictKey)}</span>
          <span className="min-w-0 flex-1 truncate text-white/70">{s.text}</span>
          {s.audioUrl && !s.videoUrl && <audio src={s.audioUrl} controls className="h-7 max-w-48" />}
          {s.videoUrl && <a href={s.videoUrl} target="_blank" className="underline">🎬</a>}
          {(s.videoNote || (s.status === "failed" && s.error)) && <span className="w-full text-amber-200/80">{s.status === "failed" ? `⚠️ ${s.error === "INSUFFICIENT_CREDITS" ? t("st_err_INSUFFICIENT_CREDITS") : s.error}` : note(s.videoNote)}</span>}
        </div>
      ))}
      {r.segments.some((s: any) => s.status === "failed" || s.videoNote) && (
        <button className="btn-ghost !py-1 text-xs" onClick={async () => { const x = await api<any>(`/api/studio/hosts/${hostId}/rerender`, { body: {} }); onMsg(t("st_rerender_done", { n: x.requeued })); load(); }}>{t("st_rerender")}</button>
      )}
    </div>
  );
}

export default function Studio() {
  const { t, me, locale, setBalance } = useApp();
  const embed = useEmbed();
  const embedded = embed?.engine === "embedded";
  const [d, setD] = useState<any>(null);
  const [edit, setEdit] = useState<any | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [wd, setWd] = useState({ network: "bep20", amount: "" });
  const [addr, setAddr] = useState({ bep20: "", trc20: "" });
  const [quote, setQuote] = useState<any>(null);
  const [openRenders, setOpenRenders] = useState<string | null>(null);
  const load = () => api("/api/studio").then((r) => { setD(r); setBalance(r.balance); setAddr({ bep20: r.addresses.bep20 ?? "", trc20: r.addresses.trc20 ?? "" }); }).catch(() => {});
  useEffect(() => { if (me) load(); }, [me?.id]);
  // 编辑时实时预估渲染费用(停止输入 0.6 秒后计算)
  useEffect(() => {
    if (!edit) { setQuote(null); return; }
    const id = setTimeout(() => {
      const host = { renderMode: edit.renderMode, voice: edit.voice, language: edit.language, avatarUrl: edit.avatarUrl, script: edit.script.filter((x: any) => x.text.trim()) };
      api<any>("/api/studio/quote", { body: { hostId: edit.id, host } }).then((r) => setQuote(r.quote)).catch(() => setQuote(null));
    }, 600);
    return () => clearTimeout(id);
  }, [edit?.renderMode, edit?.voice?.id, edit?.voice?.rate, edit?.language, edit?.avatarUrl, JSON.stringify(edit?.script ?? [])]);
  if (!me) return <div className="text-center"><Link className="btn-primary" href="/login?next=/studio">{t("nav_login")}</Link></div>;
  if (!d) return null;
  const el = d.eligibility;
  const tierName = (k: string) => TIER_NAMES[locale]?.[k] ?? TIER_NAMES.en![k] ?? k;
  const err = (e: unknown) => {
    const c = e instanceof ApiError ? e.code : "";
    const k = `st_err_${c}` as DictKey;
    const v = t(k);
    setMsg({ ok: false, text: v === k ? t("err_generic") : v });
  };
  const ok = (text: string) => setMsg({ ok: true, text });

  async function save() {
    setMsg(null);
    const body = { ...edit, script: edit.script.filter((s: any) => s.text.trim()), knowledge: edit.knowledge.filter((k: any) => k.content.trim()) };
    try {
      if (edit.id) await api(`/api/studio/hosts/${edit.id}`, { method: "PUT", body });
      else await api("/api/studio/hosts", { body: { host: body, requestId: rid() } });
      setEdit(null); ok(t("saved")); load();
    } catch (e) { err(e); }
  }
  const usedActions = edit ? [...new Set(edit.script.map((s: any) => s.action))] as string[] : [];
  const coinRule = el.coinWithdraw[wd.network];
  const amountCents = Math.round(Number(wd.amount || 0) * 100);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div><h1 className="text-2xl font-bold">{t("st_title")}</h1><p className="text-sm text-white/60">{t("st_sub")}</p></div>
      {msg && <div className={`rounded-xl p-3 text-sm ${msg.ok ? "bg-emerald-500/15 text-emerald-200" : "bg-rose-500/15 text-rose-200"}`} data-testid="st-msg">{msg.text}</div>}

      <details className="card p-4 text-sm" open={d.hosts.length === 0} data-testid="st-pricing">
        <summary className="cursor-pointer font-semibold">💡 {t("st_pricing_title")}</summary>
        <p className="mt-3 whitespace-pre-line leading-relaxed text-white/75">{t("st_pricing", {
          usd: $(el.pricePerHourUsdCents), cph: el.creditsPerHour, unit: el.billingUnitMinutes, uc: el.unitCredits, warn: el.lowBalanceWarnUnits, fee: el.platformFeePct,
          cv: el.coinCreditValue, coinusd: (el.coinUsdCents / 100).toFixed(3), freeze: el.coinFreezeDays,
          bmin: $(el.coinWithdraw.bep20.minUsdCents), bfee: $(el.coinWithdraw.bep20.feeUsdCents), tmin: $(el.coinWithdraw.trc20.minUsdCents), tfee: $(el.coinWithdraw.trc20.feeUsdCents),
        })}</p>
        {el.giftsPurchasedOnly && <p className="mt-1 text-white/75">• {t("st_gift_rule")}</p>}
        {!embedded && el.render?.enabled && <p className="mt-1 text-white/75" data-testid="st-render-rule">{t("st_render_rule", { tts: el.render.ttsCreditsPer100Chars, video: el.render.videoCreditsPerSec })}</p>}
      </details>

      {embedded && embed && <><AttuneWorkspace e={embed} /><p className="text-xs text-white/50">{t("st_embed_note")}</p></>}
      {!embedded && (<>
      <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="text-sm">
          {el.tierOk ? <span>💠 {t("st_limit", { n: el.hosts, max: el.maxHosts })}</span>
            : <span className="text-amber-200">🔒 {t("st_need_tier", { tier: tierName(el.requiredTier) })} <Link className="underline" href="/wallet">{t("topup_now")}</Link></span>}
          {el.creationFeeCredits > 0 && <span className="ms-3 text-white/50">{t("st_create_fee", { n: el.creationFeeCredits })}</span>}
        </div>
        <button className="btn-primary" disabled={!el.canCreate} onClick={() => setEdit(blank(el.render?.defaultMode))} data-testid="st-create">+ {t("st_create")}</button>
      </div>

      {d.hosts.map((h: any) => (
        <div key={h.id} className="card flex flex-wrap items-center gap-3 p-4" data-testid={`st-host-${h.slug}`}>
          <img src={h.avatarUrl} alt="" className="h-16 w-12 rounded-lg object-cover" />
          <div className="flex-1">
            <div className="font-semibold">{h.name} <span className={`ms-1 rounded px-1.5 text-xs ${h.status === "live" ? "bg-rose-600" : "bg-white/10"}`}>{h.status === "live" ? t("st_live_now") : h.status === "banned" ? t("st_banned") : t("st_offline")}</span></div>
            <div className="text-xs text-white/50">{LANG_LABELS[h.language as keyof typeof LANG_LABELS] ?? h.language} · {h.script.length} lines</div>
          </div>
          <Link className="btn-ghost text-sm" href={`/live/${h.slug}`}>{t("st_view_room")}</Link>
          <button className="btn-ghost text-sm" onClick={() => setEdit({ ...h, knowledge: h.knowledge.length ? h.knowledge : [{ title: "", content: "" }] })}>{t("st_edit")}</button>
          {h.renderMode !== "browser" && <button className="btn-ghost text-sm" onClick={() => setOpenRenders(openRenders === h.id ? null : h.id)} data-testid="st-renders-btn">🎙 {t("st_renders")}</button>}
          {h.status === "live"
            ? <button className="btn-ghost text-sm" onClick={async () => { await api(`/api/studio/hosts/${h.id}/stop`, { body: {} }); load(); }} data-testid="st-stop">{t("st_stop")}</button>
            : <button className="btn-primary text-sm" disabled={h.status === "banned"} data-testid="st-live" onClick={async () => {
                setMsg(null);
                try { const r = await api<any>(`/api/studio/hosts/${h.id}/live`, { body: {} }); setBalance(r.balance); load(); } catch (e) { err(e); }
              }}>{t("st_go_live", { n: el.unitCredits, unit: el.billingUnitMinutes })}</button>}
          {openRenders === h.id && <RenderPanel hostId={h.id} t={t} onMsg={ok} />}
        </div>
      ))}

      {edit && (
        <div className="card space-y-4 p-5" data-testid="st-editor">
          <label className="block text-sm">{t("st_name")}<input className="input mt-1" value={edit.name} maxLength={30} onChange={(e) => setEdit({ ...edit, name: e.target.value })} data-testid="st-name" /></label>
          <div className="space-y-2 text-sm">
            <div>{t("st_avatar")} <span className="text-xs text-white/40">{t("st_avatar_hint")}</span></div>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {[...d.myImages, ...DEFAULT_AVATARS].map((u: string) => (
                <button key={u} onClick={() => setEdit({ ...edit, avatarUrl: u })} className={`shrink-0 rounded-lg border-2 ${edit.avatarUrl === u ? "border-rose-400" : "border-transparent"}`}>
                  <img src={u} alt="" className="h-20 w-14 rounded-md object-cover" />
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">{t("st_language")}<select className="input mt-1" value={edit.language} onChange={(e) => setEdit({ ...edit, language: e.target.value })}>{LOCALES.map((l) => <option key={l} value={l}>{LANG_LABELS[l]}</option>)}</select></label>
            <label className="text-sm">{t("st_scene")}<select className="input mt-1" value={edit.sceneKey} onChange={(e) => setEdit({ ...edit, sceneKey: e.target.value })}>{d.scenes.map((s: any) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></label>
          </div>
          <div className="text-sm">{t("st_personality")}
            <div className="mt-1 flex flex-wrap gap-2">{PERSONALITIES.map((p) => (
              <button key={p} onClick={() => setEdit({ ...edit, personality: p })} className={`rounded-full border px-3 py-1 ${edit.personality === p ? "border-rose-400 bg-rose-500/25" : "border-white/15"}`}>{t(`cv_p_${p}` as DictKey)}</button>
            ))}</div>
          </div>
          {el.render?.enabled && (
            <div className="space-y-2 rounded-xl border border-white/10 p-3 text-sm" data-testid="st-render">
              <div className="font-semibold">{t("st_render_title")}</div>
              {(["browser", "tts", "video"] as const).filter((m) => m !== "video" || el.render.allowUserVideo).map((m) => (
                <label key={m} className="flex items-center gap-2"><input type="radio" name="rmode" checked={edit.renderMode === m} onChange={() => setEdit({ ...edit, renderMode: m })} data-testid={`st-mode-${m}`} />{t(`st_mode_${m}` as DictKey)}</label>
              ))}
              {edit.renderMode !== "browser" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label>{t("st_voice")}<select className="input mt-1" value={edit.voice?.id ?? ""} onChange={(e) => setEdit({ ...edit, voice: { ...edit.voice, id: e.target.value || undefined } })} data-testid="st-voice">
                    <option value="">—</option>
                    {el.render.voices.filter((v: any) => !v.langs || edit.language.startsWith(v.langs) || v.langs === "all").map((v: any) => <option key={v.id} value={v.id}>{v.label}</option>)}
                  </select></label>
                  <label>{t("st_speed")}<input type="range" min={0.7} max={1.4} step={0.05} className="mt-3 w-full" value={edit.voice?.rate ?? 1} onChange={(e) => setEdit({ ...edit, voice: { ...edit.voice, rate: Number(e.target.value) } })} /></label>
                </div>
              )}
              {quote && edit.renderMode !== "browser" && (
                <p className="text-xs text-amber-200/90" data-testid="st-quote">{quote.totalCredits > 0 ? t("st_quote", { tts: quote.ttsCredits, video: quote.videoCredits, total: quote.totalCredits, sec: quote.seconds }) : t("st_quote_free")}</p>
              )}
            </div>
          )}
          <label className="block text-sm">{t("st_greeting")}<input className="input mt-1" value={edit.greeting} maxLength={300} onChange={(e) => setEdit({ ...edit, greeting: e.target.value })} /></label>
          <div className="space-y-2 text-sm">
            <div>{t("st_script")}</div>
            {edit.script.map((s: any, i: number) => (
              <div key={i} className="flex gap-2">
                <input className="input" value={s.text} maxLength={500} onChange={(e) => setEdit({ ...edit, script: edit.script.map((x: any, j: number) => (j === i ? { ...x, text: e.target.value } : x)) })} data-testid={`st-line-${i}`} />
                <select className="input max-w-28" value={s.action} onChange={(e) => setEdit({ ...edit, script: edit.script.map((x: any, j: number) => (j === i ? { ...x, action: e.target.value } : x)) })}>
                  {d.actions.map((a: any) => <option key={a.key} value={a.key}>{a.label}</option>)}
                </select>
                <button className="btn-ghost !px-3" onClick={() => setEdit({ ...edit, script: edit.script.filter((_: any, j: number) => j !== i) })}>✕</button>
              </div>
            ))}
            <button className="btn-ghost !py-1 text-sm" onClick={() => setEdit({ ...edit, script: [...edit.script, { text: "", action: "idle" }] })}>{t("st_add_line")}</button>
          </div>
          <label className="block text-sm">{t("st_knowledge")}
            <textarea className="input mt-1 h-32" value={edit.knowledge[0]?.content ?? ""} onChange={(e) => setEdit({ ...edit, knowledge: [{ title: "", content: e.target.value }] })} data-testid="st-knowledge" />
          </label>
          {d.myVideos.length > 0 && (
            <div className="space-y-2 text-sm">
              <div>{t("st_action_videos")}</div>
              {usedActions.map((a) => (
                <label key={a} className="flex items-center gap-2"><span className="w-20 text-white/60">{d.actions.find((x: any) => x.key === a)?.label ?? a}</span>
                  <select className="input" value={edit.actionMedia[a] ?? ""} onChange={(e) => setEdit({ ...edit, actionMedia: { ...edit.actionMedia, [a]: e.target.value } })}>
                    <option value="">{t("st_none")}</option>{d.myVideos.map((v: string, i: number) => <option key={v} value={v}>🎬 #{i + 1}</option>)}
                  </select></label>
              ))}
            </div>
          )}
          <div className="flex gap-2"><button className="btn-primary" onClick={save} disabled={!edit.name.trim()} data-testid="st-save">{t("st_save")}</button><button className="btn-ghost" onClick={() => setEdit(null)}>{t("close")}</button></div>
        </div>
      )}
      </>)}

      <VerifyEmail />
      <div className="card space-y-3 p-4">
        <h2 className="font-semibold">🪙 {t("st_coins")}</h2>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div><div className="text-white/50">{t("st_coin_available")}</div><div className="text-2xl font-bold" data-testid="coins-available">{d.coins.availableCoins}</div><div className="text-xs text-white/50">{t("st_coin_usd", { n: $(d.coins.availableUsdCents) })}</div></div>
          <div><div className="text-white/50">{t("st_coin_frozen")}</div><div className="text-2xl font-bold" data-testid="coins-frozen">{d.coins.frozenCoins}</div></div>
        </div>
        <div className="flex gap-2">
          <select className="input max-w-28" value={wd.network} onChange={(e) => setWd({ ...wd, network: e.target.value })}><option value="bep20">BEP20</option><option value="trc20">TRC20</option></select>
          <input className="input" placeholder={t("st_amount_usd")} value={wd.amount} onChange={(e) => setWd({ ...wd, amount: e.target.value })} inputMode="decimal" />
          <button className="btn-primary shrink-0" disabled={!amountCents || me.needsEmailVerify} onClick={async () => {
            setMsg(null);
            try { await api("/api/coins/withdraw", { body: { network: wd.network, usdCents: amountCents, requestId: rid() } }); setWd({ ...wd, amount: "" }); ok(t("aff_done")); load(); } catch (e) { err(e); }
          }}>{t("st_withdraw")}</button>
        </div>
        <p className="text-xs text-white/50">min ${$(coinRule.minUsdCents)} · fee ${$(coinRule.feeUsdCents)} · {t("st_net", { n: $(Math.max(0, amountCents - coinRule.feeUsdCents)) })} · T+1</p>
        {(["bep20", "trc20"] as const).map((n) => (
          <div key={n} className="flex gap-2 text-sm">
            <span className="w-14 shrink-0 pt-2.5 text-white/60">{n.toUpperCase()}</span>
            <input className="input font-mono text-xs" value={addr[n]} placeholder={n === "bep20" ? "0x…" : "T…"} onChange={(e) => setAddr({ ...addr, [n]: e.target.value })} />
            <button className="btn-ghost shrink-0 text-xs" disabled={me.needsEmailVerify} onClick={async () => { try { await api("/api/affiliate/address", { body: { network: n, address: addr[n] } }); ok(t("saved")); load(); } catch (e) { err(e); } }}>{t("aff_save_address")}</button>
          </div>
        ))}
        <p className="text-xs text-white/40">{t("st_address_hint")}</p>
        {d.withdrawals.length > 0 && d.withdrawals.map((w: any) => (
          <div key={w.id} className="flex justify-between text-xs text-white/60"><span>{w.network.toUpperCase()} ${$(w.amountCents)} → ${$(w.netCents)}</span><span>{w.status}{w.reviewNote ? ` · ${w.reviewNote}` : ""}</span></div>
        ))}
      </div>
    </div>
  );
}
