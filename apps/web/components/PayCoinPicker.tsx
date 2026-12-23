"use client";
import { useEffect, useRef } from "react";
import { useApp } from "@/lib/app";

export interface PayCoin { key: string; coin: string; network: string }

/** 选币种和网络的弹窗 */
export function PayCoinPicker({ coins, title, busy, error, onPick, onClose }: { coins: PayCoin[]; title: string; busy: string | null; error: string; onPick: (key: string) => void; onClose: () => void }) {
  const { t } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="pay-pick-title" className="card m-auto w-[min(92vw,26rem)] space-y-4 bg-neutral-900 p-5 text-white backdrop:bg-black/70">
      <div>
        <h2 id="pay-pick-title" className="text-lg font-semibold">{t("pay_choose")}</h2>
        <p className="text-sm text-white/60">{title}</p>
      </div>
      <p className="text-sm text-white/60">{t("pay_choose_hint")}</p>
      <div className="space-y-2">
        {coins.map((c) => (
          <button key={c.key} className="btn-ghost flex min-h-12 w-full items-center justify-between" disabled={!!busy} onClick={() => onPick(c.key)} data-testid={`coin-${c.key}`}>
            <span className="font-semibold">{busy === c.key ? "…" : c.coin}</span><span className="text-sm text-white/60">{c.network}</span>
          </button>
        ))}
      </div>
      {error && <p className="text-sm text-rose-300" role="alert">{error}</p>}
      <button className="w-full py-2 text-sm text-white/60 underline" onClick={() => ref.current?.close()}>{t("pay_close")}</button>
    </dialog>
  );
}
