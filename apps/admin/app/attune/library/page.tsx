"use client";
import { useEffect, useState } from "react";
import { api, errText } from "@/lib/api";
import { PageTitle } from "@/components/Layout";
import { I18nFields } from "@/components/I18nFields";

const ANIMS: Record<string, string> = { idle: "待机呼吸", wave: "挥手摆动", nod: "点头", laugh: "大笑抖动", dance: "跳舞弹跳", heart: "心跳放大", sway: "左右摇摆" };
const GIFT_ANIM: Record<string, string> = { pop: "弹出", rain: "下落", fullscreen: "全屏" };
export default function Library() {
  const [lib, setLib] = useState<any>(null);
  const [tab, setTab] = useState<"actions" | "scenes" | "gifts">("actions");
  const [edit, setEdit] = useState<any | null>(null);
  const [err, setErr] = useState("");
  const load = () => api("/attune/libraries").then(setLib);
  useEffect(() => { load(); }, []);
  if (!lib) return null;
  async function save() {
    setErr("");
    try {
      if (tab === "actions") await api(`/attune/actions/${edit.key}`, { method: "PUT", body: { labels: edit.labels, anim: edit.anim, videoUrl: edit.videoUrl || null, isActive: edit.isActive, sort: Number(edit.sort) } });
      if (tab === "scenes") await api(`/attune/scenes/${edit.key}`, { method: "PUT", body: { labels: edit.labels, imageUrl: edit.imageUrl, isActive: edit.isActive, sort: Number(edit.sort) } });
      if (tab === "gifts") await api(edit.id ? `/attune/gifts/${edit.id}` : "/attune/gifts", { method: edit.id ? "PUT" : "POST", body: { labels: edit.labels, emoji: edit.emoji, credits: Number(edit.credits), animation: edit.animation, isActive: edit.isActive, sort: Number(edit.sort) } });
      setEdit(null); load();
    } catch (e) { setErr(errText(e)); }
  }
  const NEW = { actions: { key: "", labels: {}, anim: "idle", videoUrl: "", isActive: true, sort: lib.actions.length }, scenes: { key: "", labels: {}, imageUrl: "", isActive: true, sort: lib.scenes.length }, gifts: { labels: {}, emoji: "🎁", credits: 10, animation: "pop", isActive: true, sort: lib.gifts.length } };
  return (
    <div>
      <PageTitle title="动作 · 场景 · 礼物" sub="数字人可用的动作(可配循环视频)、直播背景场景、观众可购买的打赏礼物" right={<button className="btn-dark" onClick={() => setEdit({ ...NEW[tab], _new: true })}>+ 新增</button>} />
      <div className="mb-3 flex gap-2">{[["actions", "动作"], ["scenes", "场景"], ["gifts", "礼物"]].map(([k, v]) => <button key={k} className={tab === k ? "btn-dark" : "btn-line"} onClick={() => setTab(k as any)}>{v}</button>)}</div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tab === "actions" && lib.actions.map((a: any) => (
          <div key={a.key} className="panel p-3 text-sm"><b>{a.labels["zh-CN"]}</b> <span className="text-xs text-gray-400">{a.key}</span>
            <div className="text-xs text-gray-500">{ANIMS[a.anim]}{a.videoUrl ? " · 有默认视频" : ""}{a.isActive ? "" : " · 下架"}</div>
            <button className="btn-line mt-2" onClick={() => setEdit({ ...a, videoUrl: a.videoUrl ?? "" })}>编辑</button></div>
        ))}
        {tab === "scenes" && lib.scenes.map((s: any) => (
          <div key={s.key} className="panel overflow-hidden text-sm"><img src={s.imageUrl} alt="" className="h-28 w-full object-cover" />
            <div className="p-3"><b>{s.labels["zh-CN"]}</b>{!s.isActive && " · 下架"}<br /><button className="btn-line mt-2" onClick={() => setEdit({ ...s })}>编辑</button></div></div>
        ))}
        {tab === "gifts" && lib.gifts.map((g: any) => (
          <div key={g.id} className="panel p-3 text-sm"><span className="text-3xl">{g.emoji}</span> <b>{g.labels["zh-CN"]}</b>
            <div className="text-xs text-gray-500">{g.credits} 积分 · {GIFT_ANIM[g.animation]}{g.isActive ? "" : " · 下架"}</div>
            <button className="btn-line mt-2" onClick={() => setEdit({ ...g })}>编辑</button></div>
        ))}
      </div>
      {edit && (
        <div className="panel mt-4 max-w-2xl space-y-3 p-4 text-sm">
          {tab !== "gifts" && <label>标识(英文小写)<input className="field" value={edit.key} disabled={!edit._new} onChange={(e) => setEdit({ ...edit, key: e.target.value })} /></label>}
          <I18nFields label="名称" value={edit.labels} onChange={(v) => setEdit({ ...edit, labels: v })} />
          {tab === "actions" && <>
            <label>没有视频时的动画<select className="field" value={edit.anim} onChange={(e) => setEdit({ ...edit, anim: e.target.value })}>{Object.entries(ANIMS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>默认动作视频(可选,循环 mp4 地址)<input className="field" value={edit.videoUrl} onChange={(e) => setEdit({ ...edit, videoUrl: e.target.value })} /></label>
          </>}
          {tab === "scenes" && <label>背景图片地址(竖屏 9:16)<input className="field" value={edit.imageUrl} onChange={(e) => setEdit({ ...edit, imageUrl: e.target.value })} /></label>}
          {tab === "gifts" && <div className="grid grid-cols-3 gap-2">
            <label>图标(emoji)<input className="field" value={edit.emoji} onChange={(e) => setEdit({ ...edit, emoji: e.target.value })} /></label>
            <label>价格(积分)<input className="field" type="number" value={edit.credits} onChange={(e) => setEdit({ ...edit, credits: e.target.value })} /></label>
            <label>动画<select className="field" value={edit.animation} onChange={(e) => setEdit({ ...edit, animation: e.target.value })}>{Object.entries(GIFT_ANIM).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          </div>}
          <div className="flex items-center gap-4"><label>排序<input className="field w-20" type="number" value={edit.sort} onChange={(e) => setEdit({ ...edit, sort: e.target.value })} /></label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={edit.isActive} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} />上架</label></div>
          {err && <p className="text-rose-600">{err}</p>}
          <div className="flex gap-2"><button className="btn-dark" onClick={save}>保存</button><button className="btn-line" onClick={() => setEdit(null)}>取消</button></div>
        </div>
      )}
    </div>
  );
}
