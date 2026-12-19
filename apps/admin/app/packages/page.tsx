"use client";
import { useEffect, useState } from "react";
import { api, errText, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

const TIER_CN: Record<string, string> = { silver: "白银", gold: "黄金", diamond: "钻石" };
export default function Packages() {
  const [list, setList] = useState<any[]>([]);
  const [edit, setEdit] = useState<any | null>(null);
  const [err, setErr] = useState("");
  const load = () => api("/packages").then((r) => setList(r.packages));
  useEffect(() => { load(); }, []);
  async function save() {
    setErr("");
    try {
      const body = { name: edit.name, priceUsdCents: Math.round(Number(edit.priceUsd) * 100), credits: Number(edit.credits), bonusCredits: Number(edit.bonusCredits), starsPrice: Number(edit.starsPrice), isActive: edit.isActive, sort: Number(edit.sort), tierGrant: edit.tierGrant || null, tierDays: Number(edit.tierDays || 0) };
      await api(edit.id ? `/packages/${edit.id}` : "/packages", { method: edit.id ? "PUT" : "POST", body });
      setEdit(null); load();
    } catch (e) { setErr(errText(e)); }
  }
  return (
    <div>
      <PageTitle title="积分包" sub="20 积分 = 1 美元为基准;赠送部分记为赠送积分;设为会员卡的包购买后获得画布等级(季卡 / 半年卡 / 年卡默认下架,确认价格后上架)" right={<button className="btn-dark" onClick={() => setEdit({ name: "", priceUsd: "", credits: "", bonusCredits: 0, starsPrice: 0, isActive: true, sort: 0, tierGrant: null, tierDays: 0 })}>+ 新建</button>} />
      <div className="panel">
        <table className="w-full"><thead><tr>{["名称", "价格", "积分", "赠送", "会员卡", "Telegram Stars", "状态", ""].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{list.map((p) => (
            <tr key={p.id} className="border-t border-gray-50">
              <td className="td">{p.name}</td><td className="td">{usd(p.priceUsdCents)}</td><td className="td">{p.credits}</td><td className="td">{p.bonusCredits}</td>
              <td className="td">{p.tierGrant ? `${TIER_CN[p.tierGrant]} ${p.tierDays} 天` : "—"}</td>
              <td className="td">{p.starsPrice || "—"} ⭐</td><td className="td">{p.isActive ? "上架" : "下架"}</td>
              <td className="td"><button className="btn-line" onClick={() => setEdit({ ...p, priceUsd: p.priceUsdCents / 100 })}>编辑</button></td>
            </tr>))}</tbody></table>
      </div>
      {edit && (
        <div className="panel mt-4 grid max-w-2xl grid-cols-3 gap-2 p-4 text-sm">
          <label>名称<input className="field" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          <label>价格(美元)<input className="field" value={edit.priceUsd} onChange={(e) => setEdit({ ...edit, priceUsd: e.target.value })} /></label>
          <label>积分<input className="field" value={edit.credits} onChange={(e) => setEdit({ ...edit, credits: e.target.value })} /></label>
          <label>赠送积分<input className="field" value={edit.bonusCredits} onChange={(e) => setEdit({ ...edit, bonusCredits: e.target.value })} /></label>
          <label>Stars 价格(0=不在 TG 销售)<input className="field" value={edit.starsPrice} onChange={(e) => setEdit({ ...edit, starsPrice: e.target.value })} /></label>
          <label>排序<input className="field" value={edit.sort} onChange={(e) => setEdit({ ...edit, sort: e.target.value })} /></label>
          <label>会员卡:获得画布等级<select className="field" value={edit.tierGrant ?? ""} onChange={(e) => setEdit({ ...edit, tierGrant: e.target.value || null })}><option value="">不是会员卡</option>{Object.entries(TIER_CN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>会员有效天数<input className="field" value={edit.tierDays ?? 0} onChange={(e) => setEdit({ ...edit, tierDays: e.target.value })} /></label>
          <label className="col-span-3 flex items-center gap-2"><input type="checkbox" checked={edit.isActive} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} />上架</label>
          {err && <p className="col-span-3 text-rose-600">{err}</p>}
          <div className="col-span-3 flex gap-2"><button className="btn-dark" onClick={save}>保存</button><button className="btn-line" onClick={() => setEdit(null)}>取消</button></div>
        </div>
      )}
    </div>
  );
}
