"use client";
import { useEffect, useState } from "react";
import { api, errText, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

export default function CanvasSettings() {
  const [s, setS] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [own, setOwn] = useState<{ key: string; label: string; credits: number }[]>([]); // 出图上游自带的模型(有就按它们收费)
  useEffect(() => { api("/settings").then((r) => setS(r.settings.canvas)); api("/companion-media/status").then((r) => setOwn(r.imageModels ?? [])).catch(() => {}); }, []);
  if (!s) return null;
  const P = s.prices;
  const setP = (k: string, v: any) => setS({ ...s, prices: { ...P, [k]: v } });
  const num = (v: string) => Number(v);
  async function save() {
    setMsg("");
    try { await api("/settings/canvas", { method: "PUT", body: { value: s } }); setMsg("✅ 已保存,立即生效"); } catch (e) { setMsg(errText(e)); }
  }
  const img = (m: number) => Math.ceil(P.duoImage * m);
  const vid = (r: string, m: number) => Math.round(P.duoVideoPerSec[r] * m * 100) / 100;
  return (
    <div className="max-w-4xl space-y-4 text-sm">
      <PageTitle title="画布 · 价格与等级" sub="单人、双人价格直接设置;三人 = 双人 × 三人倍数,多人(4–最多人数)= 双人 × 多人倍数。修改记录在操作日志。" />
      <div className="panel space-y-3 p-4">
        <label className="flex items-center gap-2"><input type="checkbox" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} />开启角色画布</label>
        <div className="grid grid-cols-5 gap-3">
          <label>三人倍数(×双人)<input className="field" type="number" step="0.1" value={P.trioMultiplier} onChange={(e) => setP("trioMultiplier", num(e.target.value))} /></label>
          <label>多人倍数(×双人)<input className="field" type="number" step="0.1" value={P.groupMultiplier} onChange={(e) => setP("groupMultiplier", num(e.target.value))} /></label>
          <label>多人最多人数(4–10)<input className="field" type="number" value={s.maxGroupSize} onChange={(e) => setS({ ...s, maxGroupSize: num(e.target.value) })} /></label>
          <label>设为我的伴侣(积分)<input className="field" type="number" value={P.companionCreateCredits ?? 0} onChange={(e) => setP("companionCreateCredits", num(e.target.value))} /></label>
          <label>视频同时生成数<input className="field" type="number" value={s.videoConcurrency} onChange={(e) => setS({ ...s, videoConcurrency: num(e.target.value) })} /></label>
        </div>
      </div>
      <div className="panel p-4">
        <h2 className="mb-2 font-semibold">价格(积分;20 积分 = $1)</h2>
        {own.length > 0 && <p className="mb-2 rounded bg-amber-50 p-2 text-xs text-amber-900" data-testid="own-models">现在的图片价格按模型收:{own.map((m) => `${m.label} ${m.credits} 积分`).join(" → ")}(上游成本 × 3,按这个顺序,出错自动换下一个)。下面的「图片 / 张」和图片倍数暂不生效,视频价格照常。</p>}
        <table className="w-full"><thead><tr><th className="th"></th><th className="th">单人</th><th className="th">双人</th><th className="th">三人(自动)</th><th className="th">多人(自动)</th></tr></thead>
          <tbody>
            <tr><td className="td">图片 / 张</td>
              <td className="td"><input className="field w-24" type="number" value={P.singleImage} onChange={(e) => setP("singleImage", num(e.target.value))} /></td>
              <td className="td"><input className="field w-24" type="number" value={P.duoImage} onChange={(e) => setP("duoImage", num(e.target.value))} /></td>
              <td className="td text-gray-500">{img(P.trioMultiplier)}</td><td className="td text-gray-500">{img(P.groupMultiplier)}</td></tr>
            {(["768p", "2k"] as const).map((r) => (
              <tr key={r}><td className="td">视频 {r.toUpperCase()} / 秒</td>
                <td className="td"><input className="field w-24" type="number" value={P.singleVideoPerSec[r]} onChange={(e) => setP("singleVideoPerSec", { ...P.singleVideoPerSec, [r]: num(e.target.value) })} /></td>
                <td className="td"><input className="field w-24" type="number" value={P.duoVideoPerSec[r]} onChange={(e) => setP("duoVideoPerSec", { ...P.duoVideoPerSec, [r]: num(e.target.value) })} /></td>
                <td className="td text-gray-500">{vid(r, P.trioMultiplier)}</td><td className="td text-gray-500">{vid(r, P.groupMultiplier)}</td></tr>
            ))}
          </tbody></table>
        <p className="mt-2 text-xs text-gray-500">例:双人 10 秒 768P 视频 = {Math.ceil(P.duoVideoPerSec["768p"] * 10)} 积分(约 {usd(Math.ceil(P.duoVideoPerSec["768p"] * 10) * 5)});多人同样时长 = {Math.ceil(P.duoVideoPerSec["768p"] * 10 * P.groupMultiplier)} 积分。</p>
      </div>
      <div className="panel p-4">
        <h2 className="mb-2 font-semibold">等级与视频时长</h2>
        <p className="mb-2 text-xs text-gray-500">等级 = 按累计充值自动获得,或购买会员卡获得(在"积分包"里把某个包设为会员卡),两者取高。</p>
        <table className="w-full"><thead><tr><th className="th">等级</th><th className="th">累计充值达到 $</th><th className="th">视频最长(秒)</th></tr></thead>
          <tbody>{s.tiers.map((t: any, i: number) => (
            <tr key={t.key}><td className="td">{t.label}</td>
              <td className="td"><input className="field w-28" type="number" value={t.minPaidCents / 100} disabled={i === 0} onChange={(e) => setS({ ...s, tiers: s.tiers.map((x: any, j: number) => j === i ? { ...x, minPaidCents: Math.round(num(e.target.value) * 100) } : x) })} /></td>
              <td className="td"><input className="field w-24" type="number" value={t.maxSeconds} onChange={(e) => setS({ ...s, tiers: s.tiers.map((x: any, j: number) => j === i ? { ...x, maxSeconds: num(e.target.value) } : x) })} /></td></tr>
          ))}</tbody></table>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <label>可选时长(秒,逗号分隔)<input className="field" value={s.durations.join(",")} onChange={(e) => setS({ ...s, durations: e.target.value.split(",").map((x) => Number(x.trim())).filter((x) => x > 0) })} /></label>
          <label>2K 清晰度最低等级<select className="field" value={s.resolution2kMinTier} onChange={(e) => setS({ ...s, resolution2kMinTier: e.target.value })}>{s.tiers.map((t: any) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></label>
        </div>
        <p className="mt-2 text-xs text-gray-500">"钻石"等级额外解锁选项库里标为"钻石"的选项(全套画布)。</p>
      </div>
      <div className="flex items-center gap-3"><button className="btn-dark" onClick={save}>保存</button><span>{msg}</span></div>
    </div>
  );
}
