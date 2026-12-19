"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

export default function AttuneOverview() {
  const [d, setD] = useState<any>(null);
  const load = () => api("/attune/overview").then(setD);
  useEffect(() => { load(); const id = setInterval(load, 10000); return () => clearInterval(id); }, []);
  if (!d) return null;
  async function toggle() {
    const s = (await api("/settings")).settings.attune;
    if (!confirm(s.enabled ? "关闭后所有直播立即停止,前台隐藏直播入口。确认关闭?" : "确认开启知音 Attune?")) return;
    await api("/settings/attune", { method: "PUT", body: { value: { ...s, enabled: !s.enabled } } });
    load();
  }
  const Card = ({ label, v, sub }: { label: string; v: string | number; sub?: string }) => (
    <div className="panel p-4"><div className="text-sm text-gray-500">{label}</div><div className="text-2xl font-bold">{v}</div>{sub && <div className="text-xs text-gray-400">{sub}</div>}</div>
  );
  return (
    <div className="space-y-4">
      <PageTitle title="知音 Attune · 直播概览" sub="数字人循环直播 + 粉丝实时互动 + 打赏。每 10 秒自动刷新。"
        right={<button className={d.enabled ? "btn-danger" : "btn-dark"} onClick={toggle}>{d.enabled ? "关闭知音 Attune 板块" : "开启知音 Attune 板块"}</button>} />
      {!d.enabled && <div className="panel bg-amber-50 p-3 text-sm">板块已关闭:前台不显示直播,用户不能创建或开播。</div>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card label="正在直播" v={d.liveOfficial + d.liveUser} sub={`官方 ${d.liveOfficial} · 用户 ${d.liveUser}`} />
        <Card label="当前观众" v={d.viewersNow} />
        <Card label="今日打赏(积分)" v={d.today.giftCredits} sub={`约 ${usd(d.today.giftCredits * 5)}`} />
        <Card label="今日开播费收入(积分)" v={d.today.billingCredits} sub={`约 ${usd(d.today.billingCredits * 5)}`} />
        <Card label="今日打赏服务费(用户主播)" v={d.today.feeCredits} sub="积分" />
        <Card label="今日互动" v={d.today.messages} sub={`主播回复 ${d.today.replies} 条`} />
        <Card label="累计发放 coin" v={d.coins.issued} />
        <Card label="未提现 coin(平台负债)" v={d.coins.outstanding} sub={`约 ${usd(d.coins.outstandingUsdCents)}`} />
        {d.render && <Card label="语音 / 视频渲染" v={`${d.render.done} 完成`} sub={`排队 ${d.render.queued} · 生成中 ${d.render.video} · 失败 ${d.render.failed}`} />}
        {d.render && <Card label="渲染上游成本(累计)" v={`$${d.render.costUsd.toFixed(2)}`} sub={`用户主播已付 ${d.render.credits} 积分`} />}
      </div>
      <div className="flex gap-2 text-sm"><Link className="btn-line" href="/attune/hosts">管理官方数字人</Link><Link className="btn-line" href="/attune/user-hosts">管理用户主播</Link><Link className="btn-line" href="/withdrawals">coin 提现审核</Link><Link className="btn-line" href="/attune/render">语音与数字人视频</Link></div>
    </div>
  );
}
