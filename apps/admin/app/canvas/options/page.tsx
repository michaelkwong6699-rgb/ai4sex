"use client";
import { useEffect, useState } from "react";
import { api, errText } from "@/lib/api";
import { PageTitle } from "@/components/Layout";
import { I18nFields } from "@/components/I18nFields";

const CATS: Record<string, string> = {
  gender: "性别", age: "年龄(18+)", ethnicity: "种族", skin: "肤色", hair_style: "发型", hair_color: "发色", face: "脸型", body: "身材",
  outfit: "服装", era: "时代", scene: "场景", action_single: "单人动作", action_group: "多人动作",
};
const TIERS: Record<string, string> = { free: "免费", standard: "标准", silver: "白银", gold: "黄金", diamond: "钻石" };

export default function CanvasOptions() {
  const [list, setList] = useState<any[]>([]);
  const [cat, setCat] = useState("gender");
  const [edit, setEdit] = useState<any | null>(null);
  const [err, setErr] = useState("");
  const load = () => api("/canvas/options").then((r) => setList(r.options));
  useEffect(() => { load(); }, []);
  const ethnicities = list.filter((o) => o.category === "ethnicity");
  async function save() {
    setErr("");
    try {
      const { id, ...b } = edit;
      await api(id ? `/canvas/options/${id}` : "/canvas/options", { method: id ? "PUT" : "POST", body: { ...b, sort: Number(b.sort) } });
      setEdit(null); load();
    } catch (e) { setErr(errText(e)); }
  }
  const rows = list.filter((o) => o.category === cat);
  return (
    <div>
      <PageTitle title="画布选项库" sub="用户在画布上看到的所有选择题。新增 / 修改 / 下架无需发版;提示词用英文,系统会自动加上「成年人(18+)」" right={<button className="btn-dark" onClick={() => setEdit({ category: cat, key: "", labels: {}, prompt: "", minTier: "free", ethnicities: [], sort: rows.length, isActive: true })}>+ 新增选项</button>} />
      <div className="mb-3 flex flex-wrap gap-1">{Object.entries(CATS).map(([k, v]) => <button key={k} onClick={() => setCat(k)} className={cat === k ? "btn-dark" : "btn-line"}>{v} <span className="text-xs opacity-60">{list.filter((o) => o.category === k).length}</span></button>)}</div>
      <div className="panel overflow-x-auto">
        <table className="w-full"><thead><tr>{["排序", "标识", "中文 / 英文", "提示词", "解锁等级", ...(cat === "era" ? ["适用种族"] : []), "状态", ""].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{rows.map((o) => (
            <tr key={o.id} className="border-t border-gray-50">
              <td className="td">{o.sort}</td><td className="td font-mono text-xs">{o.key}</td>
              <td className="td">{o.labels["zh-CN"]} <span className="text-gray-400">/ {o.labels.en}</span></td>
              <td className="td max-w-xs text-xs text-gray-600">{o.prompt}</td>
              <td className="td">{o.minTier === "free" ? "—" : TIERS[o.minTier] ?? o.minTier}</td>
              {cat === "era" && <td className="td text-xs">{o.ethnicities.length ? o.ethnicities.join(", ") : "全部"}</td>}
              <td className="td">{o.isActive ? "上架" : <span className="text-gray-400">下架</span>}</td>
              <td className="td"><button className="btn-line" onClick={() => setEdit({ ...o })}>编辑</button></td>
            </tr>))}</tbody></table>
      </div>
      {edit && (
        <div className="fixed inset-0 z-30 flex justify-end bg-black/30">
          <div className="h-full w-full max-w-xl space-y-3 overflow-y-auto bg-white p-6 text-sm">
            <h2 className="text-lg font-bold">{edit.id ? "编辑选项" : "新增选项"} · {CATS[edit.category]}</h2>
            <div className="grid grid-cols-3 gap-2">
              <label>标识(英文小写)<input className="field" value={edit.key} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, key: e.target.value })} /></label>
              <label>排序<input className="field" type="number" value={edit.sort} onChange={(e) => setEdit({ ...edit, sort: e.target.value })} /></label>
              <label>解锁等级<select className="field" value={edit.minTier} onChange={(e) => setEdit({ ...edit, minTier: e.target.value })}>{Object.entries(TIERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            </div>
            <I18nFields label="显示名称" value={edit.labels} onChange={(v) => setEdit({ ...edit, labels: v })} />
            <label className="block">提示词片段(英文)<textarea className="field h-20" value={edit.prompt} onChange={(e) => setEdit({ ...edit, prompt: e.target.value })} /></label>
            {edit.category === "era" && (
              <div><div className="mb-1">适用种族(不选 = 全部)</div>
                <div className="flex flex-wrap gap-3">{ethnicities.map((e) => (
                  <label key={e.key} className="flex items-center gap-1"><input type="checkbox" checked={edit.ethnicities.includes(e.key)} onChange={() => setEdit({ ...edit, ethnicities: edit.ethnicities.includes(e.key) ? edit.ethnicities.filter((x: string) => x !== e.key) : [...edit.ethnicities, e.key] })} />{e.labels["zh-CN"]}</label>
                ))}</div></div>
            )}
            <label className="flex items-center gap-2"><input type="checkbox" checked={edit.isActive} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} />上架</label>
            {err && <p className="text-rose-600">{err}</p>}
            <div className="flex gap-2"><button className="btn-dark" onClick={save}>保存</button><button className="btn-line" onClick={() => setEdit(null)}>取消</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
