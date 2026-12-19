"use client";
import { useEffect, useState } from "react";
import { api, errText, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

// 后台以"%"和"美元"显示,保存时换算成万分比 / 美分
const P = (bp: number) => bp / 100;
const BP = (p: string | number) => Math.round(Number(p) * 100);

export default function AffSettings() {
  const [s, setS] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [overrides, setOverrides] = useState("");
  useEffect(() => { api("/settings").then((r) => { setS(r.settings.affiliate); setOverrides(Object.entries(r.settings.affiliate.countryOverrides).map(([k, v]) => `${k}=${v}`).join(",")); }); }, []);
  if (!s) return null;
  const set = (k: string, v: any) => setS({ ...s, [k]: v });
  const maxA = P(s.l1Bp + s.l2Bp + s.l3Bp + Math.max(0, ...s.stars.map((x: any) => x.bp)) + s.peerBp);
  async function save() {
    setMsg("");
    try {
      const countryOverrides = Object.fromEntries(overrides.split(",").map((x) => x.trim()).filter(Boolean).map((x) => { const [c, v] = x.split("="); return [c!.trim().toUpperCase(), (v ?? "").trim()]; }));
      await api("/settings/affiliate", { method: "PUT", body: { value: { ...s, countryOverrides } } });
      setMsg("✅ 已保存,对之后的新充值生效");
    } catch (e) { setMsg(errText(e)); }
  }
  const Pct = ({ k, label }: { k: string; label: string }) => <label className="text-sm">{label}<input className="field" type="number" step="0.1" value={P(s[k])} onChange={(e) => set(k, BP(e.target.value))} /></label>;
  const Num = ({ k, label, step = 1 }: { k: string; label: string; step?: number }) => <label className="text-sm">{label}<input className="field" type="number" step={step} value={s[k]} onChange={(e) => set(k, Number(e.target.value))} /></label>;
  const Usd = ({ k, label }: { k: string; label: string }) => <label className="text-sm">{label}<input className="field" type="number" value={s[k] / 100} onChange={(e) => set(k, Math.round(Number(e.target.value) * 100))} /></label>;

  return (
    <div className="max-w-4xl space-y-4">
      <PageTitle title="联盟设置" sub="只有超级管理员可修改;修改只影响之后的新充值,已产生的佣金不变;每次修改记录在操作日志" />
      <div className="panel space-y-3 p-4">
        <h2 className="font-semibold">方案</h2>
        <div className="flex gap-2">{[["A", "A 方案:三级 + 团队长"], ["B", "B 方案:低风险(一级现金,二三级积分)"], ["off", "关闭"]].map(([k, v]) => (
          <button key={k} className={s.scheme === k ? "btn-dark" : "btn-line"} onClick={() => set("scheme", k)}>{v}</button>))}</div>
        <label className="block text-sm">按地区单独设置(格式 国家代码=A/B/off,逗号分隔,例如 <code>MY=A,IN=B</code>)<input className="field" value={overrides} onChange={(e) => setOverrides(e.target.value)} /></label>
        <p className="text-xs text-gray-500">中国大陆已在系统参数中整体屏蔽;马来西亚默认开启推广联盟。</p>
      </div>
      <div className="panel space-y-3 p-4">
        <h2 className="font-semibold">A 方案比例与资格</h2>
        <div className="grid grid-cols-4 gap-3">
          {Pct({ k: "l1Bp", label: "一级 %" })}{Pct({ k: "l2Bp", label: "二级 %" })}{Pct({ k: "l3Bp", label: "三级 %" })}{Pct({ k: "peerBp", label: "平级奖 %(一代)" })}
          {Usd({ k: "l1MinPaidCents", label: "一级资格:累计充值 $" })}{Usd({ k: "l3MinPaidCents", label: "一至三级 + 团队长:累计充值 $" })}
          {Num({ k: "unqualifiedCreditPct", label: "未达一级:赠送积分 %", step: 0.5 })}{Pct({ k: "capBp", label: "每笔合计上限 %(≤35)" })}
        </div>
        <h3 className="pt-2 text-sm font-semibold">团队长星级(级差发放)</h3>
        <table className="w-full text-sm"><thead><tr><th className="th">星级</th><th className="th">滚动团队业绩 $</th><th className="th">有效直推人数</th><th className="th">级差比例 %</th></tr></thead>
          <tbody>{s.stars.map((st: any, i: number) => (
            <tr key={i}>
              <td className="td">{"★".repeat(st.star)}</td>
              <td className="td"><input className="field" type="number" value={st.teamCents / 100} onChange={(e) => set("stars", s.stars.map((x: any, j: number) => j === i ? { ...x, teamCents: Math.round(Number(e.target.value) * 100) } : x))} /></td>
              <td className="td"><input className="field" type="number" value={st.effectiveDirects} onChange={(e) => set("stars", s.stars.map((x: any, j: number) => j === i ? { ...x, effectiveDirects: Number(e.target.value) } : x))} /></td>
              <td className="td"><input className="field" type="number" step="0.1" value={P(st.bp)} onChange={(e) => set("stars", s.stars.map((x: any, j: number) => j === i ? { ...x, bp: BP(e.target.value) } : x))} /></td>
            </tr>))}</tbody></table>
        <div className="grid grid-cols-3 gap-3">{Num({ k: "teamWindowDays", label: "团队业绩统计天数" })}{Num({ k: "bigLegCapPct", label: "单一下线最多计入 %" })}{Num({ k: "activeWindowDays", label: "活跃判定天数" })}</div>
        <p className={`rounded p-2 text-sm ${maxA > P(s.capBp) ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>
          A 方案理论最高合计:{maxA}%(一级 + 二级 + 三级 + 最高星级 + 平级){maxA > P(s.capBp) ? ` — 超过上限 ${P(s.capBp)}%,系统会自动削减平级 → 团队长 → 三级 …` : " — 在上限内"}
        </p>
      </div>
      <div className="panel space-y-3 p-4">
        <h2 className="font-semibold">B 方案</h2>
        <div className="grid grid-cols-3 gap-3">{Pct({ k: "bL1Bp", label: "一级现金 %" })}{Num({ k: "bL2CreditPct", label: "二级赠送积分 %", step: 0.5 })}{Num({ k: "bL3CreditPct", label: "三级赠送积分 %", step: 0.5 })}</div>
      </div>
      <div className="panel space-y-3 p-4">
        <h2 className="font-semibold">发放与提现</h2>
        <div className="grid grid-cols-3 gap-3">
          {Num({ k: "freezeDays", label: "佣金冻结天数" })}{Num({ k: "inviteeFirstTopupBonusPct", label: "被邀请人首充加送 %" })}{Usd({ k: "withdrawMinCents", label: "最低提现 $" })}
          <label className="text-sm">BEP20 手续费 %<input className="field" type="number" value={s.withdrawFeePct.bep20} onChange={(e) => set("withdrawFeePct", { ...s.withdrawFeePct, bep20: Number(e.target.value) })} /></label>
          <label className="text-sm">TRC20 手续费 %<input className="field" type="number" value={s.withdrawFeePct.trc20} onChange={(e) => set("withdrawFeePct", { ...s.withdrawFeePct, trc20: Number(e.target.value) })} /></label>
          {Num({ k: "addressCooldownHours", label: "改地址后冷却小时" })}
          {Num({ k: "convertBonusPct", label: "转积分加送 %(换算比例见积分规则中心)" })}
          <label className="text-sm">Telegram 渠道计佣系数(0–1,第二期)<input className="field" type="number" step="0.1" value={s.channelFactor.telegram ?? 0} onChange={(e) => set("channelFactor", { ...s.channelFactor, telegram: Number(e.target.value) })} /></label>
        </div>
        <p className="text-xs text-gray-500">最低提现 {usd(s.withdrawMinCents)};提现由财务在"提现审核"中人工打款,T+1。</p>
      </div>
      <div className="sticky bottom-0 flex items-center gap-3 border-t border-gray-200 bg-[#f6f7f9] py-3">
        <button className="btn-dark" onClick={save}>保存联盟设置</button><span className="text-sm">{msg}</span>
      </div>
    </div>
  );
}
