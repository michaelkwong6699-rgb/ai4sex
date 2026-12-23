"use client";
import { useEffect, useState } from "react";
import { api, errText } from "@/lib/api";
import { uploadImage } from "@/lib/image";
import { PageTitle } from "@/components/Layout";
import { I18nFields } from "@/components/I18nFields";

const EMPTY = { slug: "", name: "", persona: "", tagline: {}, greeting: {}, imagePrompt: "", avatarUrl: "", tags: [] as string[], isActive: true, sort: 0, categoryIds: [] as string[], age: 0, personality: "", knowledge: "", featured: false, voiceId: "" };
const EMPTY_CAT = { slug: "", name: {} as Record<string, string>, icon: "", sort: 20, isActive: true, hiddenCountries: [] as string[] };
const cn = (m: Record<string, string> | undefined) => m?.["zh-CN"] || m?.en || Object.values(m ?? {})[0] || "";

interface PortraitInfo { provider: string; model: string; live: boolean; usdPerImage: number; /** 正式网站上没接真实图片服务时为 false */ ready: boolean }
/** 还在用系统自带的示意头像(或没有头像) */
const noPhoto = (c: { avatarUrl?: string }) => !c.avatarUrl || c.avatarUrl.startsWith("/static/avatars/");
/** 没填网址标识时按名字生成:Luna → luna;中文名等没有英文字母的 → char-xxxxxx */
const slugFrom = (name: string) => {
  const s = name.normalize("NFD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "");
  return s.length >= 2 ? s : `char-${crypto.randomUUID().slice(0, 6)}`;
};

export default function Characters() {
  const [list, setList] = useState<any[]>([]);
  const [cats, setCats] = useState<any[]>([]);
  const [filter, setFilter] = useState("all");
  const [edit, setEdit] = useState<any | null>(null);
  const [editCat, setEditCat] = useState<any | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [voices, setVoices] = useState<{ id: string; label: string; gender: string }[]>([]);
  const [portrait, setPortrait] = useState<PortraitInfo | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [imgErr, setImgErr] = useState(""); // 上传 / 生成图片的错误,显示在图片下面
  const [batch, setBatch] = useState<{ done: number; total: number; failed: string[]; running: boolean } | null>(null);
  const load = () => {
    api("/characters").then((r) => setList(r.characters)).catch(() => {});
    api("/character-categories").then((r) => setCats(r.categories)).catch(() => {});
    api("/settings").then((r) => setVoices(r.settings.render.voices ?? [])).catch(() => {});
  };
  useEffect(() => { load(); api<PortraitInfo>("/portraits/status").then(setPortrait).catch(() => {}); }, []);
  const catName = (id: string) => { const c = cats.find((x) => x.id === id); return c ? `${c.icon} ${cn(c.name)}` : "?"; };
  const shown = filter === "all" ? list : filter === "none" ? list.filter((c) => !c.categoryIds?.length) : list.filter((c) => c.categoryIds?.includes(filter));

  async function save() {
    setErr("");
    if (!edit.name.trim()) return setErr("请填写「名字」");
    if (edit.persona.trim().length < 10) return setErr("请填写「人设」,至少 10 个字");
    try {
      const { id, createdAt, ownerId, sourceCreationId, ...body } = edit;
      await api(id ? `/characters/${id}` : "/characters", { method: id ? "PUT" : "POST", body: { ...body, slug: body.slug.trim() || slugFrom(body.name), sort: Number(body.sort), age: Number(body.age) || 0 } });
      setEdit(null); setImgErr(""); load();
    } catch (e) { setErr(errText(e)); }
  }
  async function saveCat() {
    setErr("");
    try {
      const { id, kind, createdAt, count, ...body } = editCat;
      await api(id ? `/character-categories/${id}` : "/character-categories", { method: id ? "PUT" : "POST", body: { ...body, sort: Number(body.sort) } });
      setEditCat(null); load();
    } catch (e) { setErr(errText(e)); }
  }
  async function delCat() {
    if (!confirm(`删除栏目「${cn(editCat.name)}」?角色本身不会删除,只是不再属于这个栏目。`)) return;
    try { await api(`/character-categories/${editCat.id}`, { method: "DELETE" }); setEditCat(null); load(); } catch (e) { setErr(errText(e)); }
  }
  async function pickImage(f: File | undefined) {
    if (!f) return;
    setBusy(true); setImgErr("");
    try { const url = await uploadImage(f); setEdit((e: any) => (e ? { ...e, avatarUrl: url } : e)); } catch (e) { setImgErr(errText(e)); } finally { setBusy(false); }
  }
  const cost = (n: number) => (portrait?.live ? `约 $${(n * portrait.usdPerImage).toFixed(2)}(${portrait.model})` : "模拟图,不花钱");
  /** 按编辑框里的外貌描述生成一张,先放进编辑框预览,点保存才生效 */
  async function drawPortrait() {
    if (!confirm(`生成 1 张写实形象图,${cost(1)}。生成后先预览,点「保存」才会换上。继续?`)) return;
    setDrawing(true); setImgErr("");
    const target = edit.id ?? null;
    try {
      const { url } = await api<{ url: string }>("/portraits", { body: { imagePrompt: edit.imagePrompt, age: Number(edit.age) || 0 } });
      setEdit((e: any) => (e && (e.id ?? null) === target ? { ...e, avatarUrl: url } : e));
    } catch (e) { setImgErr(errText(e)); } finally { setDrawing(false); }
  }
  const missing = list.filter(noPhoto);
  /** 给还在用示意头像的角色逐个生成,每个成功就直接换上;失败的留着旧头像,可以再点一次只补这些 */
  async function drawMissing() {
    if (!confirm(`给 ${missing.length} 个还没有写实图的角色各生成 1 张并直接换上,${cost(missing.length)}。继续?`)) return;
    const failed: string[] = [];
    setBatch({ done: 0, total: missing.length, failed, running: true });
    for (const [i, c] of missing.entries()) {
      try {
        const { character } = await api(`/characters/${c.id}/portrait`, { method: "POST" });
        setList((l) => l.map((x) => (x.id === c.id ? character : x)));
      } catch (e) { failed.push(`${c.name}:${errText(e)}`); }
      setBatch({ done: i + 1, total: missing.length, failed: [...failed], running: i + 1 < missing.length });
    }
  }
  const toggleCat = (id: string) => setEdit({ ...edit, categoryIds: edit.categoryIds.includes(id) ? edit.categoryIds.filter((x: string) => x !== id) : [...edit.categoryIds, id] });

  return (
    <div>
      <PageTitle title="角色管理 · 大众情人" sub="官方预设角色:用户一进站就能选来聊天(注册赠送的积分主要花在这里)。按分类展示,每个角色有自己的性格和知识库"
        right={<button className="btn-dark" data-testid="new-char" onClick={() => setEdit({ ...EMPTY, categoryIds: filter !== "all" && filter !== "none" ? [filter] : [] })}>+ 新建角色</button>} />

      <div className="panel mb-4 p-4">
        <div className="mb-2 flex items-center justify-between">
          <b className="text-sm">分类与栏目</b>
          <button className="btn-line" data-testid="new-cat" onClick={() => setEditCat({ ...EMPTY_CAT })}>+ 新建特殊栏目</button>
        </div>
        <p className="mb-3 text-xs text-gray-500">女 / 男 / 跨性别是内置分类,可以改名、调顺序、隐藏,不能删除。特殊栏目(例如「二次元」「倾听陪伴」「节日限定」)可以随意新建和删除。一个角色可以同时属于多个分类。隐藏的分类,网站和 Bot 都不显示;只属于隐藏分类的角色也不显示。</p>
        <div className="flex flex-wrap gap-2 text-sm">
          <button className={`rounded-full border px-3 py-1 ${filter === "all" ? "border-gray-900 bg-gray-900 text-white" : ""}`} onClick={() => setFilter("all")}>全部 {list.length}</button>
          {cats.map((c) => (
            <span key={c.id} className={`inline-flex items-center rounded-full border ${filter === c.id ? "border-gray-900 bg-gray-900 text-white" : ""} ${c.isActive ? "" : "opacity-50"}`}>
              <button className="py-1 ps-3" data-testid={`filter-${c.slug}`} onClick={() => setFilter(c.id)}>{c.icon} {cn(c.name)} {c.count}{c.kind === "special" ? " · 栏目" : ""}{c.isActive ? "" : " · 已隐藏"}{c.hiddenCountries?.length ? ` · ${c.hiddenCountries.length} 个地区不显示` : ""}</button>
              <button className="px-2 py-1 text-xs underline" data-testid={`edit-cat-${c.slug}`} onClick={() => setEditCat({ ...c })}>编辑</button>
            </span>
          ))}
          <button className={`rounded-full border px-3 py-1 ${filter === "none" ? "border-gray-900 bg-gray-900 text-white" : ""}`} onClick={() => setFilter("none")}>未分类 {list.filter((c) => !c.categoryIds?.length).length}</button>
        </div>
      </div>

      <div className="panel mb-4 flex flex-wrap items-center gap-3 p-4 text-sm" data-testid="portrait-panel">
        <div className="min-w-0 flex-1">
          <b>写实形象图</b>
          <p className="text-xs text-gray-500">按每个角色的「照片 / 视频提示词」生成一张写实照片当头像。{portrait && (portrait.live ? `图片服务:${portrait.provider} · ${portrait.model},每张约 $${portrait.usdPerImage}` : (portrait.ready ? "现在是模拟模式:出来的是占位图,不花钱" : "还没有接上真实的图片服务,暂时不能生成,可以先上传图片"))}</p>
          {batch && <p className="mt-1 text-xs" role="status" data-testid="portrait-progress">{batch.running ? "正在生成" : "已完成"} {batch.done} / {batch.total}{batch.failed.length ? `,失败 ${batch.failed.length} 个(旧头像没动):${batch.failed.join(";")}` : ""}</p>}
        </div>
        <button className="btn-line" data-testid="portrait-batch" disabled={!portrait?.ready || !missing.length || !!batch?.running} onClick={drawMissing}>{missing.length ? `给 ${missing.length} 个角色生成` : "都有写实图了"}</button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {shown.map((c) => (
          <div key={c.id} className="panel overflow-hidden" data-testid={`admin-char-${c.slug}`}>
            {c.avatarUrl && <img src={c.avatarUrl} className="h-40 w-full object-cover" alt="" />}
            <div className="p-3 text-sm">
              <div className="flex justify-between"><b>{c.name}{c.age ? <span className="ms-1 font-normal text-gray-500">{c.age} 岁</span> : null}{c.featured ? " 🔥" : ""}</b><span className={c.isActive ? "text-emerald-600" : "text-gray-400"}>{c.isActive ? "上架" : "下架"}</span></div>
              <div className="text-xs text-gray-500">/{c.slug} · 排序 {c.sort}</div>
              <div className="mt-1 flex flex-wrap gap-1">{(c.categoryIds ?? []).map((id: string) => <span key={id} className="rounded bg-gray-100 px-1.5 text-xs">{catName(id)}</span>)}</div>
              <div className="mt-1 line-clamp-2 text-xs text-gray-600">{c.tagline?.["zh-CN"] ?? c.tagline?.en}</div>
              <div className="mt-1 text-xs text-gray-400">知识库 {c.knowledge ? c.knowledge.split("\n").filter(Boolean).length : 0} 条 · 性格{c.personality ? "已填" : "未填"}</div>
              <button className="btn-line mt-2" onClick={() => setEdit({ ...EMPTY, ...c, categoryIds: c.categoryIds ?? [] })}>编辑</button>
            </div>
          </div>
        ))}
      </div>

      {editCat && (
        <div className="fixed inset-0 z-30 flex justify-end bg-black/30">
          <div className="h-full w-full max-w-xl space-y-3 overflow-y-auto bg-white p-6">
            <h2 className="text-lg font-bold">{editCat.id ? (editCat.kind === "gender" ? "编辑内置分类" : "编辑特殊栏目") : "新建特殊栏目"}</h2>
            <div className="grid grid-cols-3 gap-2">
              <label className="text-sm">图标(emoji)<input className="field" data-testid="cat-icon" value={editCat.icon} onChange={(e) => setEditCat({ ...editCat, icon: e.target.value })} placeholder="🌸" /></label>
              <label className="text-sm">标识<input className="field" data-testid="cat-slug" disabled={editCat.kind === "gender"} value={editCat.slug} onChange={(e) => setEditCat({ ...editCat, slug: e.target.value })} placeholder="如 anime" /></label>
              <label className="text-sm">排序<input className="field" type="number" value={editCat.sort} onChange={(e) => setEditCat({ ...editCat, sort: e.target.value })} /></label>
            </div>
            <I18nFields label="名称" testId="cat-name" value={editCat.name} onChange={(v) => setEditCat({ ...editCat, name: v })} />
            <label className="block text-sm">在这些国家 / 地区不显示(两位国家代码,逗号分隔,例如 AE,SA;留空 = 全部显示)
              <input className="field" data-testid="cat-countries" value={(editCat.hiddenCountries ?? []).join(",")} onChange={(e) => setEditCat({ ...editCat, hiddenCountries: e.target.value.split(",").map((s: string) => s.trim().toUpperCase()).filter(Boolean) })} />
            </label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={editCat.isActive} onChange={(e) => setEditCat({ ...editCat, isActive: e.target.checked })} /> 显示(取消 = 网站和 Bot 都隐藏这个分类)</label>
            {err && <p className="text-sm text-rose-600">{err}</p>}
            <div className="flex gap-2">
              <button className="btn-dark" data-testid="save-cat" onClick={saveCat}>保存</button>
              <button className="btn-line" onClick={() => { setEditCat(null); setErr(""); }}>取消</button>
              {editCat.id && editCat.kind === "special" && <button className="btn-line ms-auto text-rose-600" onClick={delCat}>删除栏目</button>}
            </div>
          </div>
        </div>
      )}

      {edit && (
        <div className="fixed inset-0 z-30 flex justify-end bg-black/30">
          <div className="h-full w-full max-w-2xl space-y-3 overflow-y-auto bg-white p-6">
            <h2 className="text-lg font-bold">{edit.id ? "编辑角色" : "新建角色"}</h2>
            <div className="flex gap-4">
              <div className="w-32 shrink-0">
                <div className="mb-1 aspect-[3/4] w-32 overflow-hidden rounded bg-gray-100">{edit.avatarUrl && <img src={edit.avatarUrl} alt="" className="h-full w-full object-cover" />}</div>
                <label className="btn-line block cursor-pointer text-center text-xs">{busy ? "上传中…" : "上传头像"}<input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" data-testid="avatar-file" onChange={(e) => pickImage(e.target.files?.[0])} /></label>
                <button type="button" className="btn-line mt-1 w-full text-xs" disabled={!portrait?.ready || drawing || !edit.imagePrompt.trim()} data-testid="portrait-one" onClick={drawPortrait}>{drawing ? "生成中…" : "AI 生成写实图"}</button>
                {imgErr && <p className="mt-1 text-xs text-rose-600" role="alert" data-testid="image-error">{imgErr}</p>}
                <div className="mt-1 text-[11px] text-gray-400">建议竖图 3:4;大图会自动缩小。AI 生成要先填下面的「照片 / 视频提示词」</div>
              </div>
              <div className="flex-1 space-y-2">
                <div className="grid grid-cols-3 gap-2">
                  <label className="text-sm">名字<input className="field" data-testid="char-name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
                  <label className="text-sm">网址标识<input className="field" data-testid="char-slug" value={edit.slug} onChange={(e) => setEdit({ ...edit, slug: e.target.value })} placeholder="留空自动生成" /></label>
                  <label className="text-sm">年龄(≥18,0=不显示)<input className="field" data-testid="char-age" type="number" min={0} value={edit.age} onChange={(e) => setEdit({ ...edit, age: e.target.value })} /></label>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="text-sm">排序<input className="field" type="number" value={edit.sort} onChange={(e) => setEdit({ ...edit, sort: e.target.value })} /></label>
                  <label className="col-span-2 text-sm">头像地址<input className="field" value={edit.avatarUrl} onChange={(e) => setEdit({ ...edit, avatarUrl: e.target.value })} placeholder="上传后自动填写,也可填 https://…" /></label>
                </div>
              </div>
            </div>
            <div className="text-sm">
              <div className="mb-1 font-medium">分类(可多选)</div>
              <div className="flex flex-wrap gap-2">
                {cats.map((c) => (
                  <label key={c.id} className={`flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1 ${edit.categoryIds.includes(c.id) ? "border-gray-900 bg-gray-900 text-white" : ""}`}>
                    <input type="checkbox" className="hidden" data-testid={`char-cat-${c.slug}`} checked={edit.categoryIds.includes(c.id)} onChange={() => toggleCat(c.id)} />{c.icon} {cn(c.name)}
                  </label>
                ))}
              </div>
            </div>
            <I18nFields label="一句话简介" value={edit.tagline} onChange={(v) => setEdit({ ...edit, tagline: v })} />
            <I18nFields label="开场白(用户第一次进聊天时看到)" value={edit.greeting} onChange={(v) => setEdit({ ...edit, greeting: v })} multiline />
            <label className="block text-sm">人设(系统提示词,建议英文;模型会用用户的语言回复)<textarea className="field h-28" data-testid="char-persona" value={edit.persona} onChange={(e) => setEdit({ ...edit, persona: e.target.value })} /></label>
            <label className="block text-sm">性格(说话方式、脾气、口头禅、喜欢 / 讨厌什么)<textarea className="field h-24" data-testid="char-personality" value={edit.personality} onChange={(e) => setEdit({ ...edit, personality: e.target.value })} /></label>
            <label className="block text-sm">知识库(关于这个角色的事实,一行一条:家乡、工作、家人、宠物、爱吃什么、梦想……角色聊天时会按这些回答,不会前后矛盾)
              <textarea className="field h-36 font-mono text-xs" data-testid="char-knowledge" value={edit.knowledge} onChange={(e) => setEdit({ ...edit, knowledge: e.target.value })} placeholder={"Lives in Vancouver with a grey cat called Mochi.\nWorks as an illustrator, mostly at night."} />
              <span className="text-xs text-gray-400">{edit.knowledge.split("\n").filter((l: string) => l.trim()).length} 条</span>
            </label>
            <label className="block text-sm">语音回复的音色(用户要求语音回复或发语音时用;音色列表在「知音 → 语音与数字人视频」里维护)
              <select className="field" value={edit.voiceId ?? ""} onChange={(e) => setEdit({ ...edit, voiceId: e.target.value })} data-testid="char-voice">
                <option value="">按人设自动选(女声 / 男声)</option>
                {voices.map((v) => <option key={v.id} value={v.id}>{v.label}({v.gender === "male" ? "男" : "女"})</option>)}
              </select>
            </label>
            <label className="block text-sm">照片 / 视频提示词(写清外貌,建议英文,不要写真人名字;生成形象图和用户要照片、短片时都会用到)<textarea className="field h-16" data-testid="char-image-prompt" placeholder="26 year old woman, long red hair, green eyes, denim jacket, seaside town" value={edit.imagePrompt} onChange={(e) => setEdit({ ...edit, imagePrompt: e.target.value })} /></label>
            <label className="block text-sm">标签(逗号分隔,内部使用)<input className="field" value={edit.tags.join(",")} onChange={(e) => setEdit({ ...edit, tags: e.target.value.split(",").map((s: string) => s.trim()).filter(Boolean) })} /></label>
            <div className="flex gap-6 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" checked={edit.isActive} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} /> 上架</label>
              <label className="flex items-center gap-2"><input type="checkbox" data-testid="char-featured" checked={edit.featured} onChange={(e) => setEdit({ ...edit, featured: e.target.checked })} /> 🔥 热门(排在前面,Telegram Bot 欢迎页直接显示)</label>
            </div>
            {err && <p className="text-sm text-rose-600">{err}</p>}
            <div className="flex gap-2"><button className="btn-dark" data-testid="save-char" onClick={save}>保存</button><button className="btn-line" onClick={() => { setEdit(null); setErr(""); setImgErr(""); }}>取消</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
