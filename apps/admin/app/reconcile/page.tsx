"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { PageTitle } from "@/components/Layout";
export default function Reconcile() {
  const [r, setR] = useState<any>(null);
  const run = () => api("/reconcile").then(setR);
  useEffect(() => { run(); }, []);
  const ok = r && r.walletMismatches.length === 0 && r.paidOrdersWithoutCredit.length === 0;
  return (
    <div className="max-w-2xl">
      <PageTitle title="每日对账" sub="系统每小时自动检查一次;这里可以手动再查" right={<button className="btn-dark" onClick={run}>重新检查</button>} />
      {r && (
        <div className={`panel space-y-2 p-5 text-sm ${ok ? "bg-emerald-50" : "bg-rose-50"}`}>
          <div className="text-lg font-semibold">{ok ? "✅ 账目一致" : "⚠️ 发现不一致,请联系开发"}</div>
          <div>钱包余额 ≠ 流水合计的用户:<b>{r.walletMismatches.length}</b></div>
          <div>已支付但未到账的订单:<b>{r.paidOrdersWithoutCredit.length}</b> {r.paidOrdersWithoutCredit.join(", ")}</div>
          <div>超过 10 分钟未结算的预扣:<b>{r.staleHolds}</b>(通常是服务中途重启,可安全人工退还)</div>
        </div>
      )}
    </div>
  );
}
