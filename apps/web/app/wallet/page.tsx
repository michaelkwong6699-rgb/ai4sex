"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useApp } from "@/lib/app";
import { api } from "@/lib/api";
import type { DictKey } from "@/lib/dict";
import { VerifyEmail } from "@/components/VerifyEmail";

interface Pkg { id: string; name: string; priceUsdCents: number; credits: number; bonusCredits: number }
interface Order { id: string; status: string; amountUsdCents: number; credits: number; bonusCredits: number; provider: string; createdAt: string; payUrl: string | null }

export default function Wallet() {
  const { t, me, setBalance } = useApp();
  const [data, setData] = useState<{ balance: any; packages: Pkg[]; orders: Order[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = () => api<typeof data>("/api/wallet").then((r) => { setData(r); if (r) setBalance(r.balance); }).catch(() => {});
  useEffect(() => { if (me) load(); }, [me?.id, me?.needsEmailVerify]);

  if (!me) return <div className="text-center"><Link className="btn-primary" href="/login?next=/wallet">{t("nav_login")}</Link></div>;
  if (!data) return null;

  async function buy(p: Pkg) {
    setBusy(p.id);
    try {
      const r = await api<{ orderId: string; payUrl: string }>("/api/orders", { body: { packageId: p.id } });
      window.location.href = r.payUrl;
    } finally { setBusy(null); }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-bold">{t("wallet_title")}</h1>
      <div className="card grid grid-cols-3 gap-4 p-5 text-center">
        <div><div className="text-xs text-white/50">{t("balance")}</div><div className="text-2xl font-bold" data-testid="wallet-total">{data.balance.total}</div></div>
        <div><div className="text-xs text-white/50">{t("purchased")}</div><div className="text-xl">{data.balance.purchased}</div></div>
        <div><div className="text-xs text-white/50">{t("bonus")}</div><div className="text-xl">{data.balance.reward}</div></div>
      </div>
      <VerifyEmail />
      <div>
        <h2 className="mb-3 font-semibold">{t("packages")}</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {data.packages.map((p) => (
            <div key={p.id} className="card flex flex-col p-4">
              <div className="text-sm text-white/60">{p.name}</div>
              <div className="text-2xl font-bold">💎 {p.credits}</div>
              <div className="h-5 text-xs text-rose-300">{p.bonusCredits ? t("bonus_plus", { n: p.bonusCredits }) : ""}</div>
              <button className="btn-primary mt-3" disabled={busy === p.id || me.needsEmailVerify} onClick={() => buy(p)} data-testid={`buy-${p.name}`}>
                {t("buy")} · ${(p.priceUsdCents / 100).toFixed(2)}
              </button>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-white/50">{t("pay_note")}</p>
      </div>
      {data.orders.length > 0 && (
        <div>
          <h2 className="mb-3 font-semibold">{t("orders")}</h2>
          <div className="card divide-y divide-white/5">
            {data.orders.map((o) => (
              <div key={o.id} className="flex items-center justify-between p-3 text-sm">
                <div>
                  <div>💎 {o.credits}{o.bonusCredits ? ` + ${o.bonusCredits}` : ""} · ${(o.amountUsdCents / 100).toFixed(2)}</div>
                  <div className="text-xs text-white/40">{new Date(o.createdAt).toLocaleString()} · {o.provider}</div>
                </div>
                <div className="text-end">
                  <div className={o.status === "paid" ? "text-emerald-300" : "text-white/60"}>{t(`order_status_${o.status}` as DictKey)}</div>
                  {o.payUrl && <a className="text-xs text-rose-300 underline" href={o.payUrl}>{t("continue_pay")}</a>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
