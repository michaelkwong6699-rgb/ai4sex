"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { useApp } from "@/lib/app";
import { api, ApiError, rid } from "@/lib/api";
import { VerifyEmail } from "@/components/VerifyEmail";
import type { DictKey } from "@/lib/dict";

const $ = (c: number) => (c / 100).toFixed(2);
const pct = (bp: number) => (bp / 100).toString();

export default function Affiliate() {
  const { t, me, setBalance, config } = useApp();
  const [d, setD] = useState<any>(null);
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  const [conv, setConv] = useState("");
  const [wd, setWd] = useState({ network: "bep20", amount: "" });
  const [addr, setAddr] = useState({ bep20: "", trc20: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const link = d ? `${typeof window !== "undefined" ? window.location.origin : ""}/?ref=${d.code}` : "";

  const load = () => api("/api/affiliate").then((r) => { setD(r); setAddr({ bep20: r.addresses.bep20 ?? "", trc20: r.addresses.trc20 ?? "" }); }).catch(() => {});
  useEffect(() => { if (me) load(); }, [me?.id]);
  useEffect(() => { if (link) QRCode.toDataURL(link, { margin: 1, width: 220 }).then(setQr); }, [link]);

  if (!me) return <div className="text-center"><Link className="btn-primary" href="/login?next=/affiliate">{t("nav_login")}</Link></div>;
  if (!d) return null;
  const r = d.rules;
  const err = (e: unknown) => {
    const code = e instanceof ApiError ? e.code : "";
    const k = `aff_err_${code}` as DictKey;
    setMsg({ ok: false, text: t(k, { n: $(r.withdrawMinCents) }) === k ? t("err_generic") : t(k, { n: $(r.withdrawMinCents) }) });
  };
  const fee = r.withdrawFeePct[wd.network] ?? 0;
  const amountCents = Math.round(Number(wd.amount || 0) * 100);
  const levelText = d.scheme === "B" ? t("aff_schemeB", { l1: pct(r.l1Bp) })
    : d.level >= 3 ? t("aff_level3", { l1: pct(r.l1Bp), l2: pct(r.l2Bp), l3: pct(r.l3Bp) })
    : d.level === 1 ? t("aff_level1", { l1: pct(r.l1Bp), l3: $(r.l3MinPaidCents) })
    : t("aff_level0", { pct: r.unqualifiedCreditPct, l1: $(r.l1MinPaidCents) });
  const nextStar = r.stars.find((s: any) => s.star === d.star + 1);
  const ss = d.starStats ?? {};

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <h1 className="text-2xl font-bold">{t("aff_title")}</h1>
      {d.status !== "active" && <div className="rounded-xl bg-rose-500/15 p-3 text-sm text-rose-200">{t("aff_frozen_account")}</div>}
      {msg && <div className={`rounded-xl p-3 text-sm ${msg.ok ? "bg-emerald-500/15 text-emerald-200" : "bg-rose-500/15 text-rose-200"}`} data-testid="aff-msg">{msg.text}</div>}

      <div className="card grid gap-5 p-5 sm:grid-cols-[1fr_auto]">
        <div className="space-y-3">
          <div className="text-sm text-white/60">{t("aff_link")}</div>
          <div className="flex gap-2">
            <input readOnly className="input font-mono text-sm" value={link} data-testid="aff-link" />
            <button className="btn-primary shrink-0" onClick={() => { navigator.clipboard?.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? t("aff_copied") : t("aff_copy")}</button>
          </div>
          {config?.telegramBot && (() => { const tg = `https://t.me/${config.telegramBot}?start=ref_${d.code}`; return (<>
            <div className="text-sm text-white/60">{t("aff_tg_link")}</div>
            <div className="flex gap-2">
              <input readOnly className="input font-mono text-sm" value={tg} data-testid="aff-tg-link" />
              <button className="btn-ghost shrink-0" onClick={() => navigator.clipboard?.writeText(tg)}>{t("aff_copy")}</button>
            </div></>); })()}
          <p className="text-sm text-white/80" data-testid="aff-level">{levelText}</p>
          <p className="text-xs text-white/50">{t("aff_paid", { n: $(d.paidCents) })}</p>
        </div>
        {qr && <img src={qr} alt="QR" className="h-36 w-36 justify-self-center rounded-lg bg-white p-1" />}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["aff_available", d.balances.availableCents, "aff-available"], ["aff_frozen", d.balances.frozenCents, "aff-frozen"], ["aff_pending", d.balances.pendingReleaseCents, "aff-pending"], ["aff_withdrawn", d.balances.withdrawnCents, "aff-withdrawn"]].map(([k, v, id]) => (
          <div key={k as string} className="card p-4">
            <div className="text-xs text-white/50">{t(k as DictKey, { d: r.freezeDays })}</div>
            <div className="text-2xl font-bold" data-testid={id as string}>${$(v as number)}</div>
          </div>
        ))}
      </div>

      <VerifyEmail />
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="card p-4">
          <h2 className="mb-2 font-semibold">{t("aff_team")}</h2>
          <div className="grid grid-cols-3 text-center">
            <div><div className="text-2xl font-bold" data-testid="aff-l1">{d.counts.l1}</div><div className="text-xs text-white/50">{t("aff_l1")}</div></div>
            <div><div className="text-2xl font-bold">{d.counts.l2}</div><div className="text-xs text-white/50">{t("aff_l2")}</div></div>
            <div><div className="text-2xl font-bold">{d.counts.l3}</div><div className="text-xs text-white/50">{t("aff_l3")}</div></div>
          </div>
        </div>
        {d.scheme === "A" && (
          <div className="card space-y-1 p-4 text-sm">
            <h2 className="font-semibold">{t("aff_star")}: {d.star > 0 ? "★".repeat(d.star) : t("aff_star_none")}</h2>
            {d.starRatedAt && <p className="text-white/60">{t("aff_star_progress", { days: r.teamWindowDays, team: $(ss.teamCents ?? 0), d: ss.effectiveDirects ?? 0, a: ss.selfActive ? "✓" : "✗" })}</p>}
            {nextStar && <p className="text-white/50">{t("aff_next_star", { star: nextStar.star, team: $(nextStar.teamCents), d: nextStar.effectiveDirects })}</p>}
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="card space-y-3 p-4">
          <h2 className="font-semibold">{t("aff_convert")}</h2>
          <p className="text-xs text-white/50">{t("aff_convert_hint", { n: r.convertCreditsPerUsd, b: r.convertBonusPct })}</p>
          <div className="flex gap-2">
            <input className="input" placeholder={t("aff_amount")} value={conv} onChange={(e) => setConv(e.target.value)} inputMode="decimal" data-testid="aff-conv-amount" />
            <button className="btn-primary shrink-0" data-testid="aff-conv" onClick={async () => {
              setMsg(null);
              try { const x = await api<any>("/api/affiliate/convert", { body: { cents: Math.round(Number(conv) * 100), requestId: rid() } }); setBalance(x.balance); setConv(""); setMsg({ ok: true, text: `+${x.credits} (+${x.bonus}) 💎` }); load(); }
              catch (e) { err(e); }
            }}>{t("aff_convert")}</button>
          </div>
        </div>
        <div className="card space-y-3 p-4">
          <h2 className="font-semibold">{t("aff_withdraw")}</h2>
          <div className="flex gap-2">
            <select className="input max-w-28" value={wd.network} onChange={(e) => setWd({ ...wd, network: e.target.value })}><option value="bep20">BEP20</option><option value="trc20">TRC20</option></select>
            <input className="input" placeholder={t("aff_amount")} value={wd.amount} onChange={(e) => setWd({ ...wd, amount: e.target.value })} inputMode="decimal" />
          </div>
          <p className="text-xs text-white/50">{t("aff_fee", { f: fee, net: $(Math.max(0, amountCents - Math.ceil((amountCents * fee) / 100))) })}</p>
          <button className="btn-primary w-full" disabled={!amountCents || me.needsEmailVerify} onClick={async () => {
            setMsg(null);
            try { await api("/api/affiliate/withdraw", { body: { network: wd.network, cents: amountCents, requestId: rid() } }); setWd({ ...wd, amount: "" }); setMsg({ ok: true, text: t("aff_done") }); load(); }
            catch (e) { err(e); }
          }}>{t("aff_withdraw")}</button>
        </div>
      </div>

      <div className="card space-y-3 p-4">
        <h2 className="font-semibold">{t("aff_address")}</h2>
        {(["bep20", "trc20"] as const).map((n) => (
          <div key={n} className="flex gap-2">
            <span className="w-16 shrink-0 pt-2.5 text-sm text-white/60">{n.toUpperCase()}</span>
            <input className="input font-mono text-sm" value={addr[n]} placeholder={n === "bep20" ? "0x…" : "T…"} onChange={(e) => setAddr({ ...addr, [n]: e.target.value })} />
            <button className="btn-ghost shrink-0" disabled={me.needsEmailVerify} onClick={async () => {
              setMsg(null);
              try { await api("/api/affiliate/address", { body: { network: n, address: addr[n] } }); setMsg({ ok: true, text: t("saved") }); load(); }
              catch (e) { err(e); }
            }}>{t("aff_save_address")}</button>
          </div>
        ))}
        <p className="text-xs text-white/50">{t("aff_address_note", { h: r.addressCooldownHours })}</p>
      </div>

      {d.commissions.length > 0 && (
        <div className="card p-4">
          <h2 className="mb-2 font-semibold">{t("aff_history")}</h2>
          <div className="divide-y divide-white/5 text-sm">
            {d.commissions.map((c: any) => (
              <div key={c.id} className="flex justify-between py-2">
                <span>{t(`aff_kind_${c.kind}` as DictKey)} · {pct(c.rateBp)}%<span className="ms-2 text-xs text-white/40">{new Date(c.createdAt).toLocaleDateString()}</span></span>
                <span className={c.status === "clawed" ? "text-white/30 line-through" : ""}>
                  {c.releaseMode === "credits" ? `+${c.creditAmount} 💎` : `$${$(c.amountCents)}`}
                  {c.releaseMode === "on_consume" && c.releasedCents < c.amountCents && <span className="ms-1 text-xs text-white/40">({$(c.releasedCents)})</span>}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      {d.withdrawals.length > 0 && (
        <div className="card p-4">
          <h2 className="mb-2 font-semibold">{t("aff_withdrawals")}</h2>
          {d.withdrawals.map((w: any) => (
            <div key={w.id} className="flex justify-between py-1 text-sm">
              <span>{w.network.toUpperCase()} ${$(w.amountCents)} → ${$(w.netCents)}</span>
              <span className={w.status === "paid" ? "text-emerald-300" : w.status === "rejected" ? "text-rose-300" : "text-white/60"}>{w.status}{w.reviewNote ? ` · ${w.reviewNote}` : ""}</span>
            </div>
          ))}
        </div>
      )}
      <details className="card p-4 text-sm">
        <summary className="cursor-pointer font-semibold">{t("aff_rules")}</summary>
        <p className="mt-3 whitespace-pre-line text-white/70">{t("aff_rules_text", { cap: pct(r.capBp), d: r.freezeDays, days: r.teamWindowDays, leg: r.bigLegCapPct, fb: r.withdrawFeePct.bep20, ft: r.withdrawFeePct.trc20, min: $(r.withdrawMinCents) })}</p>
      </details>
    </div>
  );
}
