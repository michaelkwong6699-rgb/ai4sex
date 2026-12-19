"use client";
import { useEffect, useState } from "react";
import { api, dt } from "@/lib/api";
import { PageTitle } from "@/components/Layout";
const END: Record<string, string> = { owner: "主播下播", insufficient_credits: "积分不足自动下播", admin: "后台下播", module_off: "板块关闭" };
export default function Sessions() {
  const [list, setList] = useState<any[]>([]);
  useEffect(() => { api("/attune/sessions").then((r) => setList(r.sessions)); }, []);
  return (
    <div>
      <PageTitle title="直播记录" sub="每一场直播的时长、开播计费和打赏" />
      <div className="panel overflow-x-auto"><table className="w-full"><thead><tr>{["主播", "所属", "开始", "结束", "时长", "计费单位", "开播费(积分)", "打赏(积分)", "峰值观众", "结束原因"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
        <tbody>{list.map(({ s, name, ownerEmail }) => {
          const mins = Math.round(((s.endedAt ? new Date(s.endedAt).getTime() : Date.now()) - new Date(s.startedAt).getTime()) / 60000);
          return (
            <tr key={s.id} className="border-t border-gray-50"><td className="td">{name}</td><td className="td">{ownerEmail ?? "官方"}</td><td className="td text-xs">{dt(s.startedAt)}</td>
              <td className="td text-xs">{s.endedAt ? dt(s.endedAt) : <span className="text-rose-600">直播中</span>}</td><td className="td">{mins} 分钟</td>
              <td className="td">{s.unitsCharged}</td><td className="td">{s.creditsCharged}</td><td className="td">{s.giftCredits}</td><td className="td">{s.peakViewers}</td><td className="td text-xs">{END[s.endReason] ?? s.endReason ?? ""}</td></tr>
          );
        })}</tbody></table></div>
    </div>
  );
}
