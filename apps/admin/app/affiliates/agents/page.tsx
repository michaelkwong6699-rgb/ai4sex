"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, errText, pct, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

export default function Agents() {
  const [list, setList] = useState<any[]>([]);
  const [f, setF] = useState({ query: "", l1Pct: "", note: "" });
  const [msg, setMsg] = useState("");
  const load = () => api("/affiliates/agents").then((r) => setList(r.agents));
  useEffect(() => { load(); }, []);
  async function save(query: string, l1Pct: number | null, note: string) {
    setMsg("");
    try { await api("/affiliates/agents", { body: { query, l1Pct, note } }); setF({ query: "", l1Pct: "", note: "" }); load(); setMsg("已保存"); }
    catch (e) { setMsg(errText(e)); }
  }
  return (
    <div className="max-w-4xl space-y-4">
      <PageTitle title="代理管理" sub="签约 KOL / 渠道商:给其直推设置专属一级比例(仍受每笔 35% 上限约束,超出部分自动削减)。" />
      <div className="panel flex flex-wrap items-end gap-2 p-4 text-sm">
        <label>用户邮箱或推荐码<input className="field" value={f.query} onChange={(e) => setF({ ...f, query: e.target.value })} /></label>
        <label>专属一级比例(%)<input className="field w-28" value={f.l1Pct} onChange={(e) => setF({ ...f, l1Pct: e.target.value })} placeholder="如 25" /></label>
        <label className="flex-1">备注(合同编号等)<input className="field" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        <button className="btn-dark" disabled={!f.query || !f.l1Pct} onClick={() => save(f.query, Number(f.l1Pct), f.note)}>设为代理</button>
        {msg && <span className="w-full">{msg}</span>}
      </div>
      <div className="panel">
        <table className="w-full"><thead><tr>{["代理", "推荐码", "专属一级", "直推", "已得佣金", "备注", ""].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{list.map((a) => (
            <tr key={a.userId} className="border-t border-gray-50">
              <td className="td"><Link className="text-sky-700" href={`/affiliates/${a.userId}`}>{a.email ?? `@${a.telegramUsername}`}</Link></td>
              <td className="td font-mono text-xs">{a.code}</td><td className="td">{pct(a.customL1Bp)}</td><td className="td">{a.directs}</td><td className="td">{usd(a.earnedCents)}</td>
              <td className="td text-xs">{a.agentNote}</td>
              <td className="td"><button className="btn-line" onClick={() => confirm("取消代理身份?恢复普通推广比例。") && save(a.code, null, "")}>取消代理</button></td>
            </tr>))}</tbody></table>
      </div>
    </div>
  );
}
