"use client";
import { useEffect, useState } from "react";
import { api, dt, errText, LOCALE_LABEL } from "@/lib/api";
import { PageTitle } from "@/components/Layout";
import { RenderStatus } from "@/components/HostEditor";

export default function UserHosts() {
  const [list, setList] = useState<any[]>([]);
  const [limits, setLimits] = useState<any[]>([]);
  const [f, setF] = useState({ query: "", maxHosts: "2", note: "" });
  const [msg, setMsg] = useState("");
  const [renderOf, setRenderOf] = useState<string | null>(null);
  const load = () => { api("/attune/hosts?kind=user").then((r) => setList(r.hosts)); api("/attune/limits").then((r) => setLimits(r.limits)); };
  useEffect(() => { load(); }, []);
  const op = async (id: string, o: string) => {
    if (o === "ban" && !confirm("停用后立即下播,用户不能再开播。确认?")) return;
    try { await api(`/attune/hosts/${id}/${o}`, { body: {} }); load(); } catch (e) { alert(errText(e)); }
  };
  return (
    <div className="space-y-4">
      <PageTitle title="用户主播" sub="达标会员在前台创建的数字人主播。可以强制下播、停用,或单独调整某个用户可开通的主播数量。" />
      <div className="panel overflow-x-auto">
        <table className="w-full"><thead><tr>{["主播", "所属用户", "语言", "声音", "状态", "累计场次", "累计时长", "收到打赏(积分)", "创建", ""].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{list.map(({ host: h, ownerEmail, sessions, liveMinutes, giftCredits }) => (
            <tr key={h.id} className="border-t border-gray-50">
              <td className="td"><div className="flex items-center gap-2"><img src={h.avatarUrl} alt="" className="h-10 w-8 rounded object-cover" /><b>{h.name}</b></div></td>
              <td className="td">{ownerEmail}</td><td className="td">{LOCALE_LABEL[h.language] ?? h.language}</td>
              <td className="td text-xs">{h.renderMode === "video" ? "语音+口型视频" : h.renderMode === "tts" ? "AI 语音" : "浏览器朗读"}</td>
              <td className="td">{h.status === "live" ? <span className="text-rose-600">直播中</span> : h.status === "banned" ? "已停用" : "未开播"}</td>
              <td className="td">{sessions}</td><td className="td">{liveMinutes} 分钟</td><td className="td">{giftCredits}</td><td className="td text-xs">{dt(h.createdAt)}</td>
              <td className="td whitespace-nowrap">
                <a className="btn-line me-1" target="_blank" href={`${process.env.NEXT_PUBLIC_WEB_URL ?? "http://localhost:3000"}/live/${h.slug}`}>查看</a>
                {h.renderMode !== "browser" && <button className="btn-line me-1" onClick={() => setRenderOf(renderOf === h.id ? null : h.id)}>渲染</button>}
                {h.status === "live" && <button className="btn-line me-1" onClick={() => op(h.id, "stop")}>强制下播</button>}
                {h.status === "banned" ? <button className="btn-line" onClick={() => op(h.id, "unban")}>恢复</button> : <button className="btn-danger" onClick={() => op(h.id, "ban")}>停用</button>}
              </td>
            </tr>))}</tbody></table>
        {renderOf && <div className="p-3 text-sm"><RenderStatus hostId={renderOf} /></div>}
        {list.length === 0 && <p className="p-4 text-sm text-gray-400">还没有用户创建主播</p>}
      </div>
      <div className="panel space-y-3 p-4 text-sm">
        <h2 className="font-semibold">单独调整可开通数量</h2>
        <p className="text-xs text-gray-500">默认数量在"Attune 设置"里。这里给特定用户覆盖(填空 = 恢复默认)。</p>
        <div className="flex flex-wrap items-end gap-2">
          <label>用户邮箱<input className="field" value={f.query} onChange={(e) => setF({ ...f, query: e.target.value })} /></label>
          <label>可开通数量<input className="field w-24" value={f.maxHosts} onChange={(e) => setF({ ...f, maxHosts: e.target.value })} /></label>
          <label className="flex-1">备注<input className="field" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
          <button className="btn-dark" onClick={async () => { setMsg(""); try { await api("/attune/limits", { body: { query: f.query, maxHosts: f.maxHosts === "" ? null : Number(f.maxHosts), note: f.note } }); setMsg("已保存"); load(); } catch (e) { setMsg(errText(e)); } }}>保存</button>
        </div>
        {msg && <p>{msg}</p>}
        {limits.map((l) => <div key={l.userId} className="text-xs text-gray-600">{l.email}:{l.maxHosts} 个 {l.note ? `(${l.note})` : ""}</div>)}
      </div>
    </div>
  );
}
