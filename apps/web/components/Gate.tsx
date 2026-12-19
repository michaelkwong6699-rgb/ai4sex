"use client";
import { useState } from "react";
import { useApp } from "@/lib/app";
import { api } from "@/lib/api";
import { LANG_LABELS, LOCALES, type Locale } from "@/lib/dict";

/** 首页 18+ 入口:两个勾选默认不勾,都勾上才能进入;确认前不加载任何角色内容。 */
export function Gate({ onDone }: { onDone: () => void }) {
  const { t, me, locale, setLocale, refresh } = useApp();
  const [age, setAge] = useState(false);
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);

  async function enter() {
    setBusy(true);
    try {
      await api(me ? "/api/me/gate" : "/api/gate", { body: { age: true, terms: true, anonId: undefined } });
      await refresh();
      onDone();
    } finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0d0a12] p-4">
      <div className="card w-full max-w-lg p-6 sm:p-8">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2"><img src="/brand/ai4sex-logo.svg" alt="Ai4Sex" className="h-10 w-auto" /><span className="rounded-md bg-rose-600 px-2 py-0.5 text-sm font-bold">18+</span></div>
          <select aria-label="language" className="rounded-lg bg-black/40 px-2 py-1 text-sm" value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
            {LOCALES.map((l) => <option key={l} value={l}>{LANG_LABELS[l]}</option>)}
          </select>
        </div>
        {me?.needsGate && <p className="mb-3 rounded-lg bg-amber-500/15 p-3 text-sm text-amber-200">{t("gate_reconfirm")}</p>}
        <h1 className="mb-2 text-xl font-semibold">{t("gate_title")}</h1>
        <p className="mb-5 text-sm leading-relaxed text-white/70">{t("gate_body")}</p>
        <label className="mb-3 flex cursor-pointer items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 h-5 w-5 accent-rose-500" checked={age} onChange={(e) => setAge(e.target.checked)} data-testid="gate-age" />
          <span>{t("gate_age")}</span>
        </label>
        <label className="mb-2 flex cursor-pointer items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 h-5 w-5 accent-rose-500" checked={terms} onChange={(e) => setTerms(e.target.checked)} data-testid="gate-terms" />
          <span>{t("gate_terms")}</span>
        </label>
        <a href="/legal" target="_blank" className="mb-6 inline-block text-sm text-rose-300 underline">{t("gate_read")}</a>
        <div className="flex gap-3">
          <button className="btn-primary flex-1" disabled={!age || !terms || busy} onClick={enter} data-testid="gate-enter">{t("gate_enter")}</button>
          <a className="btn-ghost" href="https://www.google.com">{t("gate_leave")}</a>
        </div>
      </div>
    </div>
  );
}
