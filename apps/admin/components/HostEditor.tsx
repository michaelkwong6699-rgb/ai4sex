"use client";
import { useEffect, useState } from "react";
import { api, LOCALES, LOCALE_LABEL } from "@/lib/api";
import { HostLook } from "./HostLook";

const RS: Record<string, string> = { queued: "排队中", tts: "合成语音中", video: "生成视频中", done: "完成", failed: "失败", missing: "未排队", browser: "浏览器朗读" };
const RS_COLOR: Record<string, string> = { done: "bg-emerald-100 text-emerald-800", failed: "bg-rose-100 text-rose-800", video: "bg-violet-100 text-violet-800", tts: "bg-sky-100 text-sky-800" };

/** 渲染进度:每句的语音 / 口型视频,可试听、可重做 */
export function RenderStatus({ hostId }: { hostId: string }) {
  const [r, setR] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const load = () => api(`/attune/hosts/${hostId}/renders`).then(setR).catch(() => {});
  useEffect(() => { load(); const id = setInterval(load, 4000); return () => clearInterval(id); }, [hostId]);
  if (!r) return null;
  const redo = async (force: boolean) => {
    if (force && !confirm("全部重新生成会再次产生上游费用(官方主播不向用户收费)。确认?")) return;
    const x = await api(`/attune/hosts/${hostId}/rerender`, { body: { force } });
    setMsg(`已重新排队 ${x.requeued} 句`); load();
  };
  return (
    <div className="space-y-2 rounded border border-gray-200 p-3" data-testid="render-status">
      <div className="flex items-center justify-between"><span className="font-medium">渲染进度 · {r.mode === "video" ? "语音 + 口型视频" : r.mode === "tts" ? "仅语音" : "浏览器朗读"}</span>
        <span className="text-xs text-gray-500">语音 {r.ttsProvider} · 视频 {r.videoProvider}</span></div>
      {r.mode === "browser" && r.ttsProvider.startsWith("mock/") && <p className="text-xs text-amber-700">还没接上真实的语音和口型视频服务:现在由观众的浏览器朗读,画面是形象图加简单动画。</p>}
      {r.segments.map((s: any) => (
        <div key={s.index} className="flex flex-wrap items-center gap-2 text-xs">
          <span className={`rounded px-1.5 py-0.5 ${RS_COLOR[s.status] ?? "bg-gray-100"}`}>{RS[s.status] ?? s.status}</span>
          <span className="min-w-0 flex-1 truncate">{s.index + 1}. {s.text}</span>
          {s.audioMs && <span className="text-gray-400">{(s.audioMs / 1000).toFixed(1)}s</span>}
          {s.audioUrl && <audio src={s.audioUrl} controls className="h-7 w-40" />}
          {s.videoUrl && <a className="text-blue-600 underline" href={s.videoUrl} target="_blank">视频</a>}
          {(s.videoNote || s.error) && <span className="w-full text-amber-700">{s.error ?? s.videoNote}</span>}
        </div>
      ))}
      {r.quote && <p className="text-xs text-gray-500">该用户待渲染部分预计收费 {r.quote.totalCredits} 积分</p>}
      <div className="flex items-center gap-2"><button className="btn-line" onClick={() => redo(false)}>重做失败 / 缺视频的句子</button><button className="btn-line" onClick={() => redo(true)}>全部重新生成</button><span className="text-xs">{msg}</span></div>
    </div>
  );
}

export const PERS: Record<string, string> = { sweet: "甜美", confident: "自信", shy: "害羞", passionate: "热情", intellectual: "知性", funny: "幽默" };
const ETH: Record<string, string> = { east_asian: "东亚", southeast_asian: "东南亚", south_asian: "南亚", white: "白人", black: "黑人", latina: "拉丁裔", middle_eastern: "中东", mixed: "混血" };

export function HostEditor({ edit, setEdit, lib, onSave, err }: any) {
  const set = (k: string, v: any) => setEdit({ ...edit, [k]: v });
  return (
    <div className="fixed inset-0 z-30 flex justify-end bg-black/30">
      <div className="h-full w-full max-w-3xl space-y-4 overflow-y-auto bg-white p-6 text-sm">
        <h2 className="text-lg font-bold">{edit.id ? `编辑:${edit.name}` : "新建官方数字人"}</h2>
        <div className="grid grid-cols-3 gap-2">
          <label>名字<input className="field" value={edit.name} onChange={(e) => set("name", e.target.value)} /></label>
          <label>网址标识<input className="field" value={edit.slug} disabled={!!edit.id} onChange={(e) => set("slug", e.target.value)} placeholder="如 luna-live" /></label>
          <label>排序<input className="field" type="number" value={edit.sort} onChange={(e) => set("sort", Number(e.target.value))} /></label>
          <label>性别<select className="field" value={edit.gender} onChange={(e) => set("gender", e.target.value)}><option value="female">女</option><option value="male">男</option><option value="trans_woman">跨性别女</option><option value="trans_man">跨性别男</option><option value="nonbinary">非二元</option></select></label>
          <label>种族<select className="field" value={edit.ethnicity} onChange={(e) => set("ethnicity", e.target.value)}><option value="">—</option>{Object.entries(ETH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>性格<select className="field" value={edit.personality} onChange={(e) => set("personality", e.target.value)}>{Object.entries(PERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>口播语言<select className="field" value={edit.language} onChange={(e) => set("language", e.target.value)}>{LOCALES.map((l) => <option key={l} value={l}>{LOCALE_LABEL[l]}</option>)}</select></label>
          <label>回复语言<select className="field" value={edit.replyLanguage} onChange={(e) => set("replyLanguage", e.target.value)}><option value="auto">跟随观众</option>{LOCALES.map((l) => <option key={l} value={l}>{LOCALE_LABEL[l]}</option>)}</select></label>
          <label>场景<select className="field" value={edit.sceneKey} onChange={(e) => set("sceneKey", e.target.value)}>{lib.scenes.map((s: any) => <option key={s.key} value={s.key}>{s.labels["zh-CN"]}</option>)}</select></label>
        </div>
        <HostLook avatarUrl={edit.avatarUrl} setAvatar={(url) => setEdit((e: any) => (e && e.id === edit.id ? { ...e, avatarUrl: url } : e))} />
        <div className="grid grid-cols-2 gap-2">
          <label>声音与画面<select className="field" value={edit.renderMode ?? "video"} onChange={(e) => set("renderMode", e.target.value)} data-testid="host-render-mode">
            <option value="video">AI 语音 + 数字人口型视频</option><option value="tts">只用 AI 语音(形象做动态动画)</option><option value="browser">浏览器朗读(不生成)</option></select></label>
          <label>AI 音色<select className="field" value={edit.voice.id ?? ""} onChange={(e) => set("voice", { ...edit.voice, id: e.target.value || undefined })}>
            <option value="">默认</option>{(lib.voices ?? []).map((v: any) => <option key={v.id} value={v.id}>{v.label} · {v.id}</option>)}</select></label>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <label>语速(0.5–2)<input className="field" type="number" step="0.1" value={edit.voice.rate ?? 1} onChange={(e) => set("voice", { ...edit.voice, rate: Number(e.target.value) })} /></label>
          <label>音调(0–2)<input className="field" type="number" step="0.1" value={edit.voice.pitch ?? 1} onChange={(e) => set("voice", { ...edit.voice, pitch: Number(e.target.value) })} /></label>
          <label>回复间隔(秒)<input className="field" type="number" value={edit.replyIntervalSec} onChange={(e) => set("replyIntervalSec", Number(e.target.value))} /></label>
        </div>
        <label className="block">人设(系统提示词)<textarea className="field h-24" value={edit.persona} onChange={(e) => set("persona", e.target.value)} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label>开播问候语<input className="field" value={edit.greeting} onChange={(e) => set("greeting", e.target.value)} /></label>
          <label>感谢打赏话术({"{name}"} {"{gift}"})<input className="field" value={edit.thankTemplate} onChange={(e) => set("thankTemplate", e.target.value)} /></label>
        </div>
        <div className="space-y-2">
          <div className="font-medium">循环口播(按顺序循环;有 AI 语音时按真实语音时长排时间轴,否则按字数估算;每句建议 30 秒以内)</div>
          {edit.script.map((s: any, i: number) => (
            <div key={i} className="flex gap-2">
              <span className="w-6 pt-1.5 text-gray-400">{i + 1}</span>
              <input className="field" value={s.text} onChange={(e) => set("script", edit.script.map((x: any, j: number) => (j === i ? { ...x, text: e.target.value } : x)))} />
              <select className="field w-28" value={s.action} onChange={(e) => set("script", edit.script.map((x: any, j: number) => (j === i ? { ...x, action: e.target.value } : x)))}>{lib.actions.map((a: any) => <option key={a.key} value={a.key}>{a.labels["zh-CN"]}</option>)}</select>
              <input className="field w-20" placeholder="秒" value={s.seconds ?? ""} onChange={(e) => set("script", edit.script.map((x: any, j: number) => (j === i ? { ...x, seconds: e.target.value ? Number(e.target.value) : undefined } : x)))} />
              <button className="btn-line" onClick={() => set("script", edit.script.filter((_: any, j: number) => j !== i))}>✕</button>
            </div>
          ))}
          <button className="btn-line" onClick={() => set("script", [...edit.script, { text: "", action: "idle" }])}>+ 添加一句</button>
        </div>
        <div className="space-y-2">
          <div className="font-medium">动作视频(可选:每个动作一段循环 mp4,不填则用动态形象)</div>
          {lib.actions.map((a: any) => (
            <label key={a.key} className="flex items-center gap-2"><span className="w-16">{a.labels["zh-CN"]}</span>
              <input className="field" placeholder={a.videoUrl ? `默认:${a.videoUrl}` : "/media/xxx.mp4 或 https://…"} value={edit.actionMedia[a.key] ?? ""} onChange={(e) => set("actionMedia", { ...edit.actionMedia, [a.key]: e.target.value })} /></label>
          ))}
        </div>
        <div className="space-y-2">
          <div className="font-medium">知识库(主播回答粉丝问题时检索;每行一条资料效果最好)</div>
          {edit.knowledge.map((k: any, i: number) => (
            <div key={i} className="space-y-1 rounded border border-gray-200 p-2">
              <div className="flex gap-2"><input className="field" placeholder="标题,如:平台常见问题" value={k.title} onChange={(e) => set("knowledge", edit.knowledge.map((x: any, j: number) => (j === i ? { ...x, title: e.target.value } : x)))} />
                <button className="btn-line" onClick={() => set("knowledge", edit.knowledge.filter((_: any, j: number) => j !== i))}>删除</button></div>
              <textarea className="field h-28" value={k.content} onChange={(e) => set("knowledge", edit.knowledge.map((x: any, j: number) => (j === i ? { ...x, content: e.target.value } : x)))} />
            </div>
          ))}
          <button className="btn-line" onClick={() => set("knowledge", [...edit.knowledge, { title: "", content: "" }])}>+ 添加资料</button>
        </div>
        {edit.id && edit.renderMode !== "browser" && <RenderStatus hostId={edit.id} />}
        <label className="flex items-center gap-2"><input type="checkbox" checked={edit.isActive} onChange={(e) => set("isActive", e.target.checked)} />启用</label>
        {err && <p className="text-rose-600">{err}</p>}
        <div className="sticky bottom-0 flex gap-2 bg-white py-2"><button className="btn-dark" onClick={onSave}>保存</button><button className="btn-line" onClick={() => setEdit(null)}>取消</button></div>
      </div>
    </div>
  );
}

