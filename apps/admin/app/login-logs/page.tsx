"use client";
import { useEffect, useState } from "react";
import { api, dt } from "@/lib/api";
import { PageTitle } from "@/components/Layout";
const A: Record<string, string> = { "admin.login": "登录成功", "admin.login_failed": "登录失败", "admin.totp_enable": "开启两步验证" };
export default function LoginLogs() {
  const [logs, setLogs] = useState<any[]>([]);
  useEffect(() => { api("/login-logs").then((r) => setLogs(r.logs)); }, []);
  return (
    <div>
      <PageTitle title="登录日志" sub="后台登录成功 / 失败记录(最近 200 条)" />
      <div className="panel"><table className="w-full"><thead><tr>{["时间", "账号", "事件", "IP"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
        <tbody>{logs.map((l) => (
          <tr key={l.id} className="border-t border-gray-50"><td className="td text-xs">{dt(l.createdAt)}</td><td className="td">{l.email ?? "—"}</td>
            <td className={`td ${l.action === "admin.login_failed" ? "text-rose-600" : ""}`}>{A[l.action] ?? l.action}</td><td className="td text-xs">{l.ip}</td></tr>
        ))}</tbody></table></div>
    </div>
  );
}
