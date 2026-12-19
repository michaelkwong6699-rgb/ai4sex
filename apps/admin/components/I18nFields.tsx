"use client";
import { useState } from "react";
import { LOCALES, LOCALE_LABEL } from "@/lib/api";

/** 8 种语言的输入框(按语言切换标签)。没填的语言前台会退回英语。 */
export function I18nFields({ value, onChange, multiline, label, testId }: { value: Record<string, string>; onChange: (v: Record<string, string>) => void; multiline?: boolean; label: string; testId?: string }) {
  const [tab, setTab] = useState<string>("en");
  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center gap-1 text-xs">
        <span className="me-2 text-sm font-medium">{label}</span>
        {LOCALES.map((l) => (
          <button type="button" key={l} data-testid={testId ? `${testId}-tab-${l}` : undefined} onClick={() => setTab(l)} className={`rounded px-2 py-0.5 ${tab === l ? "bg-gray-900 text-white" : value[l] ? "bg-emerald-100" : "bg-gray-100"}`}>{LOCALE_LABEL[l]}</button>
        ))}
      </div>
      {multiline
        ? <textarea data-testid={testId} dir={tab === "ar" ? "rtl" : "ltr"} className="field h-24" value={value[tab] ?? ""} onChange={(e) => onChange({ ...value, [tab]: e.target.value })} />
        : <input data-testid={testId} dir={tab === "ar" ? "rtl" : "ltr"} className="field" value={value[tab] ?? ""} onChange={(e) => onChange({ ...value, [tab]: e.target.value })} />}
    </div>
  );
}
