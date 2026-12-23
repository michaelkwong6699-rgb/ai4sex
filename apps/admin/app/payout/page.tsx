"use client";
import { useEffect, useState } from "react";
import { api, ApiError, errText } from "@/lib/api";
import { PageTitle, useAdmin } from "@/components/Layout";

interface Payout { trc20: string; bep20: string; coins: Record<string, boolean> }
interface Data { mode: string; ready: boolean; sandbox: boolean; payout: Payout; options: { key: string; coin: string; network: string; address: "trc20" | "bep20" }[] }
interface Check { key: string; enabled: boolean; minUsd: number | null }
const NET = { trc20: { label: "TRC20 地址(波场)", hint: "收 USDT。T 开头,34 位", ph: "T…" }, bep20: { label: "BEP20 地址(BNB 智能链)", hint: "收 USDT 和 USDC。0x 开头,42 位", ph: "0x…" } } as const;

export default function PayoutPage() {
  const admin = useAdmin();
  const [d, setD] = useState<Data | null>(null);
  const [f, setF] = useState<Payout | null>(null);
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [check, setCheck] = useState<Check[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api<Data>("/payout").then((r) => { setD(r); setF(r.payout); }).catch((e) => setMsg({ ok: false, text: errText(e) }));
  useEffect(() => { load(); }, []);
  if (!d || !f) return <p className="text-sm text-gray-500">{msg?.text ?? "加载中…"}</p>;
  const canEdit = admin?.role === "super";

  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      await api("/payout", { method: "PUT", body: { ...f, password } });
      setPassword(""); await load();
      setMsg({ ok: true, text: "已保存。之后的新订单用新地址,之前已经下的订单不变" });
    } catch (x) {
      const net = x instanceof ApiError ? NET[x.data?.network as "trc20" | "bep20"]?.label : undefined;
      const text = x instanceof ApiError && x.code === "INVALID_ADDRESS" ? "地址不对,可能少复制了字符或填错了链" : errText(x);
      setMsg({ ok: false, text: net ? `${net}:${text}` : text });
    } finally { setBusy(false); }
  }
  async function test() {
    setBusy(true); setMsg(null);
    try { setCheck((await api<{ coins: Check[] }>("/payout/check", { body: {} })).coins); } catch (e) { setMsg({ ok: false, text: errText(e) }); } finally { setBusy(false); }
  }
  const state = d.mode !== "nowpayments" ? ["bg-amber-50 text-amber-800", "现在是模拟支付,不收真钱。要收真钱,先在服务器配置 NOWPayments 密钥并切换支付方式"]
    : !d.ready ? ["bg-red-50 text-red-800", "NOWPayments 密钥没有配置齐,用户现在不能充值"]
    : d.sandbox ? ["bg-red-50 text-red-800", "现在连的是 NOWPayments 测试网:测试币不值钱,但会加真积分。正式收款前要关掉测试网"]
    : ["bg-emerald-50 text-emerald-800", "NOWPayments 密钥已配置,正式收款"];

  return (
    <div className="max-w-3xl space-y-4 text-sm">
      <PageTitle title="收款设置" sub="用户付的 USDT / USDC 最终打到这里填的地址。只有超级管理员可以修改,每次修改都会记到操作日志" />
      <p className={`rounded-lg p-3 ${state[0]}`}>{state[1]}</p>
      <form className="panel space-y-4 p-4" onSubmit={save}>
        {(["trc20", "bep20"] as const).map((n) => (
          <label key={n} className="block space-y-1">
            <span className="font-semibold">{NET[n].label}</span>
            <input className="field w-full font-mono" value={f[n]} placeholder={NET[n].ph} disabled={!canEdit} autoComplete="off" spellCheck={false} onChange={(e) => setF({ ...f, [n]: e.target.value.trim() })} />
            <span className="block text-xs text-gray-500">{NET[n].hint}。留空 = 不收这条链</span>
          </label>
        ))}
        <fieldset className="space-y-2">
          <legend className="font-semibold">给用户选的币种</legend>
          {d.options.map((o) => (
            <label key={o.key} className="flex items-center gap-2">
              <input type="checkbox" checked={!!f.coins[o.key]} disabled={!canEdit} onChange={(e) => setF({ ...f, coins: { ...f.coins, [o.key]: e.target.checked } })} />
              {o.coin} · {o.network}{f.coins[o.key] && !f[o.address] && <span className="text-amber-700">还没填地址,用户看不到这一项</span>}
            </label>
          ))}
        </fieldset>
        <p className="rounded-lg bg-amber-50 p-3 text-amber-800">链上转账没法撤回。保存前请把地址的开头和结尾各 6 位,和你的钱包再对一遍。</p>
        {canEdit && (
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1"><span className="block">再输一次你的登录密码</span>
              <input className="field max-w-64" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
            <button className="btn-dark" disabled={busy || !password}>保存收款设置</button>
          </div>
        )}
        {msg && <p className={msg.ok ? "text-emerald-700" : "text-red-700"} role="status">{msg.text}</p>}
      </form>
      {canEdit && d.ready && (
        <div className="panel space-y-2 p-4">
          <h2 className="font-semibold">检查 NOWPayments 连接</h2>
          <p className="text-gray-500">看看你的 NOWPayments 账户里开通了哪些币、每笔最低多少美元。不会产生付款。</p>
          <button className="btn-line" disabled={busy} onClick={test}>检查连接</button>
          {check && <ul className="space-y-1">{check.map((c) => {
            const o = d.options.find((x) => x.key === c.key);
            return <li key={c.key}>{o?.coin} · {o?.network}:{c.enabled ? `已开通${c.minUsd === null ? "" : `,每笔最低约 $${c.minUsd.toFixed(2)}`}` : "没有开通,请到 NOWPayments 后台的币种设置里打开"}</li>;
          })}</ul>}
        </div>
      )}
    </div>
  );
}
