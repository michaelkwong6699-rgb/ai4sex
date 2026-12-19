"use client";
import { useEffect, useState } from "react";
import { api, dt } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

const SIZE: Record<string, string> = { single: "单人", duo: "双人", trio: "三人", group: "多人" };
const ST: Record<string, string> = { queued: "排队", running: "生成中", done: "完成", failed: "失败(已退还)" };
export default function Creations() {
  const [q, setQ] = useState({ status: "", kind: "" });
  const [d, setD] = useState<{ creations: any[]; stats: any[] } | null>(null);
  useEffect(() => { api(`/canvas/creations?${new URLSearchParams(Object.entries(q).filter(([, v]) => v))}`).then(setD); }, [q]);
  const sum = (kind: string, size: string) => d?.stats.filter((s) => s.kind === kind && s.size === size && s.status === "done").reduce((a, b) => a + b.n, 0) ?? 0;
  const credits = d?.stats.filter((s) => s.status === "done").reduce((a, b) => a + b.credits, 0) ?? 0;
  const failRate = (() => { const all = d?.stats.reduce((a, b) => a + b.n, 0) ?? 0; const f = d?.stats.filter((s) => s.status === "failed").reduce((a, b) => a + b.n, 0) ?? 0; return all ? Math.round((f / all) * 1000) / 10 : 0; })();
  return (
    <div>
      <PageTitle title="画布作品" sub="近 30 天统计 + 最新作品(失败的已自动退还积分)" />
      <div className="mb-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {(["single", "duo", "trio", "group"] as const).map((s) => (
          <div key={s} className="panel p-3 text-sm"><div className="text-gray-500">{SIZE[s]}</div><div>🖼 {sum("image", s)} · 🎬 {sum("video", s)}</div></div>
        ))}
        <div className="panel p-3 text-sm"><div className="text-gray-500">消耗积分</div><div className="font-bold">{credits}</div></div>
        <div className="panel p-3 text-sm"><div className="text-gray-500">失败率</div><div className={`font-bold ${failRate > 10 ? "text-rose-600" : ""}`}>{failRate}%</div></div>
      </div>
      <div className="mb-3 flex gap-2">
        <select className="field max-w-36" value={q.kind} onChange={(e) => setQ({ ...q, kind: e.target.value })}><option value="">图片 + 视频</option><option value="image">图片</option><option value="video">视频</option></select>
        <select className="field max-w-36" value={q.status} onChange={(e) => setQ({ ...q, status: e.target.value })}><option value="">全部状态</option>{Object.entries(ST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        {d?.creations.map((c) => (
          <div key={c.id} className="panel overflow-hidden text-xs">
            <div className="flex aspect-[3/4] items-center justify-center bg-gray-100">
              {c.status === "done" && c.mediaUrl ? (c.kind === "video" ? <video src={c.mediaUrl} controls className="h-full w-full object-cover" /> : <img src={c.mediaUrl} alt="" className="h-full w-full object-cover" />) : <span className="text-gray-400">{ST[c.status]}</span>}
            </div>
            <div className="space-y-0.5 p-2">
              <div>{c.kind === "video" ? `🎬 ${c.seconds}s ${c.resolution}` : "🖼 图片"} · {SIZE[c.size]}{c.size === "group" ? ` ${c.persons}人` : ""}</div>
              <div className="text-gray-500">{c.creditsCost} 积分 · {ST[c.status]}{c.error ? `(${c.error})` : ""}</div>
              <div className="text-gray-400">{dt(c.createdAt)}</div>
              <details><summary className="cursor-pointer text-gray-500">提示词</summary><p className="text-[11px] text-gray-600">{c.prompt}</p></details>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
