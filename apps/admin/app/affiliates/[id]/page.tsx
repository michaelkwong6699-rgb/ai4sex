"use client";
import Link from "next/link";
import { use, useEffect, useState } from "react";
import { api, dt, errText, KIND_CN, pct, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

const LT: Record<string, string> = { release: "佣金释放", clawback: "退款扣回", convert: "转积分", withdraw: "提现申请", withdraw_reject: "提现驳回退回", admin_adjust: "人工调整" };
export default function AffDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [d, setD] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const load = () => api(`/affiliates/${id}`).then(setD);
  useEffect(() => { load(); }, [id]);
  if (!d) return null;
  const c = d.center;
  async function toggle() {
    const next = d.profile.status === "active" ? "frozen" : "active";
    const reason = prompt(next === "frozen" ? "冻结原因(必填):冻结后不能转积分和提现,也不再获得新佣金" : "解冻原因(必填)");
    if (!reason) return;
    try { await api(`/affiliates/${id}/status`, { body: { status: next, reason } }); load(); } catch (e) { setMsg(errText(e)); }
  }
  return (
    <div className="space-y-4">
      <PageTitle title={d.user.email ?? `@${d.user.telegramUsername}`} sub={`推荐码 ${c.code} · ${d.user.country ?? ""} · 方案 ${c.scheme}`}
        right={<div className="flex gap-2"><Link className="btn-line" href={`/users/${id}`}>用户详情</Link>
          <button className={d.profile.status === "active" ? "btn-danger" : "btn-dark"} onClick={toggle}>{d.profile.status === "active" ? "冻结推广账户" : "解冻"}</button></div>} />
      {msg && <p className="text-sm text-rose-600">{msg}</p>}
      {d.profile.selfReferral && <div className="panel bg-amber-50 p-3 text-sm">⚠️ 该用户与其上线在同一网络地址注册,标记为疑似自推荐,其充值不给上线计佣。</div>}
      <div className="grid gap-4 lg:grid-cols-4">
        {[["可提现", c.balances.availableCents], ["冻结中", c.balances.frozenCents], ["待释放", c.balances.pendingReleaseCents], ["已提现(实到)", c.balances.withdrawnCents]].map(([k, v]) => (
          <div key={k} className="panel p-4"><div className="text-sm text-gray-500">{k}</div><div className={`text-xl font-bold ${(v as number) < 0 ? "text-rose-600" : ""}`}>{usd(v as number)}</div></div>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="panel space-y-1 p-4 text-sm">
          <h2 className="mb-1 font-semibold">资格</h2>
          <div>累计充值:{usd(c.paidCents)} → {c.level === 3 ? "一至三级" : c.level === 1 ? "一级" : "仅积分奖励"}</div>
          {d.profile.customL1Bp != null && <div>代理专属一级:{pct(d.profile.customL1Bp)}({d.profile.agentNote})</div>}
          <div>团队长:{c.star ? "★".repeat(c.star) : "未评级"}(评级于 {dt(c.starRatedAt)})</div>
          {c.starStats && <div className="text-xs text-gray-500">90 天团队(计入){usd(c.starStats.teamCents)} / 原始 {usd(c.starStats.rawTeamCents)} · 有效直推 {c.starStats.effectiveDirects} · 本人活跃 {c.starStats.selfActive ? "是" : "否"}</div>}
          <div>团队:直推 {c.counts.l1} · 二级 {c.counts.l2} · 三级 {c.counts.l3}</div>
        </div>
        <div className="panel space-y-1 p-4 text-sm">
          <h2 className="mb-1 font-semibold">上线链条</h2>
          {d.uplines.length === 0 ? <div className="text-gray-400">无(自然注册)</div> : d.uplines.map((u: any, i: number) => (
            <div key={u.userId}><Link className="text-sky-700" href={`/affiliates/${u.userId}`}>{i + 1} 级上线 · {u.code}</Link> {u.star ? "★".repeat(u.star) : ""}</div>
          ))}
        </div>
        <div className="panel space-y-1 p-4 text-sm">
          <h2 className="mb-1 font-semibold">提现地址</h2>
          <div className="break-all text-xs">BEP20:{c.addresses.bep20 ?? "—"}</div>
          <div className="break-all text-xs">TRC20:{c.addresses.trc20 ?? "—"}</div>
          <div className="text-xs text-gray-500">最近修改:{dt(c.addresses.updatedAt)}</div>
        </div>
      </div>
      <div className="panel overflow-x-auto">
        <h2 className="p-4 pb-0 font-semibold">直推下线({d.directs.length})</h2>
        <table className="w-full"><tbody>{d.directs.map((x: any) => (
          <tr key={x.userId} className="border-t border-gray-50"><td className="td"><Link className="text-sky-700" href={`/affiliates/${x.userId}`}>{x.email ?? `@${x.telegramUsername}`}</Link>{x.selfReferral && " ⚠️"}</td>
            <td className="td font-mono text-xs">{x.code}</td><td className="td">{usd(x.paidCents)}</td><td className="td">{x.star ? "★".repeat(x.star) : ""}</td><td className="td text-xs">{dt(x.createdAt)}</td></tr>
        ))}</tbody></table>
      </div>
      <div className="panel overflow-x-auto">
        <h2 className="p-4 pb-0 font-semibold">佣金明细(最近 50 笔)</h2>
        <table className="w-full"><thead><tr>{["时间", "类型", "比例", "金额", "已释放", "状态", "订单"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{c.commissions.map((x: any) => (
            <tr key={x.id} className="border-t border-gray-50"><td className="td text-xs">{dt(x.createdAt)}</td><td className="td">{KIND_CN[x.kind] ?? x.kind}</td><td className="td">{pct(x.rateBp)}</td>
              <td className="td">{x.releaseMode === "credits" ? `${x.creditAmount} 积分` : usd(x.amountCents)}</td>
              <td className="td">{x.releaseMode === "on_consume" ? usd(x.releasedCents) : "—"}</td><td className="td">{x.status === "active" ? "有效" : "已扣回"}</td><td className="td font-mono text-xs">{x.orderId.slice(0, 8)}</td></tr>
          ))}</tbody></table>
      </div>
      <div className="panel overflow-x-auto">
        <h2 className="p-4 pb-0 font-semibold">佣金账本</h2>
        <table className="w-full"><thead><tr>{["时间", "类型", "变动", "可用时间"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{d.ledger.map((l: any) => (
            <tr key={l.id} className="border-t border-gray-50"><td className="td text-xs">{dt(l.createdAt)}</td><td className="td">{LT[l.type] ?? l.type}</td>
              <td className={`td ${l.deltaCents < 0 ? "text-rose-600" : "text-emerald-700"}`}>{usd(l.deltaCents)}</td><td className="td text-xs">{dt(l.availableAt)}</td></tr>
          ))}</tbody></table>
      </div>
    </div>
  );
}
