"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, dt, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

export default function Users() {
  const [q, setQ] = useState({ search: "", source: "", status: "", page: 1 });
  const [d, setD] = useState<{ rows: any[]; total: number } | null>(null);
  const load = () => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== "").map(([k, v]) => [k, String(v)]));
    api(`/users?${p}`).then(setD);
  };
  useEffect(() => { load(); }, [q.page, q.source, q.status]);
  return (
    <div>
      <PageTitle title="用户列表" sub={d ? `共 ${d.total} 人` : ""} />
      <div className="panel mb-3 flex flex-wrap gap-2 p-3">
        <input className="field max-w-xs" placeholder="搜索邮箱 / 昵称 / TG 用户名" value={q.search} onChange={(e) => setQ({ ...q, search: e.target.value })} onKeyDown={(e) => e.key === "Enter" && load()} />
        <select className="field max-w-40" value={q.source} onChange={(e) => setQ({ ...q, source: e.target.value, page: 1 })}>
          <option value="">全部来源</option><option value="web">独立站</option><option value="telegram">Telegram</option>
        </select>
        <select className="field max-w-40" value={q.status} onChange={(e) => setQ({ ...q, status: e.target.value, page: 1 })}>
          <option value="">全部状态</option><option value="active">正常</option><option value="banned">已封禁</option>
        </select>
        <button className="btn-dark" onClick={load}>查询</button>
      </div>
      <div className="panel overflow-x-auto">
        <table className="w-full">
          <thead className="border-b border-gray-100"><tr>{["用户", "来源", "国家/语言", "积分(购买/赠送)", "累计充值", "注册时间", "最近活跃", "状态"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>
            {d?.rows.map((u) => (
              <tr key={u.id} className="border-b border-gray-50 hover:bg-gray-50">
                <td className="td"><Link href={`/users/${u.id}`} className="text-sky-700 hover:underline">{u.email ?? (u.telegramUsername ? `@${u.telegramUsername}` : u.displayName)}</Link>
                  {u.email && u.telegramId && <span className="ms-1 rounded bg-sky-100 px-1 text-xs">已绑 TG</span>}</td>
                <td className="td">{u.source === "web" ? "独立站" : "Telegram"}{u.google && <span className="ms-1 rounded bg-blue-50 px-1 text-xs text-blue-700" title="已绑定 Google">G</span>}{u.source === "web" && !u.google && u.emailVerified && <span className="ms-1 rounded bg-emerald-50 px-1 text-xs text-emerald-700" title="邮箱已验证">✓邮箱</span>}</td>
                <td className="td">{u.country ?? "—"} / {u.locale}</td>
                <td className="td tabular-nums">{u.purchased} / {u.reward}</td>
                <td className="td">{usd(u.paidUsdCents)}</td>
                <td className="td text-xs">{dt(u.createdAt)}</td>
                <td className="td text-xs">{dt(u.lastActiveAt)}</td>
                <td className="td">{u.status === "active" ? "正常" : <span className="text-rose-600">已封禁</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d && d.total > 50 && (
        <div className="mt-3 flex gap-2">
          <button className="btn-line" disabled={q.page <= 1} onClick={() => setQ({ ...q, page: q.page - 1 })}>上一页</button>
          <span className="px-2 py-1 text-sm">第 {q.page} 页</span>
          <button className="btn-line" disabled={q.page * 50 >= d.total} onClick={() => setQ({ ...q, page: q.page + 1 })}>下一页</button>
        </div>
      )}
    </div>
  );
}
