"use client";
import { useEffect, useState } from "react";
import { api, dt } from "@/lib/api";
import { PageTitle } from "@/components/Layout";
export default function Audit() {
  const [logs, setLogs] = useState<any[]>([]);
  useEffect(() => { api("/audit-logs").then((r) => setLogs(r.logs)); }, []);
  return (
    <div>
      <PageTitle title="操作日志" sub="谁、何时、改了什么(不可删除)" />
      <div className="panel overflow-x-auto"><table className="w-full"><thead><tr>{["时间", "管理员", "操作", "对象", "改前 → 改后", "IP"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
        <tbody>{logs.map((l) => (
          <tr key={l.id} className="border-t border-gray-50 align-top">
            <td className="td text-xs">{dt(l.createdAt)}</td><td className="td">{l.adminEmail}</td><td className="td">{l.action}</td>
            <td className="td text-xs">{l.targetType} {l.targetId?.slice(0, 8)}</td>
            <td className="td max-w-md"><pre className="max-h-24 overflow-auto whitespace-pre-wrap text-[11px] text-gray-600">{l.before ? JSON.stringify(l.before) : ""}{l.after ? `\n→ ${JSON.stringify(l.after)}` : ""}</pre></td>
            <td className="td text-xs">{l.ip}</td>
          </tr>))}</tbody></table></div>
    </div>
  );
}
