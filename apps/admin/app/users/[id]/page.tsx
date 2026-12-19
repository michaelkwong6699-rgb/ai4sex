"use client";
import { use, useEffect, useState } from "react";
import { api, dt, errText, rid, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

const TYPE_CN: Record<string, string> = { topup: "充值到账", hold: "预扣", confirm: "确认扣费", refund: "失败退还", admin_adjust: "人工调账", reward_grant: "发放赠送", reward_expire: "赠送过期" };

export default function UserDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [d, setD] = useState<any>(null);
  const [adj, setAdj] = useState({ delta: "", bucket: "purchased", reason: "" });
  const [msg, setMsg] = useState("");
  const load = () => api(`/users/${id}`).then(setD);
  useEffect(() => { load(); }, [id]);
  if (!d) return null;
  const u = d.user;

  async function adjust() {
    setMsg("");
    try {
      if (!confirm(`确认给该用户${Number(adj.delta) > 0 ? "增加" : "扣减"} ${Math.abs(Number(adj.delta))} 积分?`)) return;
      await api(`/users/${id}/credits`, { body: { delta: Number(adj.delta), bucket: adj.bucket, reason: adj.reason, requestId: rid() } });
      setAdj({ delta: "", bucket: "purchased", reason: "" }); setMsg("已调账"); load();
    } catch (e) { setMsg(errText(e)); }
  }
  async function resetMemory(c: any) {
    const reason = prompt(`清零该用户和「${c.name}」的互动记忆?双方都会看不到以前的聊天,感情从零开始。\n请填写原因(写入操作日志):`);
    if (!reason) return;
    try { await api(`/users/${id}/memory-reset`, { body: { characterId: c.characterId, reason } }); setMsg(`已清零和 ${c.name} 的记忆`); load(); }
    catch (e) { setMsg(errText(e)); }
  }
  async function toggleBan() {
    const next = u.status === "active" ? "banned" : "active";
    if (!confirm(next === "banned" ? "确认封禁该用户?" : "确认解封?")) return;
    await api(`/users/${id}/status`, { body: { status: next } }); load();
  }

  return (
    <div className="space-y-4">
      <PageTitle title={u.email ?? `@${u.telegramUsername ?? u.displayName}`} sub={`ID ${u.id}`}
        right={<button className={u.status === "active" ? "btn-danger" : "btn-dark"} onClick={toggleBan}>{u.status === "active" ? "封禁" : "解封"}</button>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="panel space-y-1 p-4 text-sm">
          <h2 className="mb-2 font-semibold">基本资料</h2>
          <div>来源:{u.source === "web" ? "独立站" : "Telegram"}</div>
          <div>Telegram:{u.telegramId ? `@${u.telegramUsername ?? ""} (${u.telegramId})` : "未绑定"}</div>
          <div>国家 / 语言:{u.country ?? "—"} / {u.locale}</div>
          <div>注册:{dt(u.createdAt)}</div>
          <div>18+ 确认:{dt(u.ageConfirmedAt)}(版本 {u.disclaimerVersion ?? "—"})</div>
          <div>状态:{u.status}</div>
        </div>
        <div className="panel p-4 text-sm">
          <h2 className="mb-2 font-semibold">积分</h2>
          <div className="mb-3 text-2xl font-bold">{d.balance.total}</div>
          <div>购买 {d.balance.purchased} · 赠送 {d.balance.reward}</div>
        </div>
        <div className="panel space-y-2 p-4 text-sm">
          <h2 className="font-semibold">人工调账(写入操作日志)</h2>
          <div className="flex gap-2">
            <input className="field" placeholder="数量,负数为扣减" value={adj.delta} onChange={(e) => setAdj({ ...adj, delta: e.target.value })} />
            <select className="field" value={adj.bucket} onChange={(e) => setAdj({ ...adj, bucket: e.target.value })}><option value="purchased">购买积分</option><option value="reward">赠送积分</option></select>
          </div>
          <input className="field" placeholder="原因(必填),如:客服补偿 工单#123" value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} />
          <button className="btn-dark" disabled={!adj.delta || !adj.reason} onClick={adjust}>提交</button>
          {msg && <p className="text-sm">{msg}</p>}
        </div>
      </div>
      <div className="panel overflow-x-auto">
        <h2 className="p-4 pb-0 font-semibold">积分流水(最近 100 条)</h2>
        <table className="w-full"><thead><tr>{["时间", "类型", "购买变动", "赠送变动", "购买余额", "赠送余额", "备注"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{d.ledger.map((l: any) => (
            <tr key={l.id} className="border-t border-gray-50">
              <td className="td text-xs">{dt(l.createdAt)}</td><td className="td">{TYPE_CN[l.type] ?? l.type}</td>
              <td className="td tabular-nums">{l.purchasedDelta || ""}</td><td className="td tabular-nums">{l.rewardDelta || ""}</td>
              <td className="td tabular-nums">{l.purchasedAfter}</td><td className="td tabular-nums">{l.rewardAfter}</td>
              <td className="td text-xs text-gray-500">{l.meta?.feature ?? l.meta?.reason ?? ""}</td>
            </tr>))}</tbody></table>
      </div>
      <div className="panel overflow-x-auto">
        <h2 className="p-4 pb-0 font-semibold">订单</h2>
        <table className="w-full"><tbody>{d.orders.map((o: any) => (
          <tr key={o.id} className="border-t border-gray-50"><td className="td text-xs">{dt(o.createdAt)}</td><td className="td">{o.provider}</td><td className="td">{usd(o.amountUsdCents)}</td><td className="td">{o.credits}+{o.bonusCredits}</td><td className="td">{o.status}</td></tr>
        ))}</tbody></table>
      </div>
      <div className="panel overflow-x-auto" data-testid="user-memories">
        <h2 className="p-4 pb-0 font-semibold">和角色的互动记忆与亲密度</h2>
        <table className="w-full"><thead><tr>{["角色", "亲密度", "这段感情开始", "最近付费互动", "记忆到期", "清零次数", "上次清零", ""].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{d.conversations.map((c: any) => {
            const exp = c.lastInteractionAt && d.memory?.enabled ? new Date(new Date(c.lastInteractionAt).getTime() + d.memory.retentionDays * 86400_000) : null;
            return (
              <tr key={c.characterId} className="border-t border-gray-50">
                <td className="td">{c.name ?? "—"}</td>
                <td className="td text-xs" data-testid="user-intimacy">{c.intimacyLevel} · {c.intimacy}{c.intimacyToday ? <span className="text-gray-400">(今天 +{c.intimacyToday})</span> : null}</td>
                <td className="td text-xs">{c.lastInteractionAt ? dt(c.memorySince) : "—"}</td>
                <td className="td text-xs">{c.lastInteractionAt ? dt(c.lastInteractionAt) : "—(已清零 / 未互动)"}</td>
                <td className="td text-xs">{exp ? dt(exp.toISOString()) : "—"}</td>
                <td className="td tabular-nums">{c.resetCount}</td>
                <td className="td text-xs">{c.lastResetAt ? dt(c.lastResetAt) : "—"}</td>
                <td className="td">{c.lastInteractionAt && <button className="btn-line text-xs" onClick={() => resetMemory(c)} data-testid={`mem-reset-${c.characterId}`}>手动清零</button>}</td>
              </tr>);
          })}</tbody></table>
      </div>
      <div className="panel p-4 text-sm">
        <h2 className="mb-2 font-semibold">18+ 确认记录</h2>
        {d.ageConfirmations.map((a: any) => <div key={a.id} className="text-xs text-gray-600">{dt(a.createdAt)} · {a.channel} · 版本 {a.version} · {a.country ?? "—"}</div>)}
      </div>
    </div>
  );
}
