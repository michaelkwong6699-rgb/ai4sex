"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, errText, usd } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

const LANGS: [string, string][] = [["en", "英语"], ["es", "西班牙语"], ["ar", "阿拉伯语"], ["hi", "印地语"], ["ja", "日语"], ["ko", "韩语"], ["zh", "普通话"], ["yue", "粤语"], ["fr", "法语"], ["pt", "葡萄牙语"], ["de", "德语"], ["id", "印尼语"], ["th", "泰语"], ["vi", "越南语"], ["ms", "马来语"], ["tl", "菲律宾语"], ["ru", "俄语"], ["tr", "土耳其语"]];
const EMPTY_IMG = { key: "", label: "", provider: "fal", endpoint: "", imageField: "image_urls", credits: 10, enabled: true, note: "" };
const EMPTY_VID = { key: "", label: "", provider: "fal", endpoint: "", imageField: "image_url", durationType: "number", creditsPerSec: 6, maxSeconds: 10, enabled: true, note: "" };

/** 大众情人聊天:语音(识别 + 回复)、照片模型、视频模型,全部价格和上游都在这里改 */
export default function CompanionMedia() {
  const [v, setV] = useState<any>(null);
  const [orig, setOrig] = useState("");
  const [perUsd, setPerUsd] = useState(20);
  const [tiers, setTiers] = useState<any[]>([]);
  const [status, setStatus] = useState<{ live: boolean; stt: string; imageModels?: { key: string; label: string; credits: number }[] } | null>(null);
  const own = status && !status.live ? status.imageModels ?? [] : [];
  const [msg, setMsg] = useState("");
  const load = () => api("/settings").then((r) => {
    setV(r.settings.companion_media); setOrig(JSON.stringify(r.settings.companion_media));
    setPerUsd(r.settings.credits.perUsd); setTiers(r.settings.canvas.tiers);
  });
  useEffect(() => { load(); api("/companion-media/status").then(setStatus).catch(() => {}); }, []);
  if (!v) return null;
  const dirty = JSON.stringify(v) !== orig;
  const cents = (c: number) => usd(Math.round((c * 100) / perUsd));
  const setVoice = (patch: any) => setV({ ...v, voice: { ...v.voice, ...patch } });
  const setImg = (i: number, patch: any) => setV({ ...v, imageModels: v.imageModels.map((m: any, j: number) => (j === i ? { ...m, ...patch } : m)) });
  const setVid = (i: number, patch: any) => setV({ ...v, videoModels: v.videoModels.map((m: any, j: number) => (j === i ? { ...m, ...patch } : m)) });
  const move = (list: "imageModels" | "videoModels", i: number, d: number) => {
    const arr = [...v[list]]; const j = i + d; if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]]; setV({ ...v, [list]: arr });
  };
  async function save() {
    setMsg("");
    try {
      const clean = (m: any) => { const { note, ...rest } = m; return note ? { ...rest, note } : rest; };
      await api("/settings/companion_media", { method: "PUT", body: { value: { ...v, imageModels: v.imageModels.map(clean), videoModels: v.videoModels.map(clean) } } });
      setMsg("✅ 已保存,立即生效"); load();
    } catch (e) { setMsg(errText(e)); }
  }
  const num = (val: number, on: (n: number) => void, w = "w-20", step = 1) => <input className={`field ${w}`} type="number" step={step} value={val} onChange={(e) => on(Number(e.target.value))} />;

  return (
    <div className="max-w-6xl space-y-4 text-sm">
      <PageTitle title="聊天语音 · 照片 · 视频" sub="用户和大众情人聊天时:发语音、角色语音回复、要照片(可选模型)、要短片(可选模型和时长)。所有价格和上游模型都在这里改,保存后立即生效。"
        right={<span className={dirty ? "text-amber-700" : "text-gray-400"}>{dirty ? "有未保存修改" : "无修改"}</span>} />

      <div className={`panel p-4 ${status?.live ? "" : "bg-amber-50"}`} data-testid="media-status">
        <b>上游连接:</b>{" "}
        {status?.live ? "✅ 已配置 FAL_KEY,照片和视频走 fal.ai(一个 key 调用下面全部模型)" : own.length ? "✅ 照片已接通(模型见下面);⚠️ 视频还没接,网站上显示「即将开放」" : "⚠️ 还没配置 FAL_KEY,照片和视频目前用模拟图片 / 模拟视频(不花钱,仅用于测试)。在服务器 .env 里填 FAL_KEY 后重启 API 即可接通。"}
        <br /><b>语音识别:</b>{status?.stt === "mock" ? "⚠️ 模拟(设置 PROVIDER_STT=fal 用 fal 的 Whisper,或 PROVIDER_STT=openai + OPENAI_API_KEY 用 OpenAI 兼容接口)" : `✅ ${status?.stt}`}
        <br /><b>语音合成:</b>和数字人直播共用(MiniMax 语音,设置 PROVIDER_TTS=minimax);每个角色的音色在「角色管理」里选。
      </div>

      <div className="panel space-y-3 p-4">
        <h2 className="font-semibold">🎙 语音</h2>
        <label className="flex items-center gap-2"><input type="checkbox" checked={v.voice.enabled} onChange={(e) => setVoice({ enabled: e.target.checked })} data-testid="voice-enabled" /> 开启语音聊天(关闭后网站和 Bot 都不能发语音、不能选语音回复)</label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label>用户发一条语音(语音识别){num(v.voice.inputCredits, (n) => setVoice({ inputCredits: n }))} 积分 <span className="text-xs text-gray-400">≈ {cents(v.voice.inputCredits)}</span></label>
          <label>角色语音回复一次{num(v.voice.replyCredits, (n) => setVoice({ replyCredits: n }))} 积分 <span className="text-xs text-gray-400">≈ {cents(v.voice.replyCredits)}</span></label>
          <label>一条语音最长{num(v.voice.maxInputSeconds, (n) => setVoice({ maxInputSeconds: n }))} 秒</label>
        </div>
        <p className="text-xs text-gray-500">用户发语音时,总共收:识别费 + 文字聊天费 + 语音回复费(下面勾选「自动用语音回复」时)。上游参考:Whisper 识别约 $0.006 / 分钟,MiniMax 语音合成约 $0.01 / 100 字。</p>
        <label className="flex items-center gap-2"><input type="checkbox" checked={v.voice.autoVoiceReplyToVoice} onChange={(e) => setVoice({ autoVoiceReplyToVoice: e.target.checked })} /> 用户发语音时,角色自动用语音回复(收语音回复费)</label>
        <div>
          <div className="mb-1 font-medium">能听懂的语言 / 方言(不在这里的,角色会用英语回复「听不懂,请用以下语言」)</div>
          <div className="flex flex-wrap gap-2">
            {LANGS.map(([code, name]) => (
              <label key={code} className={`flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1 ${v.voice.supportedLanguages.includes(code) ? "border-gray-900 bg-gray-900 text-white" : ""}`}>
                <input type="checkbox" className="hidden" data-testid={`lang-${code}`} checked={v.voice.supportedLanguages.includes(code)}
                  onChange={() => setVoice({ supportedLanguages: v.voice.supportedLanguages.includes(code) ? v.voice.supportedLanguages.filter((x: string) => x !== code) : [...v.voice.supportedLanguages, code] })} />{name}
              </label>
            ))}
          </div>
        </div>
        <label className="block">听不懂时角色说的话(英语;会同时合成英语语音,不收费)
          <textarea className="field h-20" value={v.voice.unintelligibleText} onChange={(e) => setVoice({ unintelligibleText: e.target.value })} data-testid="unintelligible" />
        </label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={v.voice.refundUnintelligible} onChange={(e) => setVoice({ refundUnintelligible: e.target.checked })} /> 听不懂时退还识别费</label>
      </div>

      {own.length > 0 && (
        <div className="panel p-4" data-testid="own-models">
          <h2 className="mb-1 flex items-center justify-between font-semibold">📸 照片模型 <Link className="btn-line" href="/ai-models">改顺序 / 开关</Link></h2>
          <p className="mb-2 text-xs text-gray-500">按这个顺序用,出错自动换下一个;价格 = 上游成本 × 3,按实际用到的模型收。</p>
          <ol className="list-inside list-decimal space-y-1">{own.map((m) => <li key={m.key}>{m.label} · {m.credits} 积分 / 张 <span className="text-xs text-gray-500">≈ {cents(m.credits)}</span></li>)}</ol>
        </div>
      )}
      {!own.length && (
        <div className="panel overflow-x-auto p-4">
          <h2 className="mb-1 flex items-center justify-between font-semibold">📸 照片模型 <button className="btn-line" onClick={() => setV({ ...v, imageModels: [...v.imageModels, { ...EMPTY_IMG }] })}>+ 加一个模型</button></h2>
          <p className="mb-2 text-xs text-gray-500">角色照片以角色头像为参考图(保持同一张脸)。第一个开启的模型是默认模型。「接口地址」是 fal.ai 上的模型 ID,新版本上线后改这里即可(例如 bytedance/seedream/v5.5/edit)。</p>
          <table className="w-full"><thead><tr>{["顺序", "开启", "显示名称", "标识", "fal 接口地址", "参考图字段", "价格(积分/张)", "约合", "备注(上游成本)", ""].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
            <tbody>{v.imageModels.map((m: any, i: number) => (
              <tr key={i} className="border-t border-gray-50" data-testid={`img-row-${m.key || i}`}>
                <td className="td whitespace-nowrap"><button onClick={() => move("imageModels", i, -1)}>↑</button> <button onClick={() => move("imageModels", i, 1)}>↓</button></td>
                <td className="td"><input type="checkbox" checked={m.enabled} onChange={(e) => setImg(i, { enabled: e.target.checked })} /></td>
                <td className="td"><input className="field w-36" value={m.label} onChange={(e) => setImg(i, { label: e.target.value })} /></td>
                <td className="td"><input className="field w-24" value={m.key} onChange={(e) => setImg(i, { key: e.target.value })} /></td>
                <td className="td"><input className="field w-64 font-mono text-xs" value={m.endpoint} onChange={(e) => setImg(i, { endpoint: e.target.value })} /></td>
                <td className="td"><select className="field w-32" value={m.imageField} onChange={(e) => setImg(i, { imageField: e.target.value })}><option>image_urls</option><option>image_url</option></select></td>
                <td className="td">{num(m.credits, (n) => setImg(i, { credits: n }))}</td>
                <td className="td text-xs text-gray-500">{cents(m.credits)}</td>
                <td className="td"><input className="field w-36 text-xs" value={m.note ?? ""} onChange={(e) => setImg(i, { note: e.target.value })} /></td>
                <td className="td"><button className="text-rose-600" onClick={() => setV({ ...v, imageModels: v.imageModels.filter((_: any, j: number) => j !== i) })}>删除</button></td>
              </tr>
            ))}</tbody></table>
        </div>
      )}

      <div className="panel overflow-x-auto p-4">
        <h2 className="mb-1 flex items-center justify-between font-semibold">🎬 视频模型 <button className="btn-line" onClick={() => setV({ ...v, videoModels: [...v.videoModels, { ...EMPTY_VID }] })}>+ 加一个模型</button></h2>
        <p className="mb-2 text-xs text-gray-500">以角色头像为第一帧生成短片,按秒收费;失败或超时自动退还。用户能选的时长 = 会员等级上限和模型上限取小。</p>
        <table className="w-full"><thead><tr>{["顺序", "开启", "显示名称", "标识", "fal 接口地址", "首帧字段", "时长格式", "价格(积分/秒)", "约合", "最长(秒)", "备注(上游成本)", ""].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{v.videoModels.map((m: any, i: number) => (
            <tr key={i} className="border-t border-gray-50" data-testid={`vid-row-${m.key || i}`}>
              <td className="td whitespace-nowrap"><button onClick={() => move("videoModels", i, -1)}>↑</button> <button onClick={() => move("videoModels", i, 1)}>↓</button></td>
              <td className="td"><input type="checkbox" checked={m.enabled} onChange={(e) => setVid(i, { enabled: e.target.checked })} /></td>
              <td className="td"><input className="field w-40" value={m.label} onChange={(e) => setVid(i, { label: e.target.value })} /></td>
              <td className="td"><input className="field w-28" value={m.key} onChange={(e) => setVid(i, { key: e.target.value })} /></td>
              <td className="td"><input className="field w-64 font-mono text-xs" value={m.endpoint} onChange={(e) => setVid(i, { endpoint: e.target.value })} /></td>
              <td className="td"><select className="field w-36" value={m.imageField} onChange={(e) => setVid(i, { imageField: e.target.value })}><option>image_url</option><option>start_image_url</option><option>first_frame_image_url</option><option>image_urls</option></select></td>
              <td className="td"><select className="field w-24" value={m.durationType} onChange={(e) => setVid(i, { durationType: e.target.value })}><option value="number">数字</option><option value="string">文字</option></select></td>
              <td className="td">{num(m.creditsPerSec, (n) => setVid(i, { creditsPerSec: n }), "w-20", 0.5)}</td>
              <td className="td text-xs text-gray-500">{cents(m.creditsPerSec)}/秒<br />10 秒 = {Math.ceil(m.creditsPerSec * 10)} 积分</td>
              <td className="td">{num(m.maxSeconds, (n) => setVid(i, { maxSeconds: n }), "w-16")}</td>
              <td className="td"><input className="field w-36 text-xs" value={m.note ?? ""} onChange={(e) => setVid(i, { note: e.target.value })} /></td>
              <td className="td"><button className="text-rose-600" onClick={() => setV({ ...v, videoModels: v.videoModels.filter((_: any, j: number) => j !== i) })}>删除</button></td>
            </tr>
          ))}</tbody></table>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="block">可选时长(秒,逗号分隔)<input className="field" value={v.videoDurations.join(",")} onChange={(e) => setV({ ...v, videoDurations: e.target.value.split(",").map((x) => Number(x.trim())).filter((x) => x > 0) })} data-testid="durations" /></label>
          <label>同时生成的视频数{num(v.videoConcurrency, (n) => setV({ ...v, videoConcurrency: n }))}</label>
          <label>超时(分钟,超时自动退还){num(v.videoTimeoutMinutes, (n) => setV({ ...v, videoTimeoutMinutes: n }))}</label>
        </div>
        <p className="mt-2 text-xs text-gray-500">会员等级的单次视频上限:{tiers.map((t) => `${t.label} ${t.maxSeconds} 秒`).join(" · ")}。<Link className="text-sky-700" href="/canvas/settings">去修改</Link></p>
      </div>

      <div className="sticky bottom-0 flex items-center gap-3 border-t border-gray-200 bg-[#f6f7f9] py-3">
        <button className="btn-dark" disabled={!dirty} onClick={save} data-testid="media-save">保存</button><span>{msg}</span>
      </div>
    </div>
  );
}
