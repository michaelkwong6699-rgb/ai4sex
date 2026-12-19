"use client";
import { useEffect, useState } from "react";
import { api, errText } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

const MODE: Record<string, string> = { browser: "浏览器朗读(免费)", tts: "AI 合成语音", video: "AI 语音 + 口型视频" };

export default function RenderSettings() {
  const [s, setS] = useState<any>(null);
  const [perUsd, setPerUsd] = useState(20);
  const [stats, setStats] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const loadStats = () => api("/attune/overview").then((r) => setStats(r.render));
  useEffect(() => {
    api("/settings").then((r) => { setS(r.settings.render); setPerUsd(r.settings.credits.perUsd); });
    loadStats();
    const id = setInterval(loadStats, 5000);
    return () => clearInterval(id);
  }, []);
  if (!s) return null;
  const set = (k: string, v: any) => setS({ ...s, [k]: v });
  const n = (k: string, label: string, step = 1) => <label className="text-sm">{label}<input className="field" type="number" step={step} value={s[k]} onChange={(e) => set(k, Number(e.target.value))} /></label>;
  const setVoice = (i: number, k: string, v: string) => set("voices", s.voices.map((x: any, j: number) => (j === i ? { ...x, [k]: v } : x)));
  async function save() {
    setMsg("");
    try { await api("/settings/render", { method: "PUT", body: { value: { ...s, voices: s.voices.filter((v: any) => v.id.trim() && v.label.trim()) } } }); setMsg("✅ 已保存"); } catch (e) { setMsg(errText(e)); }
  }
  return (
    <div className="max-w-5xl space-y-4 text-sm">
      <PageTitle title="语音与数字人视频" sub="主播的循环口播会先合成语音,再生成口型视频;做好的会缓存,只有新增或改过的句子才重新做。" />

      {stats && (
        <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {[["排队中", stats.queued], ["生成视频中", stats.video], ["已完成", stats.done], ["失败", stats.failed], ["上游成本(累计)", `$${stats.costUsd.toFixed(2)}`], ["用户主播已付(积分)", stats.credits]].map(([l, v]) => (
            <div key={l as string} className="panel p-3"><div className="text-xs text-gray-500">{l}</div><div className="text-xl font-bold">{v}</div></div>
          ))}
        </div>
      )}
      {stats && (
        <div className="panel p-3 text-xs text-gray-600">
          当前上游:语音 <b>{stats.ttsProvider}</b> · 口型视频 <b>{stats.videoProvider}</b>。
          {stats.ttsProvider.startsWith("mock") && " 现在是本地模拟(英文是机器人音,中文是占位哼声)。拿到 MiniMax key 后在服务器 .env 设置 PROVIDER_TTS=minimax。"}
          {stats.videoProvider.startsWith("mock") && " 口型视频是本地模拟(头像缓慢呼吸 + 声波条)。拿到 fal.ai key 后设置 PROVIDER_AVATAR_VIDEO=fal、FAL_KEY。"}
        </div>
      )}

      <div className="panel space-y-3 p-4">
        <label className="flex items-center gap-2"><input type="checkbox" checked={s.enabled} onChange={(e) => set("enabled", e.target.checked)} />开启语音合成与数字人视频(关闭后所有直播间回到浏览器朗读)</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={s.replyTts} onChange={(e) => set("replyTts", e.target.checked)} />回复粉丝时也合成语音(含在开播费里,不另收费;每条回复约 $0.002–0.005 上游成本)</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={s.allowUserVideo} onChange={(e) => set("allowUserVideo", e.target.checked)} />允许用户主播选择"口型视频"</label>
        <label className="block w-72">用户新建主播时的默认方式<select className="field" value={s.defaultUserMode} onChange={(e) => set("defaultUserMode", e.target.value)}>{Object.entries(MODE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      </div>

      <div className="panel space-y-3 p-4">
        <h2 className="font-semibold">用户主播收费(也可在积分规则中心修改)</h2>
        <div className="grid grid-cols-2 gap-3">
          {n("ttsCreditsPer100Chars", "AI 语音:每 100 字收取积分", 0.5)}
          {n("videoCreditsPerSec", "口型视频:每秒收取积分", 0.5)}
        </div>
        <p className="rounded bg-gray-50 p-2">
          = 语音 ${(s.ttsCreditsPer100Chars / perUsd).toFixed(3)} / 100 字;视频 ${(s.videoCreditsPerSec / perUsd).toFixed(3)} / 秒。
          例:一段 10 句、共约 60 秒的口播 ≈ 语音 {Math.ceil(6 * s.ttsCreditsPer100Chars)} + 视频 {Math.ceil(60 * s.videoCreditsPerSec)} 积分,只在第一次或修改后收取。
          上游参考成本:OmniHuman v1.5 约 $0.14/秒(= {(0.14 * perUsd).toFixed(1)} 积分),FlashTalk 约 $0.02/秒,MiniMax 语音约 $0.01/100 字。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h2 className="font-semibold">生成限制</h2>
        <div className="grid grid-cols-3 gap-3">
          {n("maxVideoSegmentSec", "单句超过几秒只出语音不出视频")}
          {n("concurrency", "同时生成的视频数")}
          {n("timeoutMinutes", "视频生成超时(分钟)")}
        </div>
        <p className="text-xs text-gray-500">OmniHuman 要求音频短于 30 秒,所以建议口播每句控制在 2–3 句话以内。</p>
      </div>

      <div className="panel space-y-2 p-4">
        <h2 className="font-semibold">音色列表</h2>
        <p className="text-xs text-gray-500">id 填上游的 voice_id(MiniMax 系统音色或你克隆的音色);语言填 en / zh 等,前台按主播语言筛选,留空 = 所有语言都显示。</p>
        <table className="w-full"><thead><tr><th className="th">voice_id</th><th className="th">显示名称</th><th className="th">性别</th><th className="th">语言</th><th className="th" /></tr></thead>
          <tbody>{s.voices.map((v: any, i: number) => (
            <tr key={i}>
              <td className="td"><input className="field" value={v.id} onChange={(e) => setVoice(i, "id", e.target.value)} /></td>
              <td className="td"><input className="field" value={v.label} onChange={(e) => setVoice(i, "label", e.target.value)} /></td>
              <td className="td"><select className="field" value={v.gender} onChange={(e) => setVoice(i, "gender", e.target.value)}><option value="female">女</option><option value="male">男</option></select></td>
              <td className="td"><input className="field w-20" value={v.langs} onChange={(e) => setVoice(i, "langs", e.target.value)} /></td>
              <td className="td"><button className="btn-line" onClick={() => set("voices", s.voices.filter((_: any, j: number) => j !== i))}>删除</button></td>
            </tr>
          ))}</tbody></table>
        <button className="btn-line" onClick={() => set("voices", [...s.voices, { id: "", label: "", gender: "female", langs: "en" }])}>+ 添加音色</button>
      </div>

      <div className="sticky bottom-0 flex items-center gap-3 border-t border-gray-200 bg-[#f6f7f9] py-3"><button className="btn-dark" onClick={save} data-testid="render-save">保存</button><span>{msg}</span></div>
    </div>
  );
}
