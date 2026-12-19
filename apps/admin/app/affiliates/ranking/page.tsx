"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

export default function Ranking() {
  const [days, setDays] = useState(30);
  const [d, setD] = useState<any>(null);
  useEffect(() => { api(`/affiliates/ranking?days=${days}`).then(setD); }, [days]);
  const who = (r: any) => r.email ?? `@${r.telegramUsername ?? "?"}`;
  return (
    <div>
      <PageTitle title="联盟排名" right={<div className="flex gap-2">{[7, 30, 90].map((n) => <button key={n} className={days === n ? "btn-dark" : "btn-line"} onClick={() => setDays(n)}>近 {n} 天</button>)}</div>} />
      {d && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Board title="佣金排名" rows={d.byCommission.map((r: any) => [r.userId, who(r), usd(r.cents)])} />
          <Board title="邀请人数排名" rows={d.byInvites.map((r: any) => [r.userId, who(r), `${r.n} 人`])} />
          <Board title="团队业绩排名(最近一次评级)" rows={d.byTeam.map((r: any) => [r.userId, `${who(r)} ${r.star ? "★".repeat(r.star) : ""}`, usd(r.stats?.teamCents ?? 0)])} />
        </div>
      )}
    </div>
  );
}
function Board({ title, rows }: { title: string; rows: [string, string, string][] }) {
  return (
    <div className="panel p-4 text-sm">
      <h2 className="mb-2 font-semibold">{title}</h2>
      {rows.length === 0 && <p className="text-gray-400">暂无数据</p>}
      {rows.map(([id, name, v], i) => (
        <div key={id + i} className="flex items-center gap-2 py-1">
          <span className={`w-6 text-center ${i < 3 ? "font-bold text-rose-700" : "text-gray-400"}`}>{i + 1}</span>
          <Link href={`/affiliates/${id}`} className="flex-1 truncate text-sky-700">{name}</Link><b>{v}</b>
        </div>
      ))}
    </div>
  );
}
