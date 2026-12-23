"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, errText, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

// 会员所有用到积分的地方,集中在这一页查看和修改
type Unit = "credits" | "pct" | "days" | "usd" | "x" | "bool" | "minutes" | "credit_value";
interface Row { label: string; note?: string; key: string; path: string[]; unit: Unit; step?: number }
const GROUPS: { title: string; rows: Row[] }[] = [
  { title: "基础换算", rows: [
    { label: "积分 / 美元", note: "推广积分奖励折算、佣金转积分、直播开播费、coin 价值都以此为准(积分包的积分数在「积分包」单独设置)", key: "credits", path: ["perUsd"], unit: "credits" },
  ] },
  { title: "免费与赠送积分", rows: [
    { label: "注册赠送(邮箱验证后发)", key: "signup_bonus", path: ["credits"], unit: "credits" },
    { label: "注册赠送 · 有效期", key: "signup_bonus", path: ["validDays"], unit: "days" },
    { label: "积分包加送部分 · 有效期", note: "每个积分包加送多少在「积分包」里设置", key: "payments", path: ["package_bonus_valid_days"], unit: "days" },
    { label: "被邀请人首充加送", key: "affiliate", path: ["inviteeFirstTopupBonusPct"], unit: "pct" },
    { label: "被邀请人首充加送 · 有效期", key: "credits", path: ["inviteeBonusValidDays"], unit: "days" },
    { label: "推广:未达一级资格的邀请人获得积分", note: "按好友充值积分的百分比", key: "affiliate", path: ["unqualifiedCreditPct"], unit: "pct", step: 0.5 },
    { label: "推广 B 方案:二级积分奖励", key: "affiliate", path: ["bL2CreditPct"], unit: "pct", step: 0.5 },
    { label: "推广 B 方案:三级积分奖励", key: "affiliate", path: ["bL3CreditPct"], unit: "pct", step: 0.5 },
    { label: "推广积分奖励 · 有效期", key: "credits", path: ["affiliateCreditValidDays"], unit: "days" },
    { label: "佣金转积分 · 加送", key: "affiliate", path: ["convertBonusPct"], unit: "pct" },
    { label: "佣金转积分加送部分 · 有效期", key: "credits", path: ["convertBonusValidDays"], unit: "days" },
    { label: "后台人工赠送积分 · 有效期", key: "credits", path: ["adminGrantValidDays"], unit: "days" },
  ] },
  { title: "聊天", rows: [
    { label: "文字聊天 / 条", key: "prices", path: ["chat_message"], unit: "credits" },
    { label: "用户发语音 / 条(语音识别)", note: "另外照常收文字聊天费;听不懂的语言自动退还", key: "companion_media", path: ["voice", "inputCredits"], unit: "credits" },
    { label: "角色语音回复 / 次", note: "用户打开「语音回复」或发语音时;合成失败自动退还", key: "companion_media", path: ["voice", "replyCredits"], unit: "credits" },
  ] },
  { title: "角色画布", rows: [
    { label: "单人图片 / 张", key: "canvas", path: ["prices", "singleImage"], unit: "credits" },
    { label: "双人图片 / 张", key: "canvas", path: ["prices", "duoImage"], unit: "credits" },
    { label: "三人倍数(× 双人)", key: "canvas", path: ["prices", "trioMultiplier"], unit: "x", step: 0.1 },
    { label: "多人倍数(× 双人)", key: "canvas", path: ["prices", "groupMultiplier"], unit: "x", step: 0.1 },
    { label: "单人视频 768P / 秒", key: "canvas", path: ["prices", "singleVideoPerSec", "768p"], unit: "credits" },
    { label: "单人视频 2K / 秒", key: "canvas", path: ["prices", "singleVideoPerSec", "2k"], unit: "credits" },
    { label: "双人视频 768P / 秒", key: "canvas", path: ["prices", "duoVideoPerSec", "768p"], unit: "credits" },
    { label: "双人视频 2K / 秒", key: "canvas", path: ["prices", "duoVideoPerSec", "2k"], unit: "credits" },
    { label: "图片设为我的伴侣", key: "canvas", path: ["prices", "companionCreateCredits"], unit: "credits" },
  ] },
  { title: "知音 Attune 数字人直播", rows: [
    { label: "开通一个数字人主播", key: "attune", path: ["creationFeeCredits"], unit: "credits" },
    { label: "开播价格 / 小时", key: "attune", path: ["pricePerHourUsdCents"], unit: "usd" },
    { label: "最低计费单位", key: "attune", path: ["billingUnitMinutes"], unit: "minutes" },
    { label: "观众发言 / 条", key: "attune", path: ["questionPriceCredits"], unit: "credits" },
    { label: "打赏只能用购买积分", note: "关闭后赠送积分也能打赏并变成可提现 coin,有套现风险", key: "attune", path: ["giftsPurchasedOnly"], unit: "bool" },
    { label: "打赏平台服务费", key: "attune", path: ["platformFeePct"], unit: "pct" },
    { label: "1 coin = 多少积分", key: "attune", path: ["coinCreditValue"], unit: "credit_value", step: 0.05 },
  ] },
  { title: "知音 Attune · 语音与数字人视频(用户主播)", rows: [
    { label: "AI 合成语音 / 100 字", note: "只对新增或改过的口播句收费;官方主播不收;回复粉丝的语音含在开播费里", key: "render", path: ["ttsCreditsPer100Chars"], unit: "credits", step: 0.5 },
    { label: "数字人口型视频 / 秒", note: "按语音实际时长计;失败自动退还", key: "render", path: ["videoCreditsPerSec"], unit: "credits", step: 0.5 },
    { label: "允许用户主播选口型视频", key: "render", path: ["allowUserVideo"], unit: "bool" },
  ] },
];
const get = (o: any, p: string[]) => p.reduce((a, k) => a?.[k], o);
const setIn = (o: any, p: string[], v: any): any => (p.length === 1 ? { ...o, [p[0]!]: v } : { ...o, [p[0]!]: setIn(o[p[0]!] ?? {}, p.slice(1), v) });

export default function CreditRules() {
  const [s, setS] = useState<any>(null);
  const [orig, setOrig] = useState<any>(null);
  const [pk, setPk] = useState<any[]>([]);
  const [gifts, setGifts] = useState<any[]>([]);
  const [msg, setMsg] = useState("");
  const [falLive, setFalLive] = useState(false); // 接了 fal:聊天照片用 fal 的模型和价格
  const [own, setOwn] = useState<{ key: string; label: string; credits: number }[]>([]); // 出图上游自带的模型(有就按它们收费)
  const load = () => {
    api("/settings").then((r) => { setS(r.settings); setOrig(r.settings); });
    api("/packages").then((r) => setPk(r.packages));
    api("/attune/libraries").then((r) => setGifts(r.gifts));
  };
  useEffect(() => { load(); api("/companion-media/status").then((r) => { setOwn(r.imageModels ?? []); setFalLive(r.live); }).catch(() => {}); }, []);
  if (!s) return null;
  const perUsd = s.credits.perUsd;
  const cents = (credits: number) => usd(Math.round((credits * 100) / perUsd));
  const changedKeys = Object.keys(s).filter((k) => JSON.stringify(s[k]) !== JSON.stringify(orig[k]));
  async function save() {
    setMsg("");
    try {
      for (const k of changedKeys) await api(`/settings/${k}`, { method: "PUT", body: { value: s[k] } });
      setMsg(`✅ 已保存 ${changedKeys.length} 组设置,立即生效`); load();
    } catch (e) { setMsg(errText(e)); }
  }
  const input = (r: Row) => {
    const v = get(s[r.key], r.path);
    if (r.unit === "bool") return <input type="checkbox" checked={!!v} onChange={(e) => setS({ ...s, [r.key]: setIn(s[r.key], r.path, e.target.checked) })} />;
    const shown = r.unit === "usd" ? v / 100 : v;
    return <input className="field w-28" type="number" step={r.step ?? (r.unit === "usd" ? 0.5 : 1)} value={shown}
      onChange={(e) => { const n = Number(e.target.value); setS({ ...s, [r.key]: setIn(s[r.key], r.path, r.unit === "usd" ? Math.round(n * 100) : n) }); }} />;
  };
  const unitText: Record<Unit, string> = { credits: "积分", pct: "%", days: "天", usd: "美元", x: "倍", bool: "", minutes: "分钟", credit_value: "积分" };
  const hint = (r: Row) => {
    const v = get(s[r.key], r.path);
    if (r.unit === "credits" && r.key !== "credits" && r.key !== "render") return `≈ ${cents(v)}`;
    if (r.label === "开播价格 / 小时") return `= ${Math.round((v / 100) * perUsd)} 积分 / 小时;每 ${s.attune.billingUnitMinutes} 分钟 ${Math.ceil(((v / 100) * perUsd * s.attune.billingUnitMinutes) / 60)} 积分`;
    if (r.unit === "credit_value") return `1 coin ≈ $${(v / perUsd).toFixed(4)}`;
    if (r.label.includes("三人倍数")) return `三人图片 = ${Math.ceil(s.canvas.prices.duoImage * v)} 积分`;
    if (r.label.includes("多人倍数")) return `多人图片 = ${Math.ceil(s.canvas.prices.duoImage * v)} 积分`;
    if (r.key === "credits" && r.path[0] === "perUsd") return `1 积分 ≈ $${(1 / v).toFixed(4)}`;
    if (r.path[0] === "videoCreditsPerSec") return `≈ $${(v / perUsd).toFixed(3)} / 秒(上游参考:OmniHuman 约 $0.14 / 秒,FlashTalk 约 $0.02 / 秒)`;
    if (r.path[0] === "ttsCreditsPer100Chars") return `≈ $${(v / perUsd).toFixed(3)} / 100 字(上游参考:MiniMax 语音约 $0.01 / 100 字)`;
    return "";
  };
  return (
    <div className="max-w-5xl space-y-4 text-sm">
      <PageTitle title="💎 积分规则中心" sub="会员所有赚取、获赠、消耗积分的地方都在这里。改完点底部保存,立即生效,修改记录在操作日志。"
        right={<span className={changedKeys.length ? "text-amber-700" : "text-gray-400"}>{changedKeys.length ? `${changedKeys.length} 组有未保存修改` : "无修改"}</span>} />
      {GROUPS.map((g) => (
        <div key={g.title} className="panel overflow-x-auto">
          <h2 className="px-4 pt-3 font-semibold">{g.title}</h2>
          <table className="w-full"><tbody>{g.rows.map((r) => (
            <tr key={r.label} className="border-t border-gray-50">
              <td className="td w-72">{r.label}{r.note && <div className="text-xs text-gray-400">{r.note}</div>}</td>
              <td className="td w-56 whitespace-nowrap">{input(r)} <span className="text-gray-500">{unitText[r.unit]}</span></td>
              <td className="td text-xs text-gray-500">{hint(r)}</td>
            </tr>
          ))}</tbody></table>
        </div>
      ))}
      <div className="panel overflow-x-auto">
        <h2 className="flex items-center justify-between px-4 pt-3 font-semibold">积分包与会员卡 <Link className="btn-line" href="/packages">去修改</Link></h2>
        <table className="w-full"><thead><tr>{["名称", "价格", "积分", "加送", "会员卡", "状态"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{pk.map((p) => (<tr key={p.id} className="border-t border-gray-50"><td className="td">{p.name}</td><td className="td">{usd(p.priceUsdCents)}</td><td className="td">{p.credits}</td><td className="td">{p.bonusCredits}</td><td className="td">{p.tierGrant ? `${p.tierGrant} ${p.tierDays} 天` : "—"}</td><td className="td">{p.isActive ? "上架" : "下架"}</td></tr>))}</tbody></table>
      </div>
      <div className="panel overflow-x-auto">
        <h2 className="flex items-center justify-between px-4 pt-3 font-semibold">聊天照片与视频(按模型定价) <Link className="btn-line" href="/companion-media">去修改</Link></h2>
        {own.length > 0 && <p className="mx-4 my-2 rounded bg-amber-50 p-2 text-xs text-amber-900">现在画布图片按模型收:{own.map((m) => `${m.label} ${m.credits} 积分`).join(" → ")}(上游成本 × 3)。上面的画布图片价和倍数暂不生效;没接 fal 时,聊天照片也按这个收。</p>}
        <table className="w-full"><thead><tr>{["类型", "模型", "价格", "约合", "状态"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>
            {!falLive && own.map((m) => (<tr key={`o${m.key}`} className="border-t border-gray-50"><td className="td">📸 照片</td><td className="td">{m.label}</td><td className="td">{m.credits} 积分 / 张</td><td className="td">{cents(m.credits)}</td><td className="td">开启</td></tr>))}
            {(falLive || !own.length) && s.companion_media.imageModels.map((m: any) => (<tr key={`i${m.key}`} className="border-t border-gray-50"><td className="td">📸 照片</td><td className="td">{m.label}</td><td className="td">{m.credits} 积分 / 张</td><td className="td">{cents(m.credits)}</td><td className="td">{m.enabled ? "开启" : "关闭"}</td></tr>))}
            {s.companion_media.videoModels.map((m: any) => (<tr key={`v${m.key}`} className="border-t border-gray-50"><td className="td">🎬 视频</td><td className="td">{m.label}(最长 {m.maxSeconds} 秒)</td><td className="td">{m.creditsPerSec} 积分 / 秒</td><td className="td">{cents(m.creditsPerSec)} / 秒</td><td className="td">{m.enabled ? "开启" : "关闭"}</td></tr>))}
          </tbody></table>
        <p className="px-4 pb-3 text-xs text-gray-500">视频单次时长上限按会员等级:{s.canvas.tiers.map((t: any) => `${t.label} ${t.maxSeconds} 秒`).join(" · ")}(在「画布 · 价格与等级」修改)</p>
      </div>
      <div className="panel">
        <h2 className="flex items-center justify-between px-4 pt-3 font-semibold">直播礼物价格 <Link className="btn-line" href="/attune/library">去修改</Link></h2>
        <div className="flex flex-wrap gap-3 p-4">{gifts.map((g) => <span key={g.id} className={`rounded-lg border px-3 py-1 ${g.isActive ? "" : "opacity-40"}`}>{g.emoji} {g.labels["zh-CN"]} · {g.credits} 积分 ≈ {cents(g.credits)}</span>)}</div>
      </div>
      <div className="panel p-4 text-xs text-gray-500">
        其他相关:推广联盟的现金比例与门槛在「联盟设置」;画布等级与视频时长在「画布 · 价格与等级」;coin 提现最低金额与手续费在「Attune 设置」;音色列表、视频单段上限在「语音与数字人视频」。
      </div>
      <div className="sticky bottom-0 flex items-center gap-3 border-t border-gray-200 bg-[#f6f7f9] py-3">
        <button className="btn-dark" disabled={!changedKeys.length} onClick={save} data-testid="credits-save">保存全部修改</button><span>{msg}</span>
      </div>
    </div>
  );
}
