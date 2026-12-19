"use client";
import { useEffect, useState } from "react";
import { api, errText, LOCALE_LABEL } from "@/lib/api";
import { HostEditor, PERS } from "@/components/HostEditor";
import { PageTitle } from "@/components/Layout";

const EMPTY = { slug: "", name: "", avatarUrl: "", gender: "female", ethnicity: "", language: "en", replyLanguage: "auto", personality: "sweet", persona: "", voice: { rate: 1, pitch: 1 }, renderMode: "video", sceneKey: "studio", actionMedia: {}, script: [{ text: "", action: "idle" }], knowledge: [{ title: "", content: "" }], greeting: "", thankTemplate: "", replyIntervalSec: 8, isActive: true, sort: 0 };

export default function OfficialHosts() {
  const [list, setList] = useState<any[]>([]);
  const [lib, setLib] = useState<any>(null);
  const [edit, setEdit] = useState<any | null>(null);
  const [err, setErr] = useState("");
  const load = () => api("/attune/hosts?kind=official").then((r) => setList(r.hosts));
  useEffect(() => { load(); api("/attune/libraries").then(setLib); }, []);
  async function save() {
    setErr("");
    try {
      const { id, createdAt, updatedAt, ownerId, status, liveSince, sessionId, ...b } = edit;
      const body = { ...b, script: b.script.filter((s: any) => s.text.trim()), knowledge: b.knowledge.filter((k: any) => k.content.trim()), actionMedia: Object.fromEntries(Object.entries(b.actionMedia).filter(([, v]) => v)) };
      await api(id ? `/attune/hosts/${id}` : "/attune/hosts", { method: id ? "PUT" : "POST", body });
      setEdit(null); load();
    } catch (e) { setErr(errText(e)); }
  }
  const op = async (id: string, o: string) => { try { await api(`/attune/hosts/${id}/${o}`, { body: {} }); load(); } catch (e) { alert(errText(e)); } };
  return (
    <div>
      <PageTitle title="官方数字人" sub="后台安排的数字人主播:形象、种族、语言、性格、声音、场景、动作、循环口播与知识库。开播后 24 小时循环,不计费。" right={<button className="btn-dark" onClick={() => setEdit(structuredClone(EMPTY))}>+ 新建数字人</button>} />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {list.map(({ host: h, sessions, liveMinutes, giftCredits }) => (
          <div key={h.id} className="panel flex gap-3 p-3 text-sm">
            <img src={h.avatarUrl} alt="" className="h-28 w-20 rounded-lg object-cover" />
            <div className="flex-1 space-y-1">
              <div className="flex items-center gap-2"><b>{h.name}</b><span className={`rounded px-1.5 text-xs ${h.status === "live" ? "bg-rose-600 text-white" : "bg-gray-100"}`}>{h.status === "live" ? "直播中" : h.status === "banned" ? "停用" : "未开播"}</span></div>
              <div className="text-xs text-gray-500">/{h.slug} · {LOCALE_LABEL[h.language] ?? h.language} · {PERS[h.personality] ?? h.personality} · {h.script.length} 句口播 · {h.knowledge.length} 份资料</div>
              <div className="text-xs text-gray-500">累计 {sessions} 场 · {liveMinutes} 分钟 · 打赏 {giftCredits} 积分</div>
              <div className="flex flex-wrap gap-1 pt-1">
                <button className="btn-line" onClick={() => setEdit({ ...h, knowledge: h.knowledge.length ? h.knowledge : [{ title: "", content: "" }] })}>编辑</button>
                {h.status === "live" ? <button className="btn-line" onClick={() => op(h.id, "stop")}>下播</button> : <button className="btn-dark" onClick={() => op(h.id, "live")} disabled={h.status === "banned"}>开播</button>}
                <a className="btn-line" href={`${process.env.NEXT_PUBLIC_WEB_URL ?? "http://localhost:3000"}/live/${h.slug}`} target="_blank">预览</a>
              </div>
            </div>
          </div>
        ))}
      </div>
      {edit && lib && <HostEditor edit={edit} setEdit={setEdit} lib={lib} onSave={save} err={err} />}
    </div>
  );
}
