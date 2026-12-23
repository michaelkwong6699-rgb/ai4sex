"use client";
import { useEffect, useState } from "react";
import { api, dt, errText, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

const ST: Record<string, string> = { pending: "待支付", confirming: "确认中", partially_paid: "部分支付", paid: "已支付", failed: "失败", expired: "已过期", refunded: "已退款" };
export default function Orders() {
  const [q, setQ] = useState({ status: "", provider: "", channel: "", page: 1 });
  const [d, setD] = useState<{ rows: any[]; total: number } | null>(null);
  const [msg, setMsg] = useState("");
  const load = () => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== "").map(([k, v]) => [k, String(v)]));
    api(`/orders?${p}`).then(setD);
  };
  useEffect(() => { load(); }, [q]);
  async function refund(o: any) {
    const reason = prompt(`确认把订单 ${usd(o.amountUsdCents)} 标记为退款/拒付?\n会扣回用户 ${o.credits}+${o.bonusCredits} 积分(余额不足扣到 0),并扣回相关推广佣金。\n请填写原因:`);
    if (!reason) return;
    try { const r = await api(`/orders/${o.id}/refund`, { body: { reason } }); setMsg(`已退款:扣回积分 ${r.creditsTaken}${r.uncovered ? `(${r.uncovered} 已被用掉无法扣回)` : ""},扣回佣金 ${r.clawedCommissions} 笔`); load(); }
    catch (e) { setMsg(errText(e)); }
  }
  return (
    <div>
      <PageTitle title="订单" sub={d ? `共 ${d.total} 笔` : ""} />
      <div className="panel mb-3 flex gap-2 p-3">
        <select className="field max-w-40" value={q.status} onChange={(e) => setQ({ ...q, status: e.target.value, page: 1 })}><option value="">全部状态</option>{Object.entries(ST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select className="field max-w-48" value={q.provider} onChange={(e) => setQ({ ...q, provider: e.target.value, page: 1 })}><option value="">全部支付方式</option><option value="nowpayments">加密货币</option><option value="telegram_stars">Telegram Stars</option><option value="mock">模拟支付</option></select>
        <select className="field max-w-40" value={q.channel} onChange={(e) => setQ({ ...q, channel: e.target.value, page: 1 })}><option value="">全部渠道</option><option value="web">独立站</option><option value="telegram">Telegram</option></select>
      </div>
      {msg && <p className="mb-2 rounded bg-white p-2 text-sm">{msg}</p>}
      <div className="panel overflow-x-auto">
        <table className="w-full">
          <thead><tr>{["下单时间", "用户", "渠道", "支付方式", "金额", "积分", "币种 / 交易哈希", "状态", "到账时间", ""].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{d?.rows.map((o) => (
            <tr key={o.id} className="border-t border-gray-50">
              <td className="td text-xs">{dt(o.createdAt)}</td><td className="td">{o.email ?? (o.telegramUsername ? `@${o.telegramUsername}` : o.userId.slice(0, 8))}</td>
              <td className="td">{o.channel === "web" ? "独立站" : "Telegram"}</td><td className="td">{o.provider}</td><td className="td">{usd(o.amountUsdCents)}</td>
              <td className="td">{o.credits}{o.bonusCredits ? `+${o.bonusCredits}` : ""}</td>
              <td className="td max-w-48 truncate text-xs">{o.payCurrency ?? ""} {o.txHash ?? ""}{o.payoutAddress && <div className="truncate text-gray-400" title={o.payoutAddress}>收款 {o.payoutAddress}</div>}</td>
              <td className={`td ${o.status === "paid" ? "text-emerald-600" : ""}`}>{ST[o.status] ?? o.status}</td><td className="td text-xs">{dt(o.paidAt)}</td>
              <td className="td">{o.status === "paid" && <button className="btn-line" onClick={() => refund(o)}>退款/拒付</button>}</td>
            </tr>))}</tbody>
        </table>
      </div>
    </div>
  );
}
