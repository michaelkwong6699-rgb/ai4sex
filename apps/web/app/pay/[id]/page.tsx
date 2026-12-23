"use client";
import Link from "next/link";
import { use, useEffect, useState } from "react";
import QRCode from "qrcode";
import { useApp } from "@/lib/app";
import { api, ApiError } from "@/lib/api";
import type { DictKey } from "@/lib/dict";

interface Order { id: string; status: string; credits: number; bonusCredits: number; pay: { coin: string; network: string; address: string; amount: string; expiresAt: string | null } | null }

/** 加密货币付款页:金额、地址、二维码,每 8 秒看一次到账情况 */
export default function Pay({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t, me, refresh } = useApp();
  const [o, setO] = useState<Order | null>(null);
  const [missing, setMissing] = useState(false);
  const [qr, setQr] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState("");

  const final = !!o && ["paid", "failed", "refunded"].includes(o.status);
  useEffect(() => {
    if (!me || final) return;
    const load = () => api<{ order: Order }>(`/api/orders/${id}`).then((r) => { setO(r.order); if (r.order.status === "paid") refresh(); })
      .catch((e) => { if (e instanceof ApiError && e.status === 404) setMissing(true); });
    load();
    const timer = setInterval(load, 8000);
    return () => clearInterval(timer);
  }, [me?.id, id, final]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const address = o?.pay?.address;
  useEffect(() => { if (address) QRCode.toDataURL(address, { margin: 2, width: 220 }).then(setQr).catch(() => {}); }, [address]);

  if (!me) return <div className="text-center"><Link className="btn-primary" href={`/login?next=/pay/${id}`}>{t("nav_login")}</Link></div>;
  const back = <Link className="btn-primary" href="/wallet">{t("wallet_title")}</Link>;
  if (missing || (o && !o.pay)) return <div className="card mx-auto max-w-md space-y-4 p-6 text-center"><p>{t("pay_closed")}</p>{back}</div>;
  if (!o?.pay) return null;

  const { pay } = o;
  const left = pay.expiresAt ? Math.max(0, Math.floor((new Date(pay.expiresAt).getTime() - now) / 1000)) : null;
  const over = o.status === "expired" || (o.status === "pending" && left === 0);
  const msg: Record<string, string> = {
    paid: t("pay_done", { n: o.credits + o.bonusCredits }), confirming: t("pay_confirming"), partially_paid: t("pay_partial"), failed: t("pay_closed"), refunded: t("order_status_refunded"),
  };
  const showAddress = o.status === "pending" && !over;
  const copy = (k: string, v: string) => navigator.clipboard.writeText(v).then(() => { setCopied(k); setTimeout(() => setCopied(""), 1500); }).catch(() => {});
  const row = (k: "amount" | "address", value: string, shown = value) => (
    <div>
      <div className="text-xs text-white/50">{t(`pay_${k}` as DictKey)}</div>
      <div className="flex items-center justify-between gap-3">
        <span dir="ltr" className={`min-w-0 break-all ${k === "amount" ? "text-xl font-bold" : "font-mono text-sm"}`} data-testid={`pay-${k}`}>{shown}</span>
        <button className="btn-ghost shrink-0" onClick={() => copy(k, value)}>{copied === k ? t("pay_copied") : t("pay_copy")}</button>
      </div>
    </div>
  );

  return (
    <div className="card mx-auto max-w-md space-y-4 p-5">
      <h1 className="text-xl font-bold">{t("pay_title")}</h1>
      <p className={`rounded-xl p-3 text-sm ${o.status === "paid" ? "bg-emerald-500/15 text-emerald-200" : o.status === "partially_paid" ? "bg-amber-500/15 text-amber-200" : "bg-white/5"}`} role="status" data-testid="pay-status">
        {msg[o.status] ?? t(over ? "pay_over" : "pay_waiting")}
      </p>
      {showAddress && (
        <>
          <div className="flex justify-between text-sm">
            <span>{t("pay_network")}: <b>{pay.network}</b></span>
            {left !== null && <span dir="auto" className="tabular-nums text-white/70">{t("pay_left", { t: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` })}</span>}
          </div>
          {row("amount", pay.amount, `${pay.amount} ${pay.coin}`)}
          {row("address", pay.address)}
          {qr && <img src={qr} alt={t("pay_address")} width={220} height={220} className="mx-auto rounded-xl" />}
          <p className="rounded-xl bg-amber-500/15 p-3 text-sm text-amber-100">{t("pay_warn", { coin: pay.coin, network: pay.network })}</p>
          <p className="text-sm text-white/60">{t("pay_exact")}</p>
        </>
      )}
      <p className="break-all text-xs text-white/50">{t("pay_order")}: <span dir="ltr">{o.id}</span></p>
      {!showAddress && back}
    </div>
  );
}
