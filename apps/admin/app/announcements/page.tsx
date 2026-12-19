"use client";
import { useEffect, useState } from "react";
import { api, dt, errText, LOCALES, LOCALE_LABEL } from "@/lib/api";
import { PageTitle } from "@/components/Layout";
import { I18nFields } from "@/components/I18nFields";

const TYPES: Record<string, string> = { maintenance: "系统维护", event: "活动", feature: "新功能", policy: "规则/条款更新" };
const PLACES: Record<string, string> = { web_banner: "网站顶部横条", web_popup: "网站弹窗", web_inbox: "网站通知中心", telegram: "Telegram 推送" };
const EMPTY = { type: "event", title: {}, body: {}, placements: ["web_banner"], audience: { locales: [], countries: [], segment: "all" }, requireAck: false, pinned: false, startsAt: "", endsAt: "" };
const toLocalInput = (s?: string | null) => (s ? new Date(s).toISOString().slice(0, 16) : "");

export default function Announcements() {
  const [list, setList] = useState<any[]>([]);
  const [edit, setEdit] = useState<any | null>(null);
  const [err, setErr] = useState("");
  const load = () => api("/announcements").then((r) => setList(r.announcements));
  useEffect(() => { load(); }, []);
  const status = (a: any) => { const now = Date.now(); if (a.endsAt && new Date(a.endsAt).getTime() < now) return "已结束"; if (new Date(a.startsAt).getTime() > now) return "未开始"; return "展示中"; };

  async function save() {
    setErr("");
    try {
      const { id, ackCount, createdAt, createdBy, telegramSentAt, telegramSentCount, ...b } = edit;
      const body = { ...b, startsAt: b.startsAt ? new Date(b.startsAt).toISOString() : null, endsAt: b.endsAt ? new Date(b.endsAt).toISOString() : null,
        audience: { ...b.audience, countries: (b.audience.countries ?? []).filter(Boolean) } };
      if (body.placements.includes("telegram") && !id && !confirm("将推送给所有符合条件的 Telegram 用户(约 30 秒内开始),确认?")) return;
      await api(id ? `/announcements/${id}` : "/announcements", { method: id ? "PUT" : "POST", body });
      setEdit(null); load();
    } catch (e) { setErr(errText(e)); }
  }
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  return (
    <div>
      <PageTitle title="公告管理" sub="同时管理独立站与 Telegram:选择展示位置、投放语言/地区/用户层、定时上下线;规则更新可要求用户点击同意" right={<button className="btn-dark" onClick={() => setEdit(structuredClone(EMPTY))}>+ 新建公告</button>} />
      <div className="panel overflow-x-auto">
        <table className="w-full"><thead><tr>{["标题", "类型", "位置", "时间", "状态", "数据", ""].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{list.map((a) => (
            <tr key={a.id} className="border-t border-gray-50">
              <td className="td">{a.pinned && "📌 "}{a.title["zh-CN"] ?? a.title.en ?? Object.values(a.title)[0]}</td>
              <td className="td">{TYPES[a.type]}</td>
              <td className="td text-xs">{a.placements.map((p: string) => PLACES[p]).join("、")}</td>
              <td className="td text-xs">{dt(a.startsAt)}<br />→ {a.endsAt ? dt(a.endsAt) : "不限"}</td>
              <td className="td">{status(a)}</td>
              <td className="td text-xs">{a.requireAck ? `同意 ${a.ackCount}` : ""}{a.telegramSentAt ? ` TG 已推送 ${a.telegramSentCount}` : ""}</td>
              <td className="td whitespace-nowrap">
                <button className="btn-line me-1" onClick={() => setEdit({ ...a, startsAt: toLocalInput(a.startsAt), endsAt: toLocalInput(a.endsAt), audience: { locales: [], countries: [], segment: "all", ...a.audience } })}>编辑</button>
                {status(a) === "展示中" && <button className="btn-line" onClick={async () => { await api(`/announcements/${a.id}/end`, { body: {} }); load(); }}>下线</button>}
              </td>
            </tr>))}</tbody></table>
      </div>
      {edit && (
        <div className="fixed inset-0 z-30 flex justify-end bg-black/30">
          <div className="h-full w-full max-w-2xl space-y-4 overflow-y-auto bg-white p-6 text-sm">
            <h2 className="text-lg font-bold">{edit.id ? "编辑公告" : "新建公告"}</h2>
            <div className="flex gap-2">{Object.entries(TYPES).map(([k, v]) => <button key={k} type="button" onClick={() => setEdit({ ...edit, type: k })} className={edit.type === k ? "btn-dark" : "btn-line"}>{v}</button>)}</div>
            <I18nFields label="标题" value={edit.title} onChange={(v) => setEdit({ ...edit, title: v })} />
            <I18nFields label="正文" value={edit.body} onChange={(v) => setEdit({ ...edit, body: v })} multiline />
            <div><div className="mb-1 font-medium">展示位置</div>
              <div className="flex flex-wrap gap-3">{Object.entries(PLACES).map(([k, v]) => (
                <label key={k} className="flex items-center gap-1"><input type="checkbox" checked={edit.placements.includes(k)} onChange={() => setEdit({ ...edit, placements: toggle(edit.placements, k) })} />{v}</label>))}</div>
              {edit.telegramSentAt && <p className="mt-1 text-xs text-gray-500">Telegram 已于 {dt(edit.telegramSentAt)} 推送,不会重复推送。</p>}
            </div>
            <div><div className="mb-1 font-medium">投放语言(不选 = 全部)</div>
              <div className="flex flex-wrap gap-3">{LOCALES.map((l) => (
                <label key={l} className="flex items-center gap-1"><input type="checkbox" checked={edit.audience.locales?.includes(l)} onChange={() => setEdit({ ...edit, audience: { ...edit.audience, locales: toggle(edit.audience.locales ?? [], l) } })} />{LOCALE_LABEL[l]}</label>))}</div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label>投放国家/地区代码(逗号分隔,空 = 全部)<input className="field" value={(edit.audience.countries ?? []).join(",")} onChange={(e) => setEdit({ ...edit, audience: { ...edit.audience, countries: e.target.value.toUpperCase().split(",").map((s) => s.trim()) } })} placeholder="如 HK,TW,MY" /></label>
              <label>用户层<select className="field" value={edit.audience.segment ?? "all"} onChange={(e) => setEdit({ ...edit, audience: { ...edit.audience, segment: e.target.value } })}><option value="all">全部</option><option value="free">未付费用户</option><option value="paying">付费用户</option></select></label>
              <label>开始时间(空 = 立即)<input type="datetime-local" className="field" value={edit.startsAt ?? ""} onChange={(e) => setEdit({ ...edit, startsAt: e.target.value })} /></label>
              <label>结束时间(空 = 不限)<input type="datetime-local" className="field" value={edit.endsAt ?? ""} onChange={(e) => setEdit({ ...edit, endsAt: e.target.value })} /></label>
            </div>
            <label className="flex items-center gap-2"><input type="checkbox" checked={edit.pinned} onChange={(e) => setEdit({ ...edit, pinned: e.target.checked })} />置顶</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={edit.requireAck} onChange={(e) => setEdit({ ...edit, requireAck: e.target.checked })} />弹窗必须点击"我同意"才能关闭(用于规则/条款更新)</label>
            {err && <p className="text-rose-600">{err}</p>}
            <div className="flex gap-2"><button className="btn-dark" onClick={save}>保存</button><button className="btn-line" onClick={() => setEdit(null)}>取消</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
