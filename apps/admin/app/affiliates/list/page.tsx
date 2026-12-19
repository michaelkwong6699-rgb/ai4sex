"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, dt, pct, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

export default function AffList() {
  const [q, setQ] = useState({ search: "", star: "", onlyPromoters: true, page: 1 });
  const [d, setD] = useState<{ rows: any[]; total: number } | null>(null);
  const load = () => {
    const p = new URLSearchParams({ page: String(q.page), onlyPromoters: String(q.onlyPromoters), ...(q.search ? { search: q.search } : {}), ...(q.star ? { star: q.star } : {}) });
    api(`/affiliates?${p}`).then(setD);
  };
  useEffect(() => { load(); }, [q.page, q.star, q.onlyPromoters]);
  return (
    <div>
      <PageTitle title="联盟列表" sub={d ? `共 ${d.total} 人` : ""} />
      <div className="panel mb-3 flex flex-wrap items-center gap-2 p-3 text-sm">
        <input className="field max-w-xs" placeholder="搜索邮箱 / 推荐码" value={q.search} onChange={(e) => setQ({ ...q, search: e.target.value })} onKeyDown={(e) => e.key === "Enter" && load()} />
        <select className="field max-w-36" value={q.star} onChange={(e) => setQ({ ...q, star: e.target.value, page: 1 })}>
          <option value="">全部星级</option>{[0, 1, 2, 3, 4].map((s) => <option key={s} value={s}>{s ? "★".repeat(s) : "未评级"}</option>)}
        </select>
        <label className="flex items-center gap-1"><input type="checkbox" checked={q.onlyPromoters} onChange={(e) => setQ({ ...q, onlyPromoters: e.target.checked, page: 1 })} />只看有下线的</label>
        <button className="btn-dark" onClick={load}>查询</button>
      </div>
      <div className="panel overflow-x-auto">
        <table className="w-full"><thead><tr>{["用户", "推荐码", "上线", "直推", "累计充值", "已得佣金", "佣金余额", "星级", "状态", "加入"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{d?.rows.map((r) => (
            <tr key={r.userId} className="border-t border-gray-50 hover:bg-gray-50">
              <td className="td"><Link href={`/affiliates/${r.userId}`} className="text-sky-700 hover:underline">{r.email ?? `@${r.telegramUsername ?? r.displayName}`}</Link>
                {r.customL1Bp != null && <span className="ms-1 rounded bg-violet-100 px-1 text-xs">代理 {pct(r.customL1Bp)}</span>}
                {r.selfReferral && <span className="ms-1 rounded bg-amber-100 px-1 text-xs">疑似自推</span>}</td>
              <td className="td font-mono text-xs">{r.code}</td><td className="td font-mono text-xs">{r.referrerCode ?? "—"}</td>
              <td className="td">{r.directs}</td><td className="td">{usd(r.paidCents)}</td><td className="td">{usd(r.earnedCents)}</td>
              <td className={`td ${r.balanceCents < 0 ? "text-rose-600" : ""}`}>{usd(r.balanceCents)}</td>
              <td className="td">{r.star ? "★".repeat(r.star) : "—"}</td><td className="td">{r.status === "active" ? "正常" : <span className="text-rose-600">冻结</span>}</td>
              <td className="td text-xs">{dt(r.createdAt)}</td>
            </tr>))}</tbody></table>
      </div>
      {d && d.total > 50 && (
        <div className="mt-3 flex gap-2">
          <button className="btn-line" disabled={q.page <= 1} onClick={() => setQ({ ...q, page: q.page - 1 })}>上一页</button>
          <button className="btn-line" disabled={q.page * 50 >= d.total} onClick={() => setQ({ ...q, page: q.page + 1 })}>下一页</button>
        </div>
      )}
    </div>
  );
}
