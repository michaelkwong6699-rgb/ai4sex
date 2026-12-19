"use client";
import { useEffect, useState } from "react";
import { api, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

type M = { registrations: number; payingUsers: number; orders: number; paidOrders: number; amountUsdCents: number; paidAmountUsdCents: number; paySuccessRate: number | null; creditsSpent: number };
interface D { today: M; yesterday: M; total: M; countries: { country: string; users: number }[]; channels: { source: string; users: number }[]; paymentChannels7d: { provider: string; orders: number; paid: number; rate: number | null }[]; upstream24h: { provider: string; feature: string; status: string; n: number }[] }

const CARDS: { key: keyof M; label: string; icon: string; money?: boolean; pct?: boolean; tone: string }[] = [
  { key: "registrations", label: "注册用户数", icon: "👤", tone: "bg-sky-50" },
  { key: "payingUsers", label: "充值用户数", icon: "💳", tone: "bg-amber-50" },
  { key: "orders", label: "充值笔数(下单)", icon: "🧾", tone: "bg-white" },
  { key: "paidOrders", label: "成功充值笔数", icon: "✅", tone: "bg-emerald-50" },
  { key: "amountUsdCents", label: "充值金额(下单)", icon: "📄", money: true, tone: "bg-rose-50" },
  { key: "paidAmountUsdCents", label: "成功充值金额", icon: "💵", money: true, tone: "bg-emerald-50" },
  { key: "paySuccessRate", label: "支付成功率", icon: "📈", pct: true, tone: "bg-violet-50" },
  { key: "creditsSpent", label: "积分消耗", icon: "💎", tone: "bg-white" },
];
const SRC_CN: Record<string, string> = { web: "独立站", telegram: "Telegram" };
const PROVIDER_CN: Record<string, string> = { mock: "模拟支付", nowpayments: "加密货币 NOWPayments", telegram_stars: "Telegram Stars" };

export default function Dashboard() {
  const [ch, setCh] = useState<"all" | "web" | "telegram">("all");
  const [d, setD] = useState<D | null>(null);
  const load = () => api<D>(`/dashboard?channel=${ch}`).then(setD);
  useEffect(() => { load(); }, [ch]);
  const fmt = (c: (typeof CARDS)[number], v: number | null) => (v === null ? "—" : c.money ? usd(v) : c.pct ? `${v}%` : v.toLocaleString());
  const maxCountry = Math.max(1, ...(d?.countries.map((c) => c.users) ?? [1]));

  return (
    <div>
      <PageTitle title="数据统计" sub={`今日主指标,附昨日对比与累计 · ${new Date().toISOString().slice(0, 10)}(UTC)· USD`}
        right={<div className="flex gap-2">
          {(["all", "web", "telegram"] as const).map((k) => <button key={k} onClick={() => setCh(k)} className={ch === k ? "btn-dark" : "btn-line"}>{k === "all" ? "全部渠道" : SRC_CN[k]}</button>)}
          <button className="btn-line" onClick={load}>刷新</button>
        </div>} />
      {d && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {CARDS.map((c) => (
              <div key={c.key} className={`panel p-4 ${c.tone}`} data-testid={`card-${c.key}`}>
                <div className="mb-2 text-sm text-gray-500">{c.icon} {c.label}</div>
                <div className="text-2xl font-bold">{fmt(c, d.today[c.key] as number | null)}</div>
                <div className="text-xs text-gray-400">今日</div>
                <div className="mt-3 grid grid-cols-2 border-t border-gray-100 pt-2 text-xs text-gray-500">
                  <div>昨日<div className="text-sm text-gray-800">{fmt(c, d.yesterday[c.key] as number | null)}</div></div>
                  <div>累计<div className="text-sm text-gray-800">{fmt(c, d.total[c.key] as number | null)}</div></div>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-6 grid gap-4 lg:grid-cols-3">
            <div className="panel p-4 lg:col-span-2">
              <h2 className="mb-1 font-semibold">用户分布</h2>
              <p className="mb-3 text-xs text-gray-400">按最近登录国家/地区统计(来自 Cloudflare 国家头)。地图版下一期加入。</p>
              {d.countries.map((c, i) => (
                <div key={c.country} className="mb-1.5 flex items-center gap-3 text-sm">
                  <span className="w-5 text-gray-400">{i + 1}</span><span className="w-10">{c.country}</span>
                  <div className="h-2 flex-1 rounded bg-gray-100"><div className="h-2 rounded bg-rose-700" style={{ width: `${(c.users / maxCountry) * 100}%` }} /></div>
                  <span className="w-14 text-end tabular-nums">{c.users}</span>
                </div>
              ))}
            </div>
            <div className="space-y-4">
              <div className="panel p-4">
                <h2 className="mb-2 font-semibold">渠道用户</h2>
                {d.channels.map((c) => <div key={c.source} className="flex justify-between text-sm"><span>{SRC_CN[c.source] ?? c.source}</span><b>{c.users}</b></div>)}
              </div>
              <div className="panel p-4">
                <h2 className="mb-2 font-semibold">支付通道成功率(近 7 天)</h2>
                {d.paymentChannels7d.length === 0 && <p className="text-sm text-gray-400">暂无订单</p>}
                {d.paymentChannels7d.map((p) => (
                  <div key={p.provider} className="flex justify-between text-sm">
                    <span>{PROVIDER_CN[p.provider] ?? p.provider}</span>
                    <span className={p.rate !== null && p.rate < 50 ? "font-semibold text-rose-600" : ""}>{p.paid}/{p.orders} · {p.rate ?? "—"}%</span>
                  </div>
                ))}
              </div>
              <div className="panel p-4">
                <h2 className="mb-2 font-semibold">上游调用(24 小时)</h2>
                {d.upstream24h.length === 0 && <p className="text-sm text-gray-400">暂无</p>}
                {d.upstream24h.map((u, i) => (
                  <div key={i} className="flex justify-between text-sm"><span>{u.provider} · {u.feature === "chat" ? "聊天" : "照片"}</span><span className={u.status !== "ok" ? "text-rose-600" : ""}>{u.status} × {u.n}</span></div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
