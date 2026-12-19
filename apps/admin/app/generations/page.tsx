"use client";
import { useEffect, useState } from "react";
import { api, dt } from "@/lib/api";
import { PageTitle } from "@/components/Layout";
export default function Generations() {
  const [calls, setCalls] = useState<any[]>([]);
  useEffect(() => { api("/generations").then((r) => setCalls(r.calls)); }, []);
  return (
    <div>
      <PageTitle title="生成记录" sub="每一次上游调用:供应商、模型、耗时、成本、成功/失败(失败已自动退还积分)" />
      <div className="panel overflow-x-auto"><table className="w-full"><thead><tr>{["时间", "功能", "供应商 / 模型", "状态", "耗时", "成本(美元)", "错误"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
        <tbody>{calls.map((c) => (
          <tr key={c.id} className="border-t border-gray-50">
            <td className="td text-xs">{dt(c.createdAt)}</td><td className="td">{c.feature === "chat" ? "聊天" : "照片"}</td><td className="td">{c.provider} / {c.model}</td>
            <td className={`td ${c.status === "ok" ? "text-emerald-600" : "text-rose-600"}`}>{c.status}</td><td className="td">{c.latencyMs} ms</td>
            <td className="td">{(c.costUsdMicros / 1e6).toFixed(4)}</td><td className="td text-xs text-gray-500">{c.error}</td>
          </tr>))}</tbody></table></div>
    </div>
  );
}
