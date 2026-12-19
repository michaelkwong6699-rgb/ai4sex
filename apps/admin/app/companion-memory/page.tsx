"use client";
import { useEffect, useState } from "react";
import { api, errText } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

interface Cfg { enabled: boolean; retentionDays: number; remindHoursBefore: number; archiveDays: number }
interface Stats { active: number; expiring: number; reset7d: number; resetTotal: number; archivedMessages: number; intimacy: { levels: { emoji: string; name: string; min: number; count: number }[]; avg: number } }
interface Level { min: number; emoji: string; name: Record<string, string>; attitude: string }
interface ICfg { enabled: boolean; points: { text: number; voice: number; photo: number; videoPer5s: number }; dailyCap: number; decayPctPerDay: number; levels: Level[] }
const LANGS: [string, string][] = [["zh-CN", "简体"], ["zh-TW", "繁體"], ["en", "English"], ["es", "Español"], ["ja", "日本語"], ["ko", "한국어"], ["ar", "العربية"], ["hi", "हिन्दी"]];

/** 角色互动记忆:用户和每个角色的记忆保留多久、快到期提醒、清零后旧聊天保留多久 */
export default function CompanionMemory() {
  const [v, setV] = useState<Cfg | null>(null);
  const [orig, setOrig] = useState("");
  const [stats, setStats] = useState<Stats | null>(null);
  const [msg, setMsg] = useState("");
  const [iv, setIv] = useState<ICfg | null>(null);
  const [iorig, setIorig] = useState("");
  const [imsg, setImsg] = useState("");
  const load = () => api<{ settings: Cfg; intimacy: ICfg; stats: Stats }>("/companion-memory").then((r) => {
    setV(r.settings); setOrig(JSON.stringify(r.settings)); setStats(r.stats); setIv(r.intimacy); setIorig(JSON.stringify(r.intimacy));
  });
  useEffect(() => { load(); }, []);
  if (!v || !iv) return null;
  const dirty = JSON.stringify(v) !== orig;
  const idirty = JSON.stringify(iv) !== iorig;
  async function saveIntimacy() {
    setImsg("");
    try { await api("/settings/companion_intimacy", { method: "PUT", body: { value: iv } }); setImsg("✅ 已保存,立即生效"); load(); }
    catch (e) { setImsg(errText(e)); }
  }
  const setLevel = (i: number, patch: Partial<Level>) => setIv({ ...iv, levels: iv.levels.map((l, k) => (k === i ? { ...l, ...patch } : l)) });
  async function save() {
    setMsg("");
    try { await api("/settings/companion_memory", { method: "PUT", body: { value: v } }); setMsg("✅ 已保存,立即生效"); load(); }
    catch (e) { setMsg(errText(e)); }
  }
  const num = (val: number, on: (n: number) => void, min: number, max: number, testid: string) =>
    <input className="field w-20" type="number" min={min} max={max} value={val} onChange={(e) => on(Number(e.target.value))} data-testid={testid} />;
  const card = (label: string, n: number | undefined, testid: string, note?: string) => (
    <div className="panel p-4" data-testid={testid}><div className="text-xs text-gray-500">{label}</div><div className="text-2xl font-bold tabular-nums">{n ?? "—"}</div>{note && <div className="text-xs text-gray-400">{note}</div>}</div>
  );

  return (
    <div className="max-w-4xl space-y-4 text-sm">
      <PageTitle title="记忆与亲密度" sub="用户和每一个角色(大众情人、私人伴侣)单独计算。超过保留天数没有付费互动,这段关系双向清零:角色忘记用户,用户也看不到以前的聊天,感情从第 1 天重新开始。"
        right={<span className={dirty || idirty ? "text-amber-700" : "text-gray-400"}>{dirty || idirty ? "有未保存修改" : "无修改"}</span>} />

      <div className="grid gap-3 sm:grid-cols-4">
        {card("正在保持的关系", stats?.active, "mem-active", "保留期内有付费互动")}
        {card("24 小时内将清零", stats?.expiring, "mem-expiring")}
        {card("近 7 天被清零的关系", stats?.reset7d, "mem-reset7d", `累计清零 ${stats?.resetTotal ?? 0} 次`)}
        {card("已归档的旧聊天", stats?.archivedMessages, "mem-archived", `保留 ${v.archiveDays} 天后删除`)}
      </div>

      <div className="panel space-y-3 p-4">
        <label className="flex items-center gap-2"><input type="checkbox" checked={v.enabled} onChange={(e) => setV({ ...v, enabled: e.target.checked })} data-testid="mem-enabled" /> 开启记忆期限(关闭 = 记忆永久保留,不会清零)</label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label>记忆保留 {num(v.retentionDays, (n) => setV({ ...v, retentionDays: n }), 1, 365, "mem-days")} 天 <span className="text-xs text-gray-400">(1–365)</span></label>
          <label>到期前 {num(v.remindHoursBefore, (n) => setV({ ...v, remindHoursBefore: n }), 0, 168, "mem-remind")} 小时提醒 <span className="text-xs text-gray-400">(0 = 不提醒)</span></label>
          <label>旧聊天归档 {num(v.archiveDays, (n) => setV({ ...v, archiveDays: n }), 0, 365, "mem-archive")} 天 <span className="text-xs text-gray-400">(0 = 立即删除)</span></label>
        </div>
      </div>

      <div className="panel space-y-1 p-4 text-xs text-gray-600">
        <h2 className="mb-1 text-sm font-semibold text-gray-800">规则说明</h2>
        <p>· <b>什么算一次互动</b>:成功的付费互动 —— 发文字消息、发语音(听懂了的)、要照片、要视频。只打开聊天页、选角色、被退款的语音不算。</p>
        <p>· <b>倒计时</b>:每次互动后重新从 {v.retentionDays} 天开始倒数。网站聊天页显示「在一起第 N 天 · 记忆还剩 X」,快到期变红;首页角色卡右上角显示还剩多久。</p>
        <p>· <b>提醒</b>:到期前 {v.remindHoursBefore} 小时,Telegram 用户会收到角色发来的「快要忘记你了」消息(带「和 TA 聊天」按钮),每段倒计时只提醒一次。</p>
        <p>· <b>清零</b>:系统每 10 分钟检查一次;用户在到期后打开聊天页或发消息时也会马上清零。清零后用户看到提示「{v.retentionDays} 天没有互动,TA 忘记了关于你的一切」,角色重新用开场白打招呼。</p>
        <p>· <b>旧聊天</b>:清零后对用户和角色都不可见,后台保留 {v.archiveDays} 天用于处理投诉和退款,之后连同照片、语音、视频文件一起删除。</p>
        <p>· 正在生成中的视频会等它完成后再清零。客服可以在「用户详情 → 和角色的互动记忆」里手动清零(要填原因,写入操作日志)。</p>
        <p>· 积分不受影响:清零只清记忆和聊天,不退也不扣积分。</p>
      </div>

      <div className="flex items-center gap-3">
        <button className="btn" onClick={save} disabled={!dirty} data-testid="mem-save">保存记忆设置</button>
        {msg && <span data-testid="mem-msg">{msg}</span>}
      </div>

      <h2 className="pt-4 text-lg font-bold">亲密度</h2>
      <div className="panel p-4" data-testid="int-dist">
        <div className="mb-2 text-xs text-gray-500">正在保持的关系按等级分布 · 平均亲密度 <b className="tabular-nums">{stats?.intimacy.avg ?? 0}</b></div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {stats?.intimacy.levels.map((l) => <div key={l.min} className="rounded-lg bg-gray-50 p-2"><div className="text-xs text-gray-500">{l.emoji} {l.name}(≥{l.min})</div><div className="text-xl font-bold tabular-nums">{l.count}</div></div>)}
        </div>
      </div>

      <div className="panel space-y-3 p-4">
        <label className="flex items-center gap-2"><input type="checkbox" checked={iv.enabled} onChange={(e) => setIv({ ...iv, enabled: e.target.checked })} data-testid="int-enabled" /> 开启亲密度(关闭后不再加分,前台不显示,角色也不按关系阶段调整态度)</label>
        <div className="grid gap-3 sm:grid-cols-4">
          <label>文字消息 +{num(iv.points.text, (n) => setIv({ ...iv, points: { ...iv.points, text: n } }), 0, 100, "int-text")}</label>
          <label>听懂的语音 +{num(iv.points.voice, (n) => setIv({ ...iv, points: { ...iv.points, voice: n } }), 0, 100, "int-voice")}</label>
          <label>照片 +{num(iv.points.photo, (n) => setIv({ ...iv, points: { ...iv.points, photo: n } }), 0, 100, "int-photo")}</label>
          <label>视频每 5 秒 +{num(iv.points.videoPer5s, (n) => setIv({ ...iv, points: { ...iv.points, videoPer5s: n } }), 0, 100, "int-video")}</label>
          <label>每个角色每天最多 +{num(iv.dailyCap, (n) => setIv({ ...iv, dailyCap: n }), 1, 10000, "int-cap")}</label>
          <label>每天不互动扣 {num(iv.decayPctPerDay, (n) => setIv({ ...iv, decayPctPerDay: n }), 0, 100, "int-decay")} %</label>
        </div>
        <p className="text-xs text-gray-500">只有成功的付费互动加分;每天上限按 UTC 日期计算。每满 1 天没有互动,扣掉当前数值的 {iv.decayPctPerDay}%;超过 {v.retentionDays} 天没有互动,随记忆一起归零。</p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="font-semibold">等级(称号 + 角色态度)</h3>
        <p className="text-xs text-gray-500">达到门槛即升级。「角色态度」会和角色性格一起发给模型,告诉角色在这个阶段该怎么对待用户(建议用英文写)。第一级门槛必须是 0,后面一级比一级高。</p>
        {iv.levels.map((l, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-gray-100 p-3" data-testid={`int-level-${i}`}>
            <div className="flex flex-wrap items-center gap-2">
              <b>第 {i + 1} 级</b>
              <label>门槛 ≥ <input className="field w-24" type="number" min={0} value={l.min} disabled={i === 0} onChange={(e) => setLevel(i, { min: Number(e.target.value) })} data-testid={`int-min-${i}`} /></label>
              <label>图标 <input className="field w-16" value={l.emoji} onChange={(e) => setLevel(i, { emoji: e.target.value })} /></label>
              {iv.levels.length > 2 && i > 0 && <button className="btn-line ms-auto text-xs" onClick={() => setIv({ ...iv, levels: iv.levels.filter((_, k) => k !== i) })}>删除这一级</button>}
            </div>
            <div className="grid gap-2 sm:grid-cols-4">
              {LANGS.map(([code, label]) => <label key={code} className="text-xs">{label}<input className="field w-full" dir={code === "ar" ? "rtl" : "ltr"} value={l.name[code] ?? ""} onChange={(e) => setLevel(i, { name: { ...l.name, [code]: e.target.value } })} data-testid={`int-name-${i}-${code}`} /></label>)}
            </div>
            <textarea className="field h-16 w-full text-xs" value={l.attitude} onChange={(e) => setLevel(i, { attitude: e.target.value })} placeholder="角色态度(英文)" data-testid={`int-attitude-${i}`} />
          </div>
        ))}
        {iv.levels.length < 10 && <button className="btn-line text-xs" onClick={() => {
          const last = iv.levels[iv.levels.length - 1]!;
          setIv({ ...iv, levels: [...iv.levels, { min: last.min * 2 || 100, emoji: "✨", name: Object.fromEntries(LANGS.map(([c]) => [c, ""])), attitude: "" }] });
        }} data-testid="int-add-level">+ 增加一级</button>}
      </div>

      <div className="flex items-center gap-3">
        <button className="btn" onClick={saveIntimacy} disabled={!idirty} data-testid="int-save">保存亲密度设置</button>
        {imsg && <span data-testid="int-msg">{imsg}</span>}
      </div>
    </div>
  );
}
