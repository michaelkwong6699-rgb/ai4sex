"use client";
import Link from "next/link";
import { use, useState } from "react";
import { useApp } from "@/lib/app";
import { api } from "@/lib/api";

/** 开发环境的模拟付款页(PAYMENT_MODE=mock)。正式环境会跳转到 NOWPayments 付款页。 */
export default function MockPay({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t, setBalance } = useApp();
  const [status, setStatus] = useState<string | null>(null);
  async function go(outcome: "paid" | "failed") {
    const r = await api<{ status: string; balance: any }>(`/api/pay/mock/${id}/complete`, { body: { outcome } });
    setStatus(r.status); setBalance(r.balance);
  }
  return (
    <div className="card mx-auto mt-8 max-w-md space-y-4 p-6 text-center">
      <h1 className="text-lg font-semibold">🧪 {t("mock_title")}</h1>
      <p className="break-all text-xs text-white/40">{id}</p>
      {status ? (
        <>
          <p data-testid="mock-status">{t("mock_done", { s: status })}</p>
          <Link className="btn-primary" href="/wallet">{t("wallet_title")}</Link>
        </>
      ) : (
        <div className="flex justify-center gap-3">
          <button className="btn-primary" onClick={() => go("paid")} data-testid="mock-pay">{t("mock_paid")}</button>
          <button className="btn-ghost" onClick={() => go("failed")}>{t("mock_fail")}</button>
        </div>
      )}
    </div>
  );
}
