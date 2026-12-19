"use client";
import { useEffect, useState } from "react";
import { api, errText, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

export default function AttuneSettings() {
  const [s, setS] = useState<any>(null);
  const [tiers, setTiers] = useState<any[]>([]);
  const [perUsd, setPerUsd] = useState(20);
  const [msg, setMsg] = useState("");
  useEffect(() => { api("/settings").then((r) => { setS(r.settings.attune); setTiers(r.settings.canvas.tiers); setPerUsd(r.settings.credits.perUsd); }); }, []);
  if (!s) return null;
  const set = (k: string, v: any) => setS({ ...s, [k]: v });
  const n = (k: string, label: string, step = 1) => <label className="text-sm">{label}<input className="field" type="number" step={step} value={s[k]} onChange={(e) => set(k, Number(e.target.value))} /></label>;
  const unit = Math.ceil(((s.pricePerHourUsdCents / 100) * perUsd * s.billingUnitMinutes) / 60);
  const coinUsd = (s.coinCreditValue / perUsd) * 100;
  const wd = (net: string, k: string, v: number) => set("coinWithdraw", { ...s.coinWithdraw, [net]: { ...s.coinWithdraw[net], [k]: v } });
  async function save() {
    setMsg("");
    try { await api("/settings/attune", { method: "PUT", body: { value: s } }); setMsg("✅ 已保存"); } catch (e) { setMsg(errText(e)); }
  }
  return (
    <div className="max-w-4xl space-y-4 text-sm">
      <PageTitle title="知音 Attune 设置" sub="所有规则都会显示在前台的收费说明里。修改记录在操作日志。" />
      <div className="panel space-y-3 p-4">
        <label className="flex items-center gap-2"><input type="checkbox" checked={s.enabled} onChange={(e) => set("enabled", e.target.checked)} />开启知音 Attune 板块(关闭后所有直播停止,前台隐藏)</label>
        <div className="grid grid-cols-3 gap-3">
          <label>可创建主播的最低等级<select className="field" value={s.creatorMinTier} onChange={(e) => set("creatorMinTier", e.target.value)}>{tiers.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></label>
          {n("maxHostsPerUser", "每个账号默认可开通数量")}
          {n("creationFeeCredits", "开通一个主播收取积分(0=免费)")}
        </div>
      </div>
      <div className="panel space-y-3 p-4">
        <h2 className="font-semibold">开播计费</h2>
        <div className="grid grid-cols-4 gap-3">
          <label>每小时价格 $<input className="field" type="number" step="0.5" value={s.pricePerHourUsdCents / 100} onChange={(e) => set("pricePerHourUsdCents", Math.round(Number(e.target.value) * 100))} /></label>
          {n("billingUnitMinutes", "最低计费单位(分钟)")}
          <div className="text-xs text-gray-500">积分 / 美元:{perUsd}(在积分规则中心修改)</div>
          {n("lowBalanceWarnUnits", "剩余几个单位时提醒")}
        </div>
        <p className="rounded bg-gray-50 p-2">= 每小时 {Math.round((s.pricePerHourUsdCents / 100) * perUsd)} 积分;每 {s.billingUnitMinutes} 分钟扣 {unit} 积分;开播即扣第一个单位,不足一个单位按一个单位计。</p>
        {n("maxConcurrentUserLive", "同时在线的用户主播上限")}
      </div>
      <div className="panel space-y-3 p-4">
        <h2 className="font-semibold">打赏与 coin</h2>
        <label className="flex items-center gap-2"><input type="checkbox" checked={s.giftsPurchasedOnly} onChange={(e) => set("giftsPurchasedOnly", e.target.checked)} />打赏只能用购买积分(建议开启:关闭后赠送积分也能变成可提现 coin)</label>
        <div className="grid grid-cols-3 gap-3">
          {n("platformFeePct", "平台服务费 %")}
          {n("coinCreditValue", "1 coin = 多少积分", 0.05)}
          {n("coinFreezeDays", "coin 冻结天数")}
        </div>
        <p className="rounded bg-gray-50 p-2">例:粉丝打赏 100 积分(约 {usd(500)})→ 平台收 {s.platformFeePct} 积分 → 主播得 {Math.round((100 * (100 - s.platformFeePct)) / 100 / s.coinCreditValue)} coin ≈ {usd(Math.round(((100 * (100 - s.platformFeePct)) / 100 / s.coinCreditValue) * coinUsd))}。1 coin ≈ ${(coinUsd / 100).toFixed(4)}。不能打赏自己的主播。</p>
        <table className="w-full"><thead><tr><th className="th">提现网络</th><th className="th">最低金额 $</th><th className="th">每笔手续费 $</th></tr></thead>
          <tbody>{(["bep20", "trc20"] as const).map((k) => (
            <tr key={k}><td className="td">USDT {k.toUpperCase()}</td>
              <td className="td"><input className="field w-28" type="number" value={s.coinWithdraw[k].minUsdCents / 100} onChange={(e) => wd(k, "minUsdCents", Math.round(Number(e.target.value) * 100))} /></td>
              <td className="td"><input className="field w-28" type="number" step="0.1" value={s.coinWithdraw[k].feeUsdCents / 100} onChange={(e) => wd(k, "feeUsdCents", Math.round(Number(e.target.value) * 100))} /></td></tr>
          ))}</tbody></table>
      </div>
      <div className="panel space-y-3 p-4">
        <h2 className="font-semibold">互动与内容</h2>
        <div className="grid grid-cols-3 gap-3">
          {n("questionPriceCredits", "观众每条发言收取积分(0=免费)")}
          {n("userMsgCooldownSec", "观众发言间隔(秒)")}
          {n("maxReplyChars", "主播回复最长字数")}
          {n("userScriptMaxLines", "用户主播口播最多句数")}
          {n("userKnowledgeMaxChars", "用户主播知识库最多字数")}
        </div>
      </div>
      <div className="flex items-center gap-3"><button className="btn-dark" onClick={save}>保存</button><span>{msg}</span></div>
    </div>
  );
}
