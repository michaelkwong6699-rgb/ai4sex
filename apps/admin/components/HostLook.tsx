"use client";
import { useEffect, useState } from "react";
import { api, errText } from "@/lib/api";
import { uploadImage } from "@/lib/image";

interface Character { id: string; name: string; avatarUrl: string; ownerId?: string | null }

/**
 * 数字人的形象:直接用大众情人里某个角色的形象图,保证是同一张脸;角色以后换图,数字人自动跟着换。
 * 也可以上传同一个人换了衣服的照片(这时不再自动跟着换)。点「保存」才生效。
 */
export function HostLook({ avatarUrl, setAvatar }: { avatarUrl: string; setAvatar: (url: string) => void }) {
  const [list, setList] = useState<Character[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { api<{ characters: Character[] }>("/characters").then((r) => setList(r.characters.filter((c) => c.avatarUrl && !c.ownerId))).catch((e) => setErr(errText(e))); }, []);
  const linked = list.find((c) => c.avatarUrl === avatarUrl);

  async function upload(f: File | undefined) {
    if (!f) return;
    setBusy(true); setErr("");
    try { setAvatar(await uploadImage(f)); } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }

  return (
    <div className="flex gap-4" data-testid="host-look">
      <div className="aspect-[3/4] w-28 shrink-0 self-start overflow-hidden rounded bg-gray-100">{avatarUrl && <img src={avatarUrl} alt="" className="h-full w-full object-cover" />}</div>
      <div className="min-w-0 flex-1 space-y-2">
        <label className="block">形象用大众情人的哪个角色
          <select className="field" value={linked?.id ?? ""} data-testid="host-character" onChange={(e) => { const c = list.find((x) => x.id === e.target.value); if (c) setAvatar(c.avatarUrl); }}>
            <option value="" disabled>没有对应角色(单独的图片)</option>
            {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
        <p className="text-xs text-gray-500">{linked ? `和「${linked.name}」是同一张脸。角色以后换图,这里自动跟着换。` : "现在的图片和任何角色都对不上,请在上面选一个角色。"}</p>
        <label className="btn-line inline-block cursor-pointer">{busy ? "上传中…" : "上传同一个人的其他照片(可换衣服)"}<input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={busy} onChange={(e) => upload(e.target.files?.[0])} /></label>
        {err && <p className="text-xs text-rose-600" role="alert">{err}</p>}
        <label className="block">形象图片地址(3:4 半身像)<input className="field" value={avatarUrl} onChange={(e) => setAvatar(e.target.value)} /></label>
      </div>
    </div>
  );
}
