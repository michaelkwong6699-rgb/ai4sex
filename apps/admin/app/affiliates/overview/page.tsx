"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, dt, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

const SCHEME_CN: Record<string, string> = { A: "A 方案(三级 + 团队长)", B: "B 方案(低风险)", off: "关闭" };
type M = { newInvitees: number; referredPaidCents: number; commissionCashCents: number; commissionCreditCents: number; payoutRatio: number | null };
const CARDS: { k: keyof M; label: string; money?: boolean; pct?: boolean; tone: string }[] = [
  { k: "newInvitees", label: "新增被邀请用户", tone: "bg-sky-50" },
  { k: "referredPaidCents", label: "推广带来的充值", money: true, tone: "bg-emerald-50" },
  { k: "commissionCashCents", label: "现金佣金(计提)", money: true, tone: "bg-rose-50" },
  { k: "payoutRatio", label: "拨付率(含积分类)", pct: true, tone: "bg-violet-50" },
];

export default function Overview() {
  const [d, setD] = useState<any>(null);
  const [rating, setRating] = useState("");
  const load = () => api("/affiliates/overview").then(setD);
  useEffect(() => { load(); }, []);
  if (!d) return null;
  const f = (c: (typeof CARDS)[number], v: number | null) => (v === null ? "—" : c.money ? usd(v) : c.pct ? `${v}%` : v);
  return (
    <div className="space-y-5">
      <PageTitle title="推广联盟 · 运营看板" sub={`当前方案:${SCHEME_CN[d.scheme]}${Object.keys(d.countryOverrides).length ? ` · 地区单独设置 ${Object.entries(d.countryOverrides).map(([c, s]) => `${c}=${s}`).join(" ")}` : ""}`}
        right={<Link href="/affiliates/settings" className="btn-line">联盟设置</Link>} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {CARDS.map((c) => (
          <div key={c.k} className={`panel p-4 ${c.tone}`}>
            <div className="mb-1 text-sm text-gray-500">{c.label}</div>
            <div className="text-2xl font-bold">{f(c, d.today[c.k])}</div><div className="text-xs text-gray-400">今日</div>
            <div className="mt-2 grid grid-cols-2 border-t border-gray-100 pt-2 text-xs text-gray-500">
              <div>昨日<div className="text-sm text-gray-800">{f(c, d.yesterday[c.k])}</div></div>
              <div>累计<div className="text-sm text-gray-800">{f(c, d.total[c.k])}</div></div>
            </div>
          </div>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="panel space-y-1 p-4 text-sm">
          <h2 className="mb-2 font-semibold">平台应付佣金(负债)</h2>
          <div className="flex justify-between"><span>可提现</span><b>{usd(d.liabilities.availableCents)}</b></div>
          <div className="flex justify-between"><span>冻结中</span><b>{usd(d.liabilities.frozenCents)}</b></div>
          <div className="flex justify-between"><span>待释放(随下线消耗)</span><b>{usd(d.liabilities.pendingReleaseCents)}</b></div>
        </div>
        <div className="panel space-y-1 p-4 text-sm">
          <h2 className="mb-2 font-semibold">提现</h2>
          <div className="flex justify-between"><span>待审核</span><Link href="/withdrawals" className="font-bold text-sky-700">{d.withdrawals.pendingCount} 笔 · {usd(d.withdrawals.pendingCents)}</Link></div>
          <div className="flex justify-between"><span>已打款(实到)</span><b>{usd(d.withdrawals.paidNetCents)}</b></div>
          <div className="flex justify-between"><span>手续费收入</span><b>{usd(d.withdrawals.feeIncomeCents)}</b></div>
        </div>
        <div className="panel space-y-1 p-4 text-sm">
          <h2 className="mb-2 font-semibold">团队长分布</h2>
          {d.stars.map((s: any) => <div key={s.star} className="flex justify-between"><span>{s.star ? "★".repeat(s.star) : "未评级"}</span><b>{s.n}</b></div>)}
          <div className="pt-2 text-xs text-gray-500">上次评级:{dt(d.lastRatedAt)}(每月 1 日自动评级)</div>
          <button className="btn-dark mt-1" onClick={async () => { const r = await api("/affiliates/rate-stars", { body: {} }); setRating(`已评级 ${r.rated} 人,变化 ${r.changed} 人`); load(); }}>立即重新评级</button>
          {rating && <div className="text-xs text-emerald-700">{rating}</div>}
        </div>
      </div>
      {d.selfReferralFlags > 0 && <div className="panel bg-amber-50 p-3 text-sm">⚠️ 有 {d.selfReferralFlags} 个推荐关系被标记为疑似自推荐(同一网络地址注册),这些关系不计佣。可在联盟列表中查看。</div>}
    </div>
  );
}
