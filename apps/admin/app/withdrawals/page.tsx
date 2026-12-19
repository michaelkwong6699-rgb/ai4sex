"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, dt, errText, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

const ST: Record<string, string> = { pending: "待审核", paid: "已打款", rejected: "已驳回" };
export default function Withdrawals() {
  const [status, setStatus] = useState("pending");
  const [list, setList] = useState<any[]>([]);
  const [msg, setMsg] = useState("");
  const load = () => api(`/withdrawals?status=${status}`).then((r) => setList(r.withdrawals));
  useEffect(() => { load(); }, [status]);
  async function review(w: any, decision: "paid" | "rejected") {
    setMsg("");
    const txHash = decision === "paid" ? prompt(`已向 ${w.network.toUpperCase()} 地址\n${w.address}\n打款 ${usd(w.netCents)} USDT?\n请粘贴链上交易哈希:`) : undefined;
    if (decision === "paid" && !txHash) return;
    const note = decision === "rejected" ? prompt("驳回原因(用户可见):") : "";
    if (decision === "rejected" && !note) return;
    try { await api(`/withdrawals/${w.id}/review`, { body: { decision, note: note ?? "", txHash: txHash ?? undefined } }); load(); }
    catch (e) { setMsg(errText(e)); }
  }
  return (
    <div>
      <PageTitle title="提现审核" sub="推广佣金与直播 coin 的提现都在这里。先在钱包里打款,再填写交易哈希;驳回会把金额退回用户对应余额" right={<div className="flex gap-2">{Object.entries(ST).map(([k, v]) => <button key={k} className={status === k ? "btn-dark" : "btn-line"} onClick={() => setStatus(k)}>{v}</button>)}</div>} />
      {msg && <p className="mb-2 text-sm text-rose-600">{msg}</p>}
      <div className="panel overflow-x-auto">
        <table className="w-full"><thead><tr>{["申请时间", "来源", "用户", "网络 / 地址", "申请", "手续费", "应打款", "风控提示", "状态", ""].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{list.map((w) => (
            <tr key={w.id} className="border-t border-gray-50 align-top">
              <td className="td text-xs">{dt(w.createdAt)}<br /><span className="text-gray-400">预计 {dt(w.eta)}</span></td>
              <td className="td">{w.source === "coins" ? <span className="rounded bg-violet-100 px-1 text-xs">直播 coin</span> : <span className="rounded bg-sky-100 px-1 text-xs">推广佣金</span>}</td>
              <td className="td"><Link className="text-sky-700" href={`/affiliates/${w.userId}`}>{w.email ?? `@${w.telegramUsername}`}</Link></td>
              <td className="td max-w-56 break-all text-xs"><b>{w.network.toUpperCase()}</b><br />{w.address}</td>
              <td className="td">{usd(w.amountCents)}</td><td className="td">{usd(w.feeCents)}</td><td className="td font-bold">{usd(w.netCents)}</td>
              <td className="td text-xs text-amber-700">
                {w.accountAgeDays < 7 && <div>新账号({w.accountAgeDays} 天)</div>}
                {w.sameAddressUsers > 1 && <div>同一地址被 {w.sameAddressUsers} 个账号使用</div>}
                {w.selfReferral && <div>疑似自推荐</div>}
                {w.amountCents >= 100000 && <div>大额</div>}
              </td>
              <td className="td">{ST[w.status]}{w.txHash && <div className="max-w-40 break-all text-xs text-gray-500">{w.txHash}</div>}{w.reviewNote && <div className="text-xs text-gray-500">{w.reviewNote}</div>}</td>
              <td className="td whitespace-nowrap">{w.status === "pending" && <><button className="btn-dark me-1" onClick={() => review(w, "paid")}>已打款</button><button className="btn-line" onClick={() => review(w, "rejected")}>驳回</button></>}</td>
            </tr>))}</tbody></table>
        {list.length === 0 && <p className="p-4 text-sm text-gray-400">没有记录</p>}
      </div>
    </div>
  );
}
