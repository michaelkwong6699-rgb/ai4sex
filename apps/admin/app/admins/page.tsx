"use client";
import { useEffect, useState } from "react";
import { api, dt, errText } from "@/lib/api";
import { PageTitle, useAdmin } from "@/components/Layout";

const ROLES: Record<string, string> = { super: "超级管理员(全部权限)", ops: "运营(角色、公告、联盟)", finance: "财务(订单、调账、提现、退款)", support: "客服(查用户、封禁)", viewer: "只读" };
export default function Admins() {
  const me = useAdmin();
  const [list, setList] = useState<any[]>([]);
  const [f, setF] = useState({ email: "", password: "", role: "support" });
  const [msg, setMsg] = useState("");
  const load = () => api("/admins").then((r) => setList(r.admins)).catch((e) => setMsg(errText(e)));
  useEffect(() => { load(); }, []);
  return (
    <div className="max-w-4xl space-y-4">
      <PageTitle title="管理员账号" sub="只有超级管理员可以管理。新账号首次登录需开启两步验证(正式环境)。" />
      {msg && <p className="text-sm text-rose-600">{msg}</p>}
      <div className="panel flex flex-wrap items-end gap-2 p-4 text-sm">
        <label>邮箱<input className="field" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label>初始密码(≥10 位)<input className="field" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
        <label>角色<select className="field" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <button className="btn-dark" onClick={async () => { setMsg(""); try { await api("/admins", { body: f }); setF({ email: "", password: "", role: "support" }); load(); } catch (e) { setMsg(errText(e)); } }}>新建</button>
      </div>
      <div className="panel">
        <table className="w-full"><thead><tr>{["邮箱", "角色", "两步验证", "最近登录", ""].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{list.map((a) => (
            <tr key={a.id} className="border-t border-gray-50">
              <td className="td">{a.email}{a.id === me?.id && " (我)"}</td>
              <td className="td"><select className="field" value={a.role} onChange={async (e) => { try { await api(`/admins/${a.id}`, { method: "PUT", body: { role: e.target.value } }); load(); } catch (x) { setMsg(errText(x)); } }}>
                {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
              <td className="td">{a.totpEnabled ? "已开启" : "未开启"}</td><td className="td text-xs">{dt(a.lastLoginAt)}</td>
              <td className="td whitespace-nowrap">
                <button className="btn-line me-1" onClick={async () => { const p = prompt("新密码(≥10 位)"); if (p) { try { await api(`/admins/${a.id}`, { method: "PUT", body: { password: p } }); setMsg("密码已重置"); } catch (e) { setMsg(errText(e)); } } }}>重置密码</button>
                {a.totpEnabled && <button className="btn-line" onClick={async () => { if (confirm("重置两步验证?对方下次登录需重新绑定。")) { await api(`/admins/${a.id}`, { method: "PUT", body: { resetTotp: true } }); load(); } }}>重置两步验证</button>}
              </td>
            </tr>))}</tbody></table>
      </div>
    </div>
  );
}
