import { PromptButton } from './Prompts.jsx';
import { LinkedAccounts, useOauthNotice } from './Human.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, post, put, del, useT, useSession, useLoad, useErr, toast, Switch, Field, Modal, Icon, fmtTime, fmtNum, copy, Disclaimer, checkRefs, RefQuota, RefMedia, REF_ACCEPT, MAX_REFS, isVideoFile } from '../lib.jsx';
import { LANGS } from '../i18n/dict.js';
import Stage from '../Stage.jsx';
import { PosePanel, PosePicker } from './Pose.jsx';
import { InstallCard } from '../Pwa.jsx';
import { OutputPanel } from './Output.jsx';
import { RefPickButton } from './RefLib.jsx';
import { LoraPanel } from './Lora.jsx';

const LANG_OPTS = LANGS;
const PRESET_TAGS = ['idle', 'idle_small', 'wave', 'heart', 'nod', 'laugh', 'think', 'surprised', 'clap', 'bow', 'wai', 'hand_on_heart', 'finger_heart', 'dance', 'point'];
const VIEWS = ['front', 'three_quarter', 'side', 'half_body', 'full_body', 'expression', 'outfit'];
const PLATFORMS = ['site', 'douyin', 'tiktok', 'facebook', 'youtube', 'twitch', 'telegram', 'other'];
const PageHead = ({ title, sub, children }) => <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="row">{children}</div></div>;
const Empty = ({ title, sub, children }) => <div className="empty"><h3>{title}</h3><p>{sub}</p>{children && <div style={{ marginTop: 16 }}>{children}</div>}</div>;
const img = (f) => '/media/uploads/' + f;

// ============================== Home ==============================
export function Home() {
  const { t } = useT();
  const { me, refresh } = useSession();
  // A feature locked by the member's tier (Ai4Sex bridge) answers 403: show it as empty instead of loading forever
  const [d] = useLoad(() => Promise.all(['/characters', '/kbs', '/rooms'].map((p) => api(p).catch(() => []))), []);
  if (!d) return <p className="muted">{t('common.loading')}</p>;
  const [chars, kbs, rooms] = d;
  const steps = [
    { k: 'home.s1', done: chars.some((c) => c.images.length), to: '/app/characters' },
    { k: 'home.s2', done: kbs.some((k) => k.docs > 0), to: '/app/knowledge' },
    { k: 'home.s3', done: rooms.length > 0, to: '/app/rooms' },
    { k: 'home.s4', done: rooms.some((r) => r.status === 'live'), to: rooms[0] ? '/app/rooms/' + rooms[0].id : '/app/rooms' },
  ];
  const read = async (a) => { if (!a.read) { await post(`/announcements/${a.id}/read`); refresh(); } };
  return <>
    <PageHead title={t('home.hello', { name: me.user.name })} sub={t('home.sub')} />
    {me.announcements.filter((a) => a.pinned && !a.read).map((a) => <div key={a.id} className="notice gold" style={{ marginBottom: 16 }}>
      <div className="grow"><b>{a.title}</b><div className="muted" style={{ whiteSpace: 'pre-wrap' }}>{a.body}</div></div><button className="btn sm" onClick={() => read(a)}>{t('common.gotIt')}</button></div>)}
    {!me.caps.llm && <div className="notice" style={{ marginBottom: 16 }}>{t('home.basicMode')}</div>}
    <div className="grid g4" style={{ marginBottom: 22 }}>
      <div className="card kpi"><div className="label">{t('home.balance')}</div><div className="value">{fmtNum(me.balance)}</div><Link to="/app/billing" className="small" style={{ color: 'var(--gold)', fontWeight: 600 }}>{t('billing.topup')} →</Link></div>
      <div className="card kpi"><div className="label">{t('home.liveNow')}</div><div className="value">{rooms.filter((r) => r.status === 'live').length}<span className="muted" style={{ fontSize: 15 }}> / {rooms.length}</span></div></div>
      <div className="card kpi"><div className="label">{t('nav.characters')}</div><div className="value">{chars.length}</div></div>
      <div className="card kpi"><div className="label">{t('home.kbDocs')}</div><div className="value">{kbs.reduce((a, k) => a + k.docs, 0)}</div></div>
    </div>
    <div className="card" style={{ marginBottom: 22 }}>
      <div className="card-head"><h2>{t('home.steps')}</h2><span className="muted small">{steps.filter((s) => s.done).length} / 4</span></div>
      <div className="steps">{steps.map((s, i) => <Link to={s.to} key={s.k} className={'step' + (s.done ? ' done' : '')}><div className="n">{s.done ? '✓' : i + 1}</div><div><b>{t(s.k)}</b><div className="muted small">{t(s.k + 'd')}</div></div></Link>)}</div>
    </div>
    <div className="grid g2">
      <div className="card"><div className="card-head"><h2>{t('nav.rooms')}</h2><Link className="btn sm" to="/app/rooms">{t('common.all')}</Link></div>
        {rooms.length ? <div className="col">{rooms.slice(0, 5).map((r) => <Link key={r.id} to={'/app/rooms/' + r.id} className="row between" style={{ padding: '8px 0' }}><span><b>{r.name}</b> <span className="muted small">· {r.character?.name}</span></span>{r.status === 'live' ? <span className="badge live">LIVE</span> : <span className="badge">{t('room.idle')}</span>}</Link>)}</div>
          : <p className="muted">{t('rooms.empty')}</p>}</div>
      <div className="card"><div className="card-head"><h2>{t('home.announcements')}</h2></div>
        {me.announcements.length ? <div className="col">{me.announcements.slice(0, 5).map((a) => <div key={a.id} onClick={() => read(a)} style={{ padding: '6px 0', cursor: 'pointer' }}>
          <div className="row"><b>{a.title}</b>{!a.read && <span className="badge gold">{t('common.new')}</span>}</div><div className="muted small" style={{ whiteSpace: 'pre-wrap' }}>{a.body}</div></div>)}</div>
          : <p className="muted">{t('home.noAnn')}</p>}</div>
    </div>
  </>;
}

// ============================== Characters ==============================
export function Characters() {
  const { t } = useT();
  const nav = useNavigate();
  const [list] = useLoad(() => api('/characters'), []);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', lang: 'zh', persona: '' });
  const create = async () => { const c = await post('/characters', f); nav('/app/characters/' + c.id); };
  return <>
    <PageHead title={t('nav.characters')} sub={t('chars.sub')}><button className="btn primary" onClick={() => setOpen(true)}><Icon name="plus" size={16} />{t('chars.new')}</button></PageHead>
    <Disclaimer />
    {!list ? <p className="muted">{t('common.loading')}</p> : !list.length ? <Empty title={t('chars.emptyT')} sub={t('chars.emptyS')}><button className="btn primary" onClick={() => setOpen(true)}>{t('chars.new')}</button></Empty> :
      <div className="grid g4">{list.map((c) => {
        const p = c.images.find((i) => i.is_primary) || c.images[0];
        return <Link key={c.id} to={'/app/characters/' + c.id} className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ aspectRatio: '3/4', background: 'var(--gold-soft)', display: 'grid', placeItems: 'center' }}>{p ? <img src={img(p.file)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span className="muted">{t('chars.noImage')}</span>}</div>
          <div style={{ padding: 14 }}><b>{c.name}</b><div className="muted small">{LANG_OPTS.find((l) => l.code === c.lang)?.label} · {t('chars.counts', { i: c.images.length, a: c.clips.length })}</div></div>
        </Link>;
      })}</div>}
    {open && <Modal title={t('chars.new')} onClose={() => setOpen(false)} footer={<><button className="btn" onClick={() => setOpen(false)}>{t('common.cancel')}</button><button className="btn primary" disabled={!f.name} onClick={create}>{t('common.create')}</button></>}>
      <Field label={t('chars.name')}><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label={t('chars.lang')}><select className="input" value={f.lang} onChange={(e) => setF({ ...f, lang: e.target.value })}>{LANG_OPTS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field>
      <Field label={t('chars.persona')} hint={t('chars.personaHint')}><textarea className="input" value={f.persona} onChange={(e) => setF({ ...f, persona: e.target.value })} /></Field>
    </Modal>}
  </>;
}

export function CharacterEdit() {
  const { t } = useT();
  const { id } = useParams();
  const nav = useNavigate();
  const onErr = useErr();
  const { me } = useSession();
  const [c, reload, setC] = useLoad(() => api('/characters/' + id), [id]);
  const [kbs] = useLoad(() => api('/kbs'), []);
  const [tab, setTab] = useState('images');
  const [busy, setBusy] = useState(false);
  const [addAct, setAddAct] = useState(null);
  const fileRef = useRef(null);
  useEffect(() => { const timer = c && c.clips.some((x) => x.status === 'generating') ? setInterval(reload, 8000) : null; return () => clearInterval(timer); }, [c, reload]);
  if (!c) return <p className="muted">{t('common.loading')}</p>;
  const save = async () => { try { setC(await put('/characters/' + id, c)); toast(t('common.saved')); } catch (e) { onErr(e); } };
  const upload = async (files) => {
    if (!files.length) return; setBusy(true);
    const bad = checkRefs(files, c.images); if (bad) { setBusy(false); return onErr(bad); }
    const fd = new FormData(); [...files].forEach((f) => fd.append('files', f));
    try { setC(await api(`/characters/${id}/images`, { method: 'POST', form: fd })); } catch (e) { onErr(e); } finally { setBusy(false); }
  };
  const preview = () => { try { const u = new SpeechSynthesisUtterance(t('chars.voiceSample', { name: c.name })); u.lang = c.lang === 'zh' ? 'zh-CN' : c.lang; const v = speechSynthesis.getVoices().find((x) => x.name === c.voice); if (v) u.voice = v; speechSynthesis.speak(u); } catch {} };
  return <>
    <PageHead title={c.name} sub={t('chars.editSub')}>
      <button className="btn danger" onClick={async () => { if (confirm(t('common.confirmDelete'))) { await del('/characters/' + id); nav('/app/characters'); } }}>{t('common.delete')}</button>
    </PageHead>
    <Disclaimer />
    <div className="tabs">{['images', 'actions', 'basic', 'voice'].map((k) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t('chars.tab.' + k)}</button>)}</div>

    {tab === 'images' && <div className="card">
      <div className="card-head"><div><h2>{t('chars.refImages')}</h2><p className="muted small" style={{ marginTop: 4 }}>{t('chars.refHint')}</p></div><span className={'badge ' + (c.images.length >= 3 ? 'ok' : 'warn')}>{c.images.length} / {MAX_REFS}</span></div>
      <div className="thumbs">
        {c.images.map((i) => <div key={i.id} className={'thumb' + (i.is_primary ? ' primary' : '')}>
          <RefMedia src={img(i.file)} video={i.kind === 'video'} />
          <div className="tag">{i.is_primary ? <span className="badge gold">★ {t('chars.primary')}</span> : i.view ? <span className="badge">{t('view.' + i.view)}</span> : null}</div>
          <div className="acts" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <select className="input" style={{ height: 28, fontSize: 12 }} value={i.view} onChange={async (e) => setC(await put(`/characters/${id}/images/${i.id}`, { view: e.target.value }))}>
              <option value="">{t('chars.viewPick')}</option>{VIEWS.map((v) => <option key={v} value={v}>{t('view.' + v)}</option>)}</select>
            <div className="row gap-sm">{!i.is_primary && i.kind !== 'video' && <button className="btn sm grow" onClick={async () => setC(await put(`/characters/${id}/images/${i.id}`, { primary: true }))}>★</button>}
              <button className="btn sm danger grow" onClick={async () => { await del(`/characters/${id}/images/${i.id}`); reload(); }}>✕</button></div>
          </div>
        </div>)}
        {c.images.length < MAX_REFS && <div className="dropzone" onClick={() => fileRef.current.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files); }}>
          <div><Icon name="plus" size={22} /><div className="small" style={{ marginTop: 6 }}>{busy ? t('common.uploading') : t('chars.addImages')}</div></div></div>}
      </div>
      <RefQuota items={c.images} />
      <input ref={fileRef} type="file" accept={REF_ACCEPT} multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
      <div className="notice gold" style={{ marginTop: 16 }}><div><b>{t('chars.tipsT')}</b><div className="small">{t('chars.tips')}</div></div></div>
    </div>}

    {tab === 'actions' && <ActionsTab c={c} me={me} reload={reload} setC={setC} onAdd={(kind) => setAddAct({ kind, tag: kind === 'default' ? 'idle' : 'wave', name: '', keywords: '', prompt: '', mode: me.caps.video ? 'ai' : 'upload', versions: 2 })} />}

    {tab === 'basic' && <div className="card col gap-lg" style={{ maxWidth: 720 }}>
      <Field label={t('chars.name')}><input className="input" value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} /></Field>
      <Field label={t('chars.lang')}><select className="input" value={c.lang} onChange={(e) => setC({ ...c, lang: e.target.value })}>{LANG_OPTS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field>
      <Field label={t('chars.persona')} hint={t('chars.personaHint')}><textarea className="input" rows={6} value={c.persona} onChange={(e) => setC({ ...c, persona: e.target.value })} /></Field>
      <Field label={t('nav.knowledge')} hint={t('chars.kbHint')}>
        <div className="chips">{(kbs || []).map((k) => { const on = c.kb_ids.includes(k.id); return <button key={k.id} className={'btn sm' + (on ? ' primary' : '')} onClick={() => setC({ ...c, kb_ids: on ? c.kb_ids.filter((x) => x !== k.id) : [...c.kb_ids, k.id] })}>{on ? '✓ ' : ''}{k.name}</button>; })}
          {kbs && !kbs.length && <Link to="/app/knowledge" className="small" style={{ color: 'var(--gold)' }}>{t('kb.new')} →</Link>}</div>
      </Field>
      <div><button className="btn primary" onClick={save}>{t('common.save')}</button></div>
    </div>}

    {tab === 'voice' && <div className="card col gap-lg" style={{ maxWidth: 720 }}>
      <Field label={t('chars.voice')} hint={me.caps.tts ? t('chars.voiceHintApi') : t('chars.voiceHintBrowser')}>
        <div className="row"><input className="input grow" value={c.voice} placeholder={me.caps.tts ? 'alloy / nova / …' : ''} onChange={(e) => setC({ ...c, voice: e.target.value })} list="voices" />
          {!me.caps.tts && <button className="btn" onClick={preview}>▶ {t('chars.preview')}</button>}</div>
        <datalist id="voices">{(typeof speechSynthesis !== 'undefined' ? speechSynthesis.getVoices() : []).map((v) => <option key={v.name} value={v.name}>{v.lang}</option>)}</datalist>
      </Field>
      <div className="notice small">{t('chars.voiceConsent')}</div>
      <div><button className="btn primary" onClick={save}>{t('common.save')}</button></div>
    </div>}

    {addAct && <ActionModal c={c} me={me} value={addAct} onClose={() => setAddAct(null)} onDone={(x) => { setC(x); setAddAct(null); }} />}
  </>;
}

function ActionsTab({ c, me, reload, setC, onAdd }) {
  const { t } = useT();
  const [pv, setPv] = useState(null);
  const groups = [['default', c.clips.filter((x) => x.tag === 'idle')], ['trigger', c.clips.filter((x) => x.tag !== 'idle')]];
  const patch = async (x, body) => { await put('/clips/' + x.id, body); reload(); };
  const move = async (list, i, d) => { const ids = list.map((x) => x.id); [ids[i], ids[i + d]] = [ids[i + d], ids[i]]; const all = [...ids, ...c.clips.filter((x) => !ids.includes(x.id)).map((x) => x.id)]; setC(await post(`/characters/${c.id}/clips/reorder`, { ids: all })); };
  return <div className="col gap-lg">
    <p className="muted">{t('chars.actHint2')}</p>
    {groups.map(([kind, list]) => <div className="card" key={kind}>
      <div className="card-head"><div><h2>{t('act.kind.' + kind)} · {list.length}</h2><p className="muted small" style={{ marginTop: 4 }}>{t('act.kind.' + kind + 'D')}</p></div>
        <button className="btn sm" onClick={() => onAdd(kind)}><Icon name="plus" size={14} />{t('chars.addAction')}</button></div>
      {!list.length ? <p className="muted small">{t(kind === 'default' ? 'chars.noActS' : 'act.noTrigger')}</p> : list.map((x, i) => <div key={x.id} className={'list-row' + (x.enabled ? '' : ' off')}>
        <div className="mini">{x.status === 'ready' ? <video src={img(x.file)} muted loop playsInline onMouseEnter={(e) => e.target.play()} onMouseLeave={(e) => e.target.pause()} /> : <div style={{ display: 'grid', placeItems: 'center', height: '100%' }}><span className={'badge ' + (x.status === 'failed' ? 'err' : 'warn')}>{t('clip.' + x.status)}</span></div>}</div>
        <div className="col gap-sm" style={{ minWidth: 0 }}>
          <div className="row wrap gap-sm"><input className="input" style={{ width: 150, height: 32 }} defaultValue={x.name || x.tag} onBlur={(e) => e.target.value !== x.name && patch(x, { name: e.target.value })} />
            {kind === 'trigger' && <span className="badge">#{x.tag}</span>}{!x.enabled && <span className="badge">{t('common.disabled')}</span>}</div>
          {kind === 'trigger' && <input className="input" style={{ height: 32 }} defaultValue={x.keywords} placeholder={t('act.keywordsPh')} onBlur={(e) => e.target.value !== x.keywords && patch(x, { keywords: e.target.value })} />}
          {x.prompt && <span className="faint small" title={x.prompt} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>✎ {x.prompt}</span>}
        </div>
        <div className="row wrap gap-sm end">
          <span className="row gap-sm small" title={t('act.originalD')}>{t('act.original')}<Switch on={!!x.original_audio} onChange={(v) => patch(x, { original_audio: v })} /></span>
          <button className="btn sm ghost" disabled={i === 0} onClick={() => move(list, i, -1)} aria-label="up">↑</button>
          <button className="btn sm ghost" disabled={i === list.length - 1} onClick={() => move(list, i, 1)} aria-label="down">↓</button>
          {x.status === 'ready' && <button className="btn sm" onClick={() => setPv(x)}>{t('act.preview')}</button>}
          <button className="btn sm" onClick={() => patch(x, { enabled: !x.enabled })}>{x.enabled ? t('act.disable') : t('act.enable')}</button>
          <button className="btn sm ghost danger" onClick={async () => { if (confirm(t('common.confirmDelete'))) { await del('/clips/' + x.id); reload(); } }}>✕</button>
        </div>
      </div>)}
    </div>)}
    {pv && <Modal title={pv.name || pv.tag} onClose={() => setPv(null)}><video src={img(pv.file)} controls autoPlay muted={!pv.original_audio} playsInline style={{ width: '100%', maxHeight: '70vh', borderRadius: 12, background: '#000' }} /></Modal>}
  </div>;
}

function ActionModal({ c, me, value, onClose, onDone }) {
  const { t } = useT();
  const onErr = useErr();
  const [f, setF] = useState(value);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const templates = f.kind === 'default' ? ['tpl.idle', 'tpl.idle2', 'tpl.idle3'] : ['tpl.wave', 'tpl.heart', 'tpl.nod', 'tpl.laugh', 'tpl.think', 'tpl.bow', 'tpl.wai', 'tpl.hand_on_heart', 'tpl.finger_heart', 'tpl.fist_hands', 'tpl.thumbs_up', 'tpl.clap', 'tpl.dance'];
  const pickTpl = (k) => setF({ ...f, prompt: t(k), name: f.name || t(k + '.n'), tag: f.kind === 'default' ? 'idle' : (k.split('.')[1] || f.tag), keywords: f.keywords || t(k + '.n') });
  const submit = async () => {
    setBusy(true);
    try {
      if (f.mode === 'upload') { const fd = new FormData(); fd.append('file', file); for (const k of ['tag', 'prompt', 'name', 'keywords']) fd.append(k, f[k] || ''); fd.append('original_audio', f.original_audio ? '1' : '0'); onDone(await api(`/characters/${c.id}/clips`, { method: 'POST', form: fd })); }
      else { onDone(await post(`/characters/${c.id}/clips/generate`, f)); toast(t('chars.generating')); }
    } catch (e) { onErr(e); } finally { setBusy(false); }
  };
  return <Modal title={t('chars.addAction')} onClose={onClose} wide footer={<><button className="btn" onClick={onClose}>{t('common.cancel')}</button>
    <button className="btn primary" disabled={busy || !f.tag || (f.mode === 'upload' ? !file : !f.prompt)} onClick={submit}>{busy ? t('common.working') : f.mode === 'upload' ? t('common.upload') : t('chars.generate')}</button></>}>
    <div className="seg"><button className={f.mode === 'ai' ? 'on' : ''} onClick={() => setF({ ...f, mode: 'ai' })}>{t('chars.byPrompt')}</button><button className={f.mode === 'upload' ? 'on' : ''} onClick={() => setF({ ...f, mode: 'upload' })}>{t('chars.byUpload')}</button></div>
    <div className="seg"><button className={f.kind === 'default' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'default', tag: 'idle' })}>{t('act.kind.default')}</button><button className={f.kind !== 'default' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'trigger', tag: f.tag === 'idle' ? 'wave' : f.tag })}>{t('act.kind.trigger')}</button></div>
    <p className="muted small">{t(f.kind === 'default' ? 'act.kind.defaultD' : 'act.kind.triggerD')}</p>
    <div className="grid g2"><Field label={t('act.name')}><input className="input" value={f.name} placeholder={t('tpl.wave.n')} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      {f.kind !== 'default' && <Field label={t('act.keywords')} hint={t('act.keywordsHint')}><input className="input" value={f.keywords} placeholder={t('act.keywordsPh')} onChange={(e) => setF({ ...f, keywords: e.target.value })} /></Field>}</div>
    {f.kind !== 'default' && <Field label={t('chars.actionTag')} hint={t('chars.tagHint')}>
      <div className="chips">{PRESET_TAGS.filter((x) => !x.startsWith('idle')).map((x) => <button key={x} className={'btn sm' + (f.tag === x ? ' primary' : '')} onClick={() => setF({ ...f, tag: x })}>{x}</button>)}</div>
      <input className="input" value={f.tag} onChange={(e) => setF({ ...f, tag: e.target.value })} />
    </Field>}
    <Field label={t('chars.actionPrompt')} hint={t('chars.promptHint')}>
      <div className="chips">{templates.map((k) => <button key={k} className="chip" onClick={() => pickTpl(k)}>{t(k + '.n')}</button>)}</div>
      {f.kind !== 'default' && <p className="faint small">{t('act.cultureTip')}</p>}
      <textarea className="input" value={f.prompt} onChange={(e) => setF({ ...f, prompt: e.target.value })} placeholder={t('tpl.wave')} />
    </Field>
    {f.mode === 'ai' ? <>
      {!me.caps.video && <div className="notice warn">{t('chars.noVideoUp')}</div>}
      {!c.images.length && <div className="notice warn">{t('chars.needImages')}</div>}
      <Field label={t('chars.versionsN')} hint={t('chars.versionsHint')}><div className="seg">{[1, 2, 3, 4].map((n) => <button key={n} className={f.versions === n ? 'on' : ''} onClick={() => setF({ ...f, versions: n })}>{n}</button>)}</div></Field>
    </> : <><Field label={t('chars.videoFile')} hint={t('chars.videoHint')}><input type="file" accept="video/mp4,video/webm,video/quicktime" onChange={(e) => setFile(e.target.files[0])} /></Field>
      <div className="row between"><div><b>{t('act.original')}</b><div className="muted small">{t('act.originalD')}</div></div><Switch on={!!f.original_audio} onChange={(v) => setF({ ...f, original_audio: v })} /></div></>}
  </Modal>;
}

// ============================== Knowledge ==============================
export function Knowledge() {
  const { t } = useT();
  const nav = useNavigate();
  const [list] = useLoad(() => api('/kbs'), []);
  const [name, setName] = useState('');
  const [open, setOpen] = useState(false);
  return <>
    <PageHead title={t('nav.knowledge')} sub={t('kb.sub')}><button className="btn primary" onClick={() => setOpen(true)}><Icon name="plus" size={16} />{t('kb.new')}</button></PageHead>
    <Disclaimer />
    {!list ? null : !list.length ? <Empty title={t('kb.emptyT')} sub={t('kb.emptyS')}><button className="btn primary" onClick={() => setOpen(true)}>{t('kb.new')}</button></Empty> :
      <div className="grid g3">{list.map((k) => <Link key={k.id} to={'/app/knowledge/' + k.id} className="card">
        <div className="row between"><h3>{k.name}</h3><span className="badge">{t('kb.policy.' + k.policy)}</span></div>
        <div className="row" style={{ marginTop: 14 }}><span className="muted small">{t('kb.docsN', { n: k.docs })}</span>{k.gaps > 0 && <span className="badge warn">{t('kb.gapsN', { n: k.gaps })}</span>}</div>
      </Link>)}</div>}
    {open && <Modal title={t('kb.new')} onClose={() => setOpen(false)} footer={<button className="btn primary" disabled={!name} onClick={async () => { const k = await post('/kbs', { name }); nav('/app/knowledge/' + k.id); }}>{t('common.create')}</button>}>
      <Field label={t('kb.name')} hint={t('kb.nameHint')}><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
    </Modal>}
  </>;
}

export function KnowledgeEdit() {
  const { t } = useT();
  const { id } = useParams();
  const nav = useNavigate();
  const onErr = useErr();
  const [k, reload] = useLoad(() => api('/kbs/' + id), [id]);
  const [mode, setMode] = useState('text');
  const [f, setF] = useState({ title: '', text: '', url: '' });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState(null);
  if (!k) return <p className="muted">{t('common.loading')}</p>;
  const add = async () => {
    setBusy(true);
    try {
      let r;
      if (mode === 'file') { const fd = new FormData(); fd.append('file', file); fd.append('title', f.title); r = await api(`/kbs/${id}/docs`, { method: 'POST', form: fd }); }
      else r = await post(`/kbs/${id}/docs`, mode === 'url' ? { url: f.url, title: f.title } : { title: f.title, text: f.text });
      toast(t('kb.added', { n: r.chunks })); setF({ title: '', text: '', url: '' }); setFile(null); reload();
    } catch (e) { onErr(e); } finally { setBusy(false); }
  };
  const setPolicy = async (policy) => { await put('/kbs/' + id, { policy }); reload(); };
  return <>
    <PageHead title={k.name} sub={t('kb.editSub')}><button className="btn danger" onClick={async () => { if (confirm(t('common.confirmDelete'))) { await del('/kbs/' + id); nav('/app/knowledge'); } }}>{t('common.delete')}</button></PageHead>
    <div className="card" style={{ marginBottom: 18 }}>
      <div className="card-head"><h2>{t('kb.policyT')}</h2></div>
      <div className="grid g3">{['strict', 'kb_first', 'free'].map((p) => <button key={p} onClick={() => setPolicy(p)} className="card flat" style={{ textAlign: 'left', cursor: 'pointer', borderColor: k.policy === p ? 'var(--ink)' : undefined, borderWidth: k.policy === p ? 2 : 1 }}>
        <b>{t('kb.policy.' + p)}</b><div className="muted small" style={{ marginTop: 4 }}>{t('kb.policyD.' + p)}</div></button>)}</div>
    </div>
    <div className="grid g2" style={{ alignItems: 'start' }}>
      <div className="card col gap-lg">
        <div className="card-head" style={{ margin: 0 }}><h2>{t('kb.addDoc')}</h2></div>
        <div className="seg">{['text', 'file', 'url'].map((m) => <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{t('kb.mode.' + m)}</button>)}</div>
        <Field label={t('kb.docTitle')}><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={t('kb.docTitlePh')} /></Field>
        {mode === 'text' && <Field label={t('kb.content')}><textarea className="input" rows={8} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} placeholder={t('kb.contentPh')} /></Field>}
        {mode === 'file' && <Field label={t('kb.file')} hint={t('kb.fileHint')}><input type="file" accept=".txt,.md,.pdf,.docx,.csv" onChange={(e) => setFile(e.target.files[0])} /></Field>}
        {mode === 'url' && <Field label={t('kb.url')}><input className="input" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://" /></Field>}
        <div><button className="btn primary" disabled={busy || (mode === 'text' ? !f.text : mode === 'file' ? !file : !f.url)} onClick={add}>{busy ? t('common.working') : t('kb.addBtn')}</button></div>
      </div>
      <div className="card col gap-lg">
        <div className="card-head" style={{ margin: 0 }}><h2>{t('kb.test')}</h2></div>
        <div className="row"><input className="input grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('kb.testPh')} onKeyDown={(e) => e.key === 'Enter' && post(`/kbs/${id}/query`, { q }).then(setHits)} />
          <button className="btn" onClick={() => post(`/kbs/${id}/query`, { q }).then(setHits)}>{t('kb.search')}</button></div>
        {hits && (hits.length ? hits.map((h, i) => <div key={i} className="card flat" style={{ padding: 12 }}><div className="row between"><b className="small">{h.title}</b>
          <span className={'badge ' + (h.confidence >= 0.6 ? 'ok' : h.confidence >= 0.35 ? 'warn' : 'err')}>{Math.round(h.confidence * 100)}%</span></div><div className="small muted" style={{ marginTop: 6 }}>{h.text.slice(0, 220)}…</div></div>)
          : <p className="muted">{t('kb.noHit')}</p>)}
        <p className="faint small">{t('kb.testHint')}</p>
      </div>
    </div>
    <div className="grid g2" style={{ marginTop: 18, alignItems: 'start' }}>
      <div className="card"><div className="card-head"><h2>{t('kb.docs')}</h2><span className="muted small">{k.docs.length}</span></div>
        {k.docs.length ? <table className="t"><tbody>{k.docs.map((d) => <tr key={d.id}><td><b>{d.title}</b><div className="faint small">{d.source !== 'text' && d.source !== 'file' ? d.source : t('kb.mode.' + d.source)} · {fmtNum(d.chars)} {t('kb.chars')}</div></td>
          <td style={{ textAlign: 'right' }}><button className="btn sm ghost danger" onClick={async () => { await del('/kb-docs/' + d.id); reload(); }}>{t('common.delete')}</button></td></tr>)}</tbody></table> : <p className="muted">{t('kb.noDocs')}</p>}</div>
      <div className="card"><div className="card-head"><div><h2>{t('kb.gaps')}</h2><p className="muted small" style={{ marginTop: 4 }}>{t('kb.gapsHint')}</p></div></div>
        {k.gaps.length ? <table className="t"><tbody>{k.gaps.map((g) => <tr key={g.id}><td>{g.question}</td><td><span className="badge">×{g.count}</span></td>
          <td style={{ textAlign: 'right' }}><button className="btn sm ghost" onClick={async () => { await del('/kb-gaps/' + g.id); reload(); }}>✓</button></td></tr>)}</tbody></table> : <p className="muted">{t('kb.noGaps')}</p>}</div>
    </div>
  </>;
}

// ============================== Rooms ==============================
export function Rooms() {
  const { t } = useT();
  const nav = useNavigate();
  const onErr = useErr();
  const [list] = useLoad(() => api('/rooms'), []);
  const [chars] = useLoad(() => api('/characters'), []);
  const [f, setF] = useState(null);
  return <>
    <PageHead title={t('nav.rooms')} sub={t('rooms.sub')}><button className="btn primary" onClick={() => setF({ name: '', character_id: chars?.[0]?.id })}><Icon name="plus" size={16} />{t('rooms.new')}</button></PageHead>
    <Disclaimer />
    {!list ? null : !list.length ? <Empty title={t('rooms.emptyT')} sub={t('rooms.emptyS')}><button className="btn primary" onClick={() => setF({ name: '', character_id: chars?.[0]?.id })}>{t('rooms.new')}</button></Empty> :
      <div className="grid g3">{list.map((r) => <Link key={r.id} to={'/app/rooms/' + r.id} className="card">
        <div className="row between"><h3>{r.name}</h3>{r.status === 'live' ? <span className="badge live">LIVE</span> : <span className="badge">{t('room.idle')}</span>}</div>
        <div className="muted small" style={{ marginTop: 8 }}>{r.character?.name} · {LANG_OPTS.find((l) => l.code === r.config.lang)?.label} · {t('platform.' + (r.config.platform || 'site'))}</div>
        <div className="row" style={{ marginTop: 14 }}><span className="btn sm">{t('rooms.open')} →</span></div>
      </Link>)}</div>}
    {f && <Modal title={t('rooms.new')} onClose={() => setF(null)} footer={<button className="btn primary" disabled={!f.character_id} onClick={async () => { try { const r = await post('/rooms', f); nav('/app/rooms/' + r.id); } catch (e) { onErr(e); } }}>{t('common.create')}</button>}>
      {!chars?.length ? <div className="notice warn">{t('rooms.needChar')} <Link to="/app/characters" style={{ fontWeight: 600 }}>{t('chars.new')} →</Link></div> : <>
        <Field label={t('rooms.name')}><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={chars.find((c) => c.id == f.character_id)?.name} /></Field>
        <Field label={t('rooms.character')}><select className="input" value={f.character_id} onChange={(e) => setF({ ...f, character_id: Number(e.target.value) })}>{chars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field></>}
    </Modal>}
  </>;
}

export function Studio() {
  const { t } = useT();
  const { id } = useParams();
  const nav = useNavigate();
  const onErr = useErr();
  const { refresh } = useSession();
  const [room, reload, setRoom] = useLoad(() => api('/rooms/' + id), [id]);
  const [chars] = useLoad(() => api('/characters'), []);
  const [songs] = useLoad(() => api('/songs'), []);
  const [presets] = useLoad(() => api('/culture-presets'), []);
  const [tab, setTab] = useState('console');
  const [feed, setFeed] = useState([]);
  const [live, setLive] = useState(false);
  const [lat, setLat] = useState([]);
  const [sim, setSim] = useState({ type: 'comment', name: t('studio.simName'), text: '' });
  const [say, setSay] = useState('');
  const feedRef = useRef(null);
  useEffect(() => { if (room) setLive(room.status === 'live'); }, [room]);
  useEffect(() => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    let ws, closed = false, retry;
    const connect = () => {
      ws = new WebSocket(`${proto}://${location.host}/ws?room=${id}&role=console`);
      ws.onmessage = (m) => {
        const x = JSON.parse(m.data);
        if (x.type === 'state') { setLive(x.live); if (x.reason) toast(t('err.' + x.reason), true); }
        if (x.type === 'event') setFeed((f) => [...f.slice(-200), { k: 'ev', id: x.event.id, ...x.event }]);
        if (x.type === 'decision') setFeed((f) => f.map((e) => (e.k === 'ev' && e.id === x.id ? { ...e, decision: x.decision } : e)));
        if (x.type === 'say') { setFeed((f) => [...f.slice(-200), { k: 'say', ...x }]); if (x.latency) setLat((l) => [...l.slice(-19), x.latency]); }
        if (x.type === 'error') setFeed((f) => [...f, { k: 'err', text: x.message }]);
      };
      ws.onclose = () => { if (!closed) retry = setTimeout(connect, 2000); };
    };
    connect();
    return () => { closed = true; clearTimeout(retry); ws && ws.close(); };
  }, [id]); // eslint-disable-line
  useEffect(() => { feedRef.current && (feedRef.current.scrollTop = feedRef.current.scrollHeight); }, [feed]);
  if (!room) return <p className="muted">{t('common.loading')}</p>;
  const cfg = room.config;
  const setCfg = (path, v) => { const c = structuredClone(cfg); const ks = path.split('.'); let o = c; ks.slice(0, -1).forEach((k) => (o = o[k])); o[ks.at(-1)] = v; setRoom({ ...room, config: c }); };
  const save = async () => { try { setRoom(await put('/rooms/' + id, { name: room.name, character_id: room.character_id, config: room.config })); toast(t('common.saved')); } catch (e) { onErr(e); } };
  const toggle = async () => { try { await post(`/rooms/${id}/${live ? 'stop' : 'start'}`); setLive(!live); refresh(); } catch (e) { onErr(e); } };
  const send = async (body) => { try { await post(`/rooms/${id}/events`, body); } catch (e) { onErr(e); } };
  const watchUrl = `${location.origin}/live/${id}`;
  const avg = lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : null;
  const actTags = [...new Set((chars?.find((c) => c.id === room.character_id)?.clips || []).map((c) => c.tag))];
  const TagSel = ({ path, value }) => <select className="input" value={value || ''} onChange={(e) => setCfg(path, e.target.value)}><option value="">—</option>{[...new Set([...actTags, ...PRESET_TAGS])].map((x) => <option key={x} value={x}>{x}{actTags.includes(x) ? '' : ' ' + t('studio.noClip')}</option>)}</select>;
  const ModeSeg = ({ path, value }) => <div className="seg">{['fixed', 'random', 'sequence'].map((m) => <button key={m} className={value === m ? 'on' : ''} onClick={() => setCfg(path, m)}>{t('mode.' + m)}</button>)}</div>;
  return <>
    <PageHead title={room.name} sub={<span className="row">{live ? <span className="badge live">LIVE</span> : <span className="badge">{t('room.idle')}</span>}<span>{t('studio.latency')}: {avg ? (avg / 1000).toFixed(2) + 's' : '—'}</span></span>}>
      <a className="btn" href={watchUrl} target="_blank" rel="noreferrer"><Icon name="ext" size={16} />{t('studio.watchPage')}</a>
      <button className={'btn lg ' + (live ? '' : 'live')} onClick={toggle}><Icon name={live ? 'stop' : 'play'} size={16} />{t(live ? 'studio.stop' : 'studio.start')}</button>
    </PageHead>
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 340px) 1fr', gap: 22, alignItems: 'start' }} className="studio-grid">
      <div className="col" style={{ position: 'sticky', top: 20 }}>
        <Stage roomId={id} role="stage" />
        <p className="faint small">{t('studio.previewHint')}</p>
      </div>
      <div>
        <div className="tabs">{['console', 'talk', 'interaction', 'actions', 'output', 'general'].map((k) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t('studio.tab.' + k)}</button>)}</div>

        {tab === 'console' && <div className="col gap-lg">
          {!live && <div className="notice gold"><div className="grow">{t('studio.notLive')}</div><button className="btn sm live" onClick={toggle}>{t('studio.start')}</button></div>}
          <div className="card" style={{ padding: 12 }}>
            <div className="feed" ref={feedRef}>
              {!feed.length && <div className="empty" style={{ margin: 8 }}>{t('studio.feedEmpty')}</div>}
              {feed.map((e, i) => e.k === 'say' ? <div key={i} className="it host"><span className="who">🎙 {t('studio.host')}</span><span className="txt">{e.text}{e.cite && <span className="faint small"> · {e.cite}</span>}</span>{e.latency && <span className="badge">{(e.latency / 1000).toFixed(2)}s</span>}</div>
                : e.k === 'err' ? <div key={i} className="it"><span className="badge err">{t('common.error')}</span><span className="txt small muted">{e.text}</span></div>
                : <div key={i} className="it"><span className="who">{e.name}</span><span className="txt">{e.type === 'enter' ? <span className="muted">{t('ev.enter')}</span> : e.type === 'gift' ? <span>🎁 {e.gift}</span> : <>{e.text}{e.corrected && <span className="faint small"> → {e.corrected}</span>}</>}</span>
                  <span className="row gap-sm">{e.category && e.type === 'comment' && <span className="badge">{t('cat.' + e.category)}</span>}{e.decision && <span className={'badge ' + (['answer', 'read', 'welcome', 'thank', 'command', 'merged'].includes(e.decision) ? 'ok' : '')}>{t('dec.' + e.decision)}</span>}{e.platform && e.platform !== 'site' && e.platform !== 'console' && <span className="badge">{e.platform}</span>}</span></div>)}
            </div>
          </div>
          <div className="grid g2">
            <div className="card col"><h3>{t('studio.simulate')}</h3>
              <div className="row"><select className="input" style={{ width: 120 }} value={sim.type} onChange={(e) => setSim({ ...sim, type: e.target.value })}>{['comment', 'enter', 'gift'].map((x) => <option key={x} value={x}>{t('ev.' + x + 'T')}</option>)}</select>
                <input className="input" style={{ width: 120 }} value={sim.name} onChange={(e) => setSim({ ...sim, name: e.target.value })} /></div>
              {sim.type === 'comment' && <input className="input" value={sim.text} placeholder={t('studio.simPh')} onChange={(e) => setSim({ ...sim, text: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && sim.text) { send(sim); setSim({ ...sim, text: '' }); } }} />}
              <div className="row"><button className="btn primary" disabled={!live || (sim.type === 'comment' && !sim.text)} onClick={() => { send(sim.type === 'gift' ? { type: 'gift', name: sim.name, gift: '🚀 Rocket', value: 100 } : sim); setSim({ ...sim, text: '' }); }}>{t('studio.send')}</button>
                <span className="faint small">{t('studio.simHint')}</span></div>
            </div>
            <div className="card col"><h3>{t('studio.takeover')}</h3>
              <textarea className="input" rows={2} value={say} placeholder={t('studio.sayPh')} onChange={(e) => setSay(e.target.value)} />
              <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}><button className="btn primary" disabled={!live || !say} onClick={() => { send({ type: 'operator_say', name: 'operator', text: say }); setSay(''); }}>{t('studio.sayNow')}</button>
                <button className="btn" disabled={!live} onClick={() => post(`/rooms/${id}/interrupt`)}>{t('studio.interrupt')}</button>
                <button className="btn" onClick={async () => { setCfg('answer.mode', cfg.answer.mode === 'off' ? 'questions_plus_chat' : 'off'); await put('/rooms/' + id, { config: { answer: { mode: cfg.answer.mode === 'off' ? 'questions_plus_chat' : 'off' } } }); }}>{cfg.answer.mode === 'off' ? t('studio.resumeAuto') : t('studio.pauseAuto')}</button></div>
            </div>
          </div>
          {songs && songs.length > 0 && <div className="card col"><div className="row between"><h3>{t('music.title')}</h3><Link className="small" to="/app/music" style={{ color: 'var(--gold)' }}>{t('music.manage')} →</Link></div>
            <div className="chips">{songs.filter((x) => x.enabled).map((x) => <button key={x.id} className="chip" disabled={!live} onClick={() => post(`/rooms/${id}/music`, { song_id: x.id })}>▶ {x.name}</button>)}</div></div>}
        </div>}

        {tab === 'talk' && <TalkPanel roomId={id} lang={cfg.lang} feed={feed} />}

        {tab === 'interaction' && <div className="col gap-lg">
          <div className="card col gap-lg"><div className="row between"><h2>{t('ia.welcome')}</h2><Switch on={cfg.welcome.enabled} onChange={(v) => setCfg('welcome.enabled', v)} /></div>
            <div className="grid g2"><Field label={t('ia.welcomeMode')}><div className="seg">{['template', 'ai'].map((m) => <button key={m} className={cfg.welcome.mode === m ? 'on' : ''} onClick={() => setCfg('welcome.mode', m)}>{t('ia.welcomeMode.' + m)}</button>)}</div></Field>
              <Field label={t('ia.nickMax')} hint={t('ia.nickMaxHint')}><input className="input" type="number" min={0} max={30} value={cfg.welcome.nick_max} onChange={(e) => setCfg('welcome.nick_max', Number(e.target.value))} /></Field></div>
            {cfg.welcome.mode === 'ai' && <Field label={t('ia.welcomeStyle')} hint={t('ia.welcomeStyleHint')}><textarea className="input" rows={2} value={cfg.welcome.style} placeholder={t('ia.welcomeStylePh')} onChange={(e) => setCfg('welcome.style', e.target.value)} /></Field>}
            <div className="grid g2"><Field label={t('ia.welcomeNew')} hint={t('ia.tplHint')}><textarea className="input" value={cfg.welcome.new.join('\n')} placeholder={t('ia.welcomeNewPh')} onChange={(e) => setCfg('welcome.new', e.target.value.split('\n'))} /></Field>
              <Field label={t('ia.welcomeBack')} hint={t('ia.tplHint2')}><textarea className="input" value={cfg.welcome.back.join('\n')} placeholder={t('ia.welcomeBackPh')} onChange={(e) => setCfg('welcome.back', e.target.value.split('\n'))} /></Field></div>
            <div className="grid g2"><Field label={t('ia.mergeWindow')}><input className="input" type="number" min={1} max={15} value={cfg.welcome.merge_window} onChange={(e) => setCfg('welcome.merge_window', Number(e.target.value))} /></Field>
              <Field label={t('ia.perMin')}><input className="input" type="number" min={1} max={30} value={cfg.welcome.max_per_min} onChange={(e) => setCfg('welcome.max_per_min', Number(e.target.value))} /></Field></div></div>
          <div className="card col gap-lg"><h2>{t('ia.answer')}</h2>
            <div className="seg">{['questions_plus_chat', 'questions', 'mentions', 'off'].map((m) => <button key={m} className={cfg.answer.mode === m ? 'on' : ''} onClick={() => setCfg('answer.mode', m)}>{t('ia.mode.' + m)}</button>)}</div>
            <div className="grid g2"><Field label={t('ia.answerPerMin')} hint={t('ia.answerPerMinHint')}><input className="input" type="number" min={1} max={30} value={cfg.answer.max_per_min} onChange={(e) => setCfg('answer.max_per_min', Number(e.target.value))} /></Field>
              <Field label={t('ia.giftInterrupt')} hint={t('ia.giftInterruptHint')}><input className="input" type="number" min={0} value={cfg.gift_interrupt_credits} onChange={(e) => setCfg('gift_interrupt_credits', Number(e.target.value))} /></Field></div>
            <p className="muted small">{t('ia.typoNote')}</p></div>
          <div className="card col gap-lg"><div className="row between"><h2>{t('ia.read')}</h2><Switch on={cfg.read_aloud.enabled} onChange={(v) => setCfg('read_aloud.enabled', v)} /></div>
            <div className="grid g3"><Field label={t('ia.readRatio', { n: Math.round(cfg.read_aloud.ratio * 100) })}><input type="range" min={0} max={1} step={0.05} value={cfg.read_aloud.ratio} onChange={(e) => setCfg('read_aloud.ratio', Number(e.target.value))} /></Field>
              <Field label={t('ia.maxChars')}><input className="input" type="number" min={10} max={120} value={cfg.read_aloud.max_chars} onChange={(e) => setCfg('read_aloud.max_chars', Number(e.target.value))} /></Field>
              <Field label={t('ia.withComment')}><Switch on={cfg.read_aloud.with_comment} onChange={(v) => setCfg('read_aloud.with_comment', v)} /></Field></div></div>
          <div className="card col gap-lg"><div className="row between"><div><h2>{t('music.request')}</h2><p className="muted small" style={{ marginTop: 4 }}>{t('music.requestHint')}</p></div><Switch on={cfg.music.enabled} onChange={(v) => setCfg('music.enabled', v)} /></div>
            <Field label={t('music.per10')}><input className="input" style={{ width: 120 }} type="number" min={1} max={20} value={cfg.music.max_per_10min} onChange={(e) => setCfg('music.max_per_10min', Number(e.target.value))} /></Field></div>
          <div className="card col gap-lg"><h2>{t('ia.idle')}</h2>
            <Field label={t('ia.idleAfter')}><input className="input" type="number" min={0} max={300} value={cfg.idle_after} onChange={(e) => setCfg('idle_after', Number(e.target.value))} /></Field>
            <Field label={t('ia.idleTopics')} hint={t('ia.idleTopicsHint')}><textarea className="input" value={cfg.idle_topics.join('\n')} onChange={(e) => setCfg('idle_topics', e.target.value.split('\n'))} /></Field></div>
          <div className="card col gap-lg"><div className="row between"><div><h2>{t('ia.commands')}</h2><p className="muted small" style={{ marginTop: 4 }}>{t('ia.commandsHint')}</p></div>
            <button className="btn sm" onClick={() => setCfg('commands', [...cfg.commands, { keyword: '', action: 'heart', reply: '' }])}><Icon name="plus" size={14} />{t('common.add')}</button></div>
            {cfg.commands.map((c, i) => <div key={i} className="row wrap">
              <input className="input" style={{ width: 130 }} placeholder={t('ia.keyword')} value={c.keyword} onChange={(e) => setCfg(`commands.${i}.keyword`, e.target.value)} />
              <div style={{ width: 140 }}><TagSel path={`commands.${i}.action`} value={c.action} /></div>
              <input className="input grow" placeholder={t('ia.replyPh')} value={c.reply} onChange={(e) => setCfg(`commands.${i}.reply`, e.target.value)} />
              <button className="btn sm ghost danger" onClick={() => setCfg('commands', cfg.commands.filter((_, j) => j !== i))}>✕</button></div>)}</div>
          <div className="row"><button className="btn primary lg" onClick={save}>{t('common.save')}</button></div>
        </div>}

        {tab === 'actions' && <div className="col gap-lg">
          <div className="card col gap-lg"><div><h2>{t('act.title')}</h2><p className="muted small" style={{ marginTop: 4 }}>{t('act.sub')}</p></div>
            {['enter', 'gift', 'question', 'idle'].map((k) => <div key={k} className="row wrap" style={{ paddingBottom: 12, borderBottom: '1px solid var(--line-2)' }}>
              <div style={{ width: 150 }}><b>{t('act.on.' + k)}</b></div>
              <div style={{ width: 170 }}><TagSel path={`triggers.${k}.tag`} value={cfg.triggers[k]?.tag} /></div>
              <ModeSeg path={`triggers.${k}.mode`} value={cfg.triggers[k]?.mode} />
              {k === 'idle' && <span className="row small muted">{t('act.every')}<input className="input" style={{ width: 64 }} type="number" value={cfg.triggers.idle.every_min} onChange={(e) => setCfg('triggers.idle.every_min', Number(e.target.value))} />–
                <input className="input" style={{ width: 64 }} type="number" value={cfg.triggers.idle.every_max} onChange={(e) => setCfg('triggers.idle.every_max', Number(e.target.value))} />{t('act.sec')}</span>}
            </div>)}
            <p className="muted small">{t('act.llmNote')}</p>
            <div className="row"><button className="btn primary" onClick={save}>{t('common.save')}</button><Link className="btn" to={'/app/characters/' + room.character_id}>{t('act.manage')} →</Link></div></div>
        </div>}

        {tab === 'output' && <OutputPanel id={id} room={room} />}

        {tab === 'general' && <div className="card col gap-lg" style={{ maxWidth: 720 }}>
          <Field label={t('rooms.name')}><input className="input" value={room.name} onChange={(e) => setRoom({ ...room, name: e.target.value })} /></Field>
          <Field label={t('rooms.character')}><select className="input" value={room.character_id} onChange={(e) => setRoom({ ...room, character_id: Number(e.target.value) })}>{(chars || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <div className="grid g2"><Field label={t('gen.lang')}><select className="input" value={cfg.lang} onChange={(e) => setCfg('lang', e.target.value)}>{LANG_OPTS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field>
            <Field label={t('gen.platform')} hint={t('gen.platformHint')}><select className="input" value={cfg.platform || 'site'} onChange={(e) => setCfg('platform', e.target.value)}>{PLATFORMS.map((p) => <option key={p} value={p}>{t('platform.' + p)}</option>)}</select></Field></div>
          <Field label={t('cult.preset')} hint={t('cult.presetHint')}><select className="input" value={cfg.culture?.preset || 'global'} onChange={(e) => { const p = (presets || []).find((x) => x.id === e.target.value); setRoom({ ...room, config: { ...cfg, culture: { ...cfg.culture, preset: e.target.value }, lang: p && cfg.culture?.preset !== e.target.value ? p.lang : cfg.lang } }); }}>
            {(presets || [{ id: 'global' }]).map((p) => <option key={p.id} value={p.id}>{t('cult.' + p.id)}</option>)}</select></Field>
          {(() => { const p = (presets || []).find((x) => x.id === (cfg.culture?.preset || 'global')); return p && <div className="notice small col" style={{ gap: 6, alignItems: 'stretch' }}>
            <div>{t('cult.guide.' + p.id)}</div>
            {p.upcoming.length > 0 && <div><b>{t('cult.upcoming')}:</b> {p.upcoming.map((f) => `${f.name} ${f.date}${f.approximate ? ' (≈)' : ''}`).join(' · ')}</div>}
            <div><b>{t('cult.gestures')}:</b> {p.gestures.map((g) => t('tpl.' + g + '.n')).join(' · ')}</div></div>; })()}
          <Field label={t('cult.notes')} hint={t('cult.notesHint')}><textarea className="input" rows={2} value={cfg.culture?.notes || ''} onChange={(e) => setCfg('culture.notes', e.target.value)} placeholder={t('cult.notesPh')} /></Field>
          <div className="row between"><div><b>{t('gen.follow')}</b><div className="muted small">{t('gen.followHint')}</div></div><Switch on={cfg.follow_viewer_lang} onChange={(v) => setCfg('follow_viewer_lang', v)} /></div>
          <Field label={t('gen.kbPolicy')}><div className="seg">{['strict', 'kb_first', 'free'].map((p) => <button key={p} className={cfg.kb_policy === p ? 'on' : ''} onClick={() => setCfg('kb_policy', p)}>{t('kb.policy.' + p)}</button>)}</div></Field>
          <Field label={t('gen.speed', { n: cfg.speed })}><input type="range" min={0.8} max={1.3} step={0.05} value={cfg.speed} onChange={(e) => setCfg('speed', Number(e.target.value))} /></Field>
          <div className="row between"><button className="btn primary" onClick={save}>{t('common.save')}</button>
            <button className="btn danger" onClick={async () => { if (confirm(t('common.confirmDelete'))) { await del('/rooms/' + id); nav('/app/rooms'); } }}>{t('rooms.delete')}</button></div>
        </div>}
      </div>
    </div>
    <style>{'@media(max-width:980px){.studio-grid{grid-template-columns:1fr!important}.studio-grid>.col{position:static!important;max-width:340px}}'}</style>
  </>;
}

// 实时问答 / 直接驱动: talk to the digital human, or make it say what you say (mic → speech recognition)
const SR_LANG = { zh: 'zh-CN', en: 'en-US', ms: 'ms-MY', id: 'id-ID', vi: 'vi-VN', th: 'th-TH', ja: 'ja-JP', ko: 'ko-KR', es: 'es-ES', fr: 'fr-FR' };
function TalkPanel({ roomId, lang, feed }) {
  const { t } = useT();
  const onErr = useErr();
  const [mode, setMode] = useState('ask');
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const recRef = useRef(null);
  const boxRef = useRef(null);
  // conversation = host turns from the shared live feed, each followed by the digital human's reply lines
  const log = []; let open = false;
  for (const x of feed || []) {
    if (x.k === 'ev') { open = x.type === 'operator_ask' || x.type === 'operator_say'; if (open) log.push({ me: true, mode: x.type === 'operator_ask' ? 'ask' : 'drive', q: x.text }); }
    else if (x.k === 'say' && open && x.kind !== 'operator') log.push({ me: false, q: x.text, cite: x.cite });
  }
  useEffect(() => { boxRef.current && (boxRef.current.scrollTop = boxRef.current.scrollHeight); }, [log.length]);
  const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
  const send = async (q) => {
    q = (q ?? text).trim(); if (!q) return;
    setText('');
    try { await post(`/rooms/${roomId}/events`, { type: mode === 'ask' ? 'operator_ask' : 'operator_say', name: t('talk.me'), text: q }); } catch (e) { onErr(e); }
  };
  const toggleMic = () => {
    if (!SR) return toast(t('talk.noMic'), true);
    if (listening) { recRef.current?.stop(); return; }
    const r = new SR(); r.lang = SR_LANG[lang] || 'zh-CN'; r.interimResults = true; r.continuous = mode === 'drive';
    r.onresult = (e) => { let fin = '', tmp = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const x = e.results[i]; if (x.isFinal) fin += x[0].transcript; else tmp += x[0].transcript; } setText(tmp || fin); if (fin) send(fin); };
    r.onend = () => setListening(false); r.onerror = () => setListening(false);
    recRef.current = r; r.start(); setListening(true);
  };
  return <div className="col gap-lg">
    <div className="seg"><button className={mode === 'ask' ? 'on' : ''} onClick={() => setMode('ask')}>{t('talk.ask')}</button><button className={mode === 'drive' ? 'on' : ''} onClick={() => setMode('drive')}>{t('talk.drive')}</button></div>
    <p className="muted">{t(mode === 'ask' ? 'talk.askD' : 'talk.driveD')}</p>
    <div className="card col">
      <div className="feed" ref={boxRef} style={{ height: 300 }}>{!log.length ? <div className="empty" style={{ margin: 8 }}>{t('talk.empty')}</div> : log.map((x, i) => x.me
        ? <div key={i} className="it"><span className="badge">{t(x.mode === 'ask' ? 'talk.ask' : 'talk.drive')}</span><span className="txt">{x.q}</span></div>
        : <div key={i} className="it host"><span className="who">🎙 {t('studio.host')}</span><span className="txt">{x.q}{x.cite && <span className="faint small"> · {x.cite}</span>}</span></div>)}</div>
      <div className="row"><button className={'mic' + (listening ? ' on' : '')} onClick={toggleMic} title={t('talk.mic')} aria-label={t('talk.mic')}>🎙</button>
        <input className="input grow" value={text} placeholder={t(mode === 'ask' ? 'talk.askPh' : 'talk.drivePh')} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} />
        <button className="btn primary" disabled={!text.trim()} onClick={() => send()}>{t('studio.send')}</button>
        <button className="btn" onClick={() => post(`/rooms/${roomId}/interrupt`)}>{t('studio.interrupt')}</button></div>
      <p className="faint small">{t('talk.hint')}</p>
    </div>
  </div>;
}

// ============================== Widgets ==============================
export function Widgets() {
  const { t } = useT();
  const onErr = useErr();
  const [list, reload] = useLoad(() => api('/widgets'), []);
  const [chars] = useLoad(() => api('/characters'), []);
  const [f, setF] = useState(null);
  const [logs, setLogs] = useState(null);
  const code = (w) => `<script src="${location.origin}/widget.js" data-widget="${w.id}" async></script>`;
  return <>
    <PageHead title={t('nav.widgets')} sub={t('cs.sub')}><button className="btn primary" onClick={() => setF({ name: '', character_id: chars?.[0]?.id, domains: '' })}><Icon name="plus" size={16} />{t('cs.new')}</button></PageHead>
    {!list ? null : !list.length ? <Empty title={t('cs.emptyT')} sub={t('cs.emptyS')} /> :
      <div className="col gap-lg">{list.map((w) => <div key={w.id} className="card col">
        <div className="row between"><div><h3>{w.name}</h3><div className="muted small">{w.character_name}{w.domains ? ' · ' + w.domains : ''}</div></div>
          <div className="row"><a className="btn sm" href={'/cs/' + w.id} target="_blank" rel="noreferrer">{t('cs.preview')}</a><button className="btn sm" onClick={async () => setLogs(await api(`/widgets/${w.id}/messages`))}>{t('cs.logs')}</button>
            <button className="btn sm ghost danger" onClick={async () => { if (confirm(t('common.confirmDelete'))) { await del('/widgets/' + w.id); reload(); } }}>{t('common.delete')}</button></div></div>
        <div className="small muted">{t('cs.embed')}</div>
        <div className="row"><div className="code grow">{code(w)}</div><button className="btn" onClick={() => copy(code(w), t)}>{t('common.copy')}</button></div>
      </div>)}</div>}
    {f && <Modal title={t('cs.new')} onClose={() => setF(null)} footer={<button className="btn primary" disabled={!f.character_id} onClick={async () => { try { await post('/widgets', f); setF(null); reload(); } catch (e) { onErr(e); } }}>{t('common.create')}</button>}>
      <Field label={t('cs.name')}><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label={t('rooms.character')} hint={t('cs.charHint')}><select className="input" value={f.character_id} onChange={(e) => setF({ ...f, character_id: Number(e.target.value) })}>{(chars || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label={t('cs.domains')} hint={t('cs.domainsHint')}><input className="input" value={f.domains} placeholder="example.com" onChange={(e) => setF({ ...f, domains: e.target.value })} /></Field>
    </Modal>}
    {logs && <Modal title={t('cs.logs')} wide onClose={() => setLogs(null)}>{logs.length ? <div className="col">{logs.map((m) => <div key={m.id} className="row" style={{ alignItems: 'baseline' }}><span className={'badge ' + (m.role === 'bot' ? 'gold' : '')}>{m.role === 'bot' ? t('cs.bot') : m.visitor.slice(0, 8)}</span><span className="grow">{m.text}</span><span className="faint small">{fmtTime(m.created_at)}</span></div>)}</div> : <p className="muted">{t('cs.noLogs')}</p>}</Modal>}
  </>;
}

// ============================== Billing ==============================
// Recharge card (卡密) redemption: bought from customer service, redeemed here
function RedeemCard({ onDone }) {
  const { t } = useT(); const onErr = useErr(); const { refresh } = useSession();
  const [info, reload] = useLoad(() => api('/cards'), []);
  const [code, setCode] = useState(''); const [busy, setBusy] = useState(false); const [ok, setOk] = useState(null);
  // format as XXXX-XXXX-XXXX-XXXX while typing
  const fmt = (v) => v.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 16).replace(/(.{4})(?=.)/g, '$1-');
  const go = async () => {
    setBusy(true);
    try { const r = await post('/cards/redeem', { code }); setOk(r); setCode(''); refresh(); reload(); onDone && onDone(); }
    catch (e) { onErr(e); } finally { setBusy(false); }
  };
  const contact = info?.support_contact || '';
  return <div className="card col gap-lg" style={{ marginBottom: 22 }}>
    <div className="card-head"><div><h2>{t('card.title')}</h2><div className="muted small">{t('card.sub')}</div></div>
      {contact && (/^https?:\/\//.test(contact) ? <a className="btn" href={contact} target="_blank" rel="noreferrer">{t('card.buy')}</a> : <span className="badge gold">{t('card.buy')}: {contact}</span>)}</div>
    <div className="grid g2" style={{ alignItems: 'start' }}>
      <div className="col gap">
        <Field label={t('card.code')} hint={t('card.codeHint')}><div className="row">
          <input className="input grow mono card-input" value={code} placeholder="XXXX-XXXX-XXXX-XXXX" autoComplete="off" spellCheck={false} onChange={(e) => { setCode(fmt(e.target.value)); setOk(null); }} onKeyDown={(e) => e.key === 'Enter' && code.length === 19 && go()} />
          <button className="btn gold" disabled={code.length !== 19 || busy} onClick={go}>{busy ? t('common.working') : t('card.redeem')}</button></div></Field>
        {ok && <div className="notice gold"><div><b>{t('card.ok', { n: fmtNum(ok.credits) })}</b><div className="small muted">{t('card.serial')}: {ok.serial}</div></div></div>}
        {!!info?.history?.length && <div className="small muted">{t('card.history')}: {info.history.slice(0, 3).map((h) => `$${h.denom} · ${fmtTime(h.redeemed_at)}`).join('　')}</div>}
      </div>
      <div><div className="label small muted" style={{ marginBottom: 6 }}>{t('card.denoms')}</div>
        <div className="card-denoms">{(info?.denoms || []).map((d) => <div key={d.denom}><b>${d.denom}</b><span>{fmtNum(d.credits)} {t('dr.credits')}</span></div>)}</div></div>
    </div>
  </div>;
}

export function Billing() {
  const { t } = useT();
  const onErr = useErr();
  const [b, reload] = useLoad(() => api('/billing'), []);
  const [amount, setAmount] = useState(20);
  const [chain, setChain] = useState('');
  const [order, setOrder] = useState(null);
  const [tx, setTx] = useState('');
  if (!b) return <p className="muted">{t('common.loading')}</p>;
  const create = async () => { try { setOrder(await post('/orders', { amount, chain: chain || b.chains[0] })); } catch (e) { onErr(e); } };
  const statusBadge = (s) => <span className={'badge ' + ({ confirmed: 'ok', rejected: 'err', submitted: 'warn' }[s] || '')}>{t('order.' + s)}</span>;
  return <>
    <PageHead title={t('nav.billing')} sub={t('billing.sub')} />
    <div className="grid g3" style={{ marginBottom: 22 }}>
      <div className="card kpi"><div className="label">{t('home.balance')}</div><div className="value">{fmtNum(b.balance)}</div><div className="muted small">{t('billing.rate', { n: b.credits_per_usd })}</div></div>
      <div className="card kpi"><div className="label">{t('billing.livePrice')}</div><div className="value">{b.prices.live_minute}</div><div className="muted small">{t('billing.perMin')}</div></div>
      <div className="card kpi"><div className="label">{t('billing.csPrice')}</div><div className="value">{b.prices.cs_message}</div><div className="muted small">{t('billing.perMsg')}</div></div>
    </div>
    <RedeemCard onDone={reload} />
    <div className="grid g2" style={{ alignItems: 'start' }}>
      <div className="card col gap-lg"><h2>{t('billing.topup')}</h2>
        {!b.chains.length ? <div className="notice warn">{t('billing.noChains')}</div> : !order ? <>
          <Field label={t('billing.amount')}><div className="row wrap">{[10, 20, 50, 100, 300].map((a) => <button key={a} className={'btn' + (amount === a ? ' primary' : '')} onClick={() => setAmount(a)}>${a}</button>)}
            <input className="input" style={{ width: 110 }} type="number" min={1} value={amount} onChange={(e) => setAmount(Number(e.target.value))} /></div></Field>
          <Field label={t('billing.chain')}><div className="seg">{b.chains.map((c) => <button key={c} className={(chain || b.chains[0]) === c ? 'on' : ''} onClick={() => setChain(c)}>{c}</button>)}</div></Field>
          <div className="row between"><span className="muted">{t('billing.youGet', { n: fmtNum(Math.floor(amount * b.credits_per_usd)) })}</span><button className="btn gold lg" disabled={!(amount >= 1)} onClick={create}>{t('billing.continue')}</button></div>
          <p className="faint small">{t('billing.gasNote')}</p>
        </> : <>
          <div className="notice gold"><div><b>{t('billing.payExactly', { a: order.amount, c: order.chain })}</b><div className="small">{t('billing.toAddress')}</div></div></div>
          <div className="row"><input className="input grow mono" readOnly value={order.address} /><button className="btn" onClick={() => copy(order.address, t)}>{t('common.copy')}</button></div>
          <Field label={t('billing.txHash')} hint={t('billing.txHint')}><input className="input mono" value={tx} onChange={(e) => setTx(e.target.value)} /></Field>
          <div className="row"><button className="btn primary" disabled={!tx} onClick={async () => { try { await put('/orders/' + order.id, { tx_hash: tx }); toast(t('billing.submitted')); setOrder(null); setTx(''); reload(); } catch (e) { onErr(e); } }}>{t('billing.submitTx')}</button><button className="btn ghost" onClick={() => setOrder(null)}>{t('common.back')}</button></div>
        </>}
      </div>
      <div className="card"><div className="card-head"><h2>{t('billing.orders')}</h2></div>
        {b.orders.length ? <div className="table-wrap"><table className="t"><thead><tr><th>#</th><th>{t('billing.amount')}</th><th>{t('billing.chain')}</th><th>{t('common.status')}</th><th></th></tr></thead><tbody>
          {b.orders.map((o) => <tr key={o.id}><td>{o.id}</td><td>${o.amount} <span className="faint small">→ {fmtNum(o.credits)}</span></td><td>{o.chain}</td><td>{statusBadge(o.status)}</td>
            <td>{o.status === 'pending' && <button className="btn sm" onClick={() => setOrder(o)}>{t('billing.pay')}</button>}</td></tr>)}</tbody></table></div> : <p className="muted">{t('billing.noOrders')}</p>}</div>
    </div>
    <div className="card" style={{ marginTop: 22 }}><div className="card-head"><h2>{t('billing.ledger')}</h2></div>
      <div className="table-wrap"><table className="t"><thead><tr><th>{t('common.time')}</th><th>{t('billing.reasonT')}</th><th style={{ textAlign: 'right' }}>{t('billing.change')}</th></tr></thead><tbody>
        {b.ledger.map((l) => <tr key={l.id}><td className="small muted">{fmtTime(l.created_at)}</td><td>{t('reason.' + l.reason)}{l.reason === 'admin_adjust' && l.ref ? <span className="faint small"> · {l.ref}</span> : ''}</td>
          <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: l.delta > 0 ? 'var(--ok)' : 'var(--ink)' }}>{l.delta > 0 ? '+' : ''}{fmtNum(l.delta)}</td></tr>)}</tbody></table></div></div>
  </>;
}

export function Account() {
  const { t, lang, setLang } = useT();
  const { me, refresh } = useSession();
  const [name, setName] = useState(me.user.name);
  const [hasPw, setHasPw] = useState(true);
  useOauthNotice();
  useEffect(() => { if (location.hash === '#install') setTimeout(() => document.getElementById('install')?.scrollIntoView({ behavior: 'smooth' }), 50); }, []);
  return <>
    <PageHead title={t('nav.account')} />
    <div className="card col gap-lg" style={{ maxWidth: 560 }}>
      <Field label={t('auth.email')}><input className="input" readOnly value={me.user.email} /></Field>
      <Field label={t('auth.name')}><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label={t('account.uiLang')}><select className="input" value={lang} onChange={(e) => setLang(e.target.value)}>{LANG_OPTS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field>
      <div><button className="btn primary" onClick={async () => { await put('/me', { name }); refresh(); toast(t('common.saved')); }}>{t('common.save')}</button></div>
    </div>
    {me.bridge ? <div className="notice" style={{ maxWidth: 560, marginTop: 18 }}>{t('ai4sex.managed')}</div> : <><LinkedAccounts onPasswordState={setHasPw} /><ChangePassword hasPassword={hasPw} /></>}
    <InstallCard />
  </>;
}

function ChangePassword({ hasPassword = true }) {
  const { t } = useT(); const onErr = useErr();
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const submit = async () => {
    if (f.next.length < 8) return toast(t('pw.short'), true);
    if (f.next !== f.again) return toast(t('pw.mismatch'), true);
    try { await post('/me/password', { current: f.current, next: f.next }); setF({ current: '', next: '', again: '' }); toast(t('pw.changed')); } catch (e) { onErr(e); }
  };
  return <div className="card col gap-lg" style={{ maxWidth: 560, marginTop: 18 }}>
    <h2>{t(hasPassword ? 'pw.title' : 'pw.setTitle')}</h2>
    {!hasPassword && <p className="muted small" style={{ margin: 0 }}>{t('pw.setSub')}</p>}
    {hasPassword && <Field label={t('pw.current')}><input className="input" type="password" autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></Field>}
    <Field label={t('pw.next')} hint={t('pw.hint')}><input className="input" type="password" autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} /></Field>
    <Field label={t('pw.again')}><input className="input" type="password" autoComplete="new-password" value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} /></Field>
    <div><button className="btn primary" disabled={(hasPassword && !f.current) || !f.next} onClick={submit}>{t('pw.submit')}</button></div>
  </div>;
}

// ============================== Music library ==============================
export function Music() {
  const { t } = useT();
  const onErr = useErr();
  const [list, reload] = useLoad(() => api('/songs'), []);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null);
  const pick = (file) => {
    const a = new Audio(URL.createObjectURL(file));
    a.onloadedmetadata = () => setF((x) => ({ ...x, duration: a.duration }));
    setF({ file, name: file.name.replace(/\.\w+$/, ''), keywords: '', lyrics: '', duration: 0 });
  };
  const upload = async () => {
    setBusy(true);
    try { const fd = new FormData(); for (const k of ['file', 'name', 'keywords', 'lyrics', 'duration']) fd.append(k, f[k]); await api('/songs', { method: 'POST', form: fd }); setF(null); reload(); }
    catch (e) { onErr(e); } finally { setBusy(false); }
  };
  const fmt = (d) => `${Math.floor(d / 60)}:${String(Math.round(d % 60)).padStart(2, '0')}`;
  return <>
    <PageHead title={t('nav.music')} sub={t('music.sub')}><label className="btn primary"><Icon name="plus" size={16} />{t('music.add')}<input type="file" accept="audio/*" hidden onChange={(e) => e.target.files[0] && pick(e.target.files[0])} /></label></PageHead>
    <Disclaimer />
    <div className="notice small" style={{ marginBottom: 16 }}>{t('music.rights')}</div>
    {!list ? null : !list.length ? <Empty title={t('music.emptyT')} sub={t('music.emptyS')} /> :
      <div className="col gap-lg">{list.map((x) => <div key={x.id} className="card col">
        <div className="row between"><div><h3>{x.name}</h3><div className="muted small">{x.keywords ? t('music.trigger') + ': ' + x.keywords : t('music.byName')}</div></div><span className="muted small">{x.duration ? fmt(x.duration) : ''}</span></div>
        <audio controls preload="none" src={img(x.file)} style={{ width: '100%' }} />
        <div className="row wrap"><span className="row gap-sm small">{t('common.enabled')}<Switch on={!!x.enabled} onChange={async (v) => { await put('/songs/' + x.id, { enabled: v }); reload(); }} /></span>
          <button className="btn sm ghost" onClick={() => setOpen(open === x.id ? null : x.id)}>{t('music.edit')}</button>
          <button className="btn sm ghost danger" onClick={async () => { if (confirm(t('common.confirmDelete'))) { await del('/songs/' + x.id); reload(); } }}>{t('common.delete')}</button></div>
        {open === x.id && <SongEdit song={x} onSaved={() => { setOpen(null); reload(); }} />}
      </div>)}</div>}
    {f && <Modal title={t('music.add')} onClose={() => setF(null)} footer={<button className="btn primary" disabled={busy || !f.name} onClick={upload}>{busy ? t('common.uploading') : t('common.upload')}</button>}>
      <Field label={t('music.name')} hint={t('music.nameHint')}><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label={t('music.keywords')} hint={t('music.keywordsHint')}><input className="input" value={f.keywords} onChange={(e) => setF({ ...f, keywords: e.target.value })} /></Field>
      <Field label={t('music.lyrics')}><textarea className="input" rows={4} value={f.lyrics} onChange={(e) => setF({ ...f, lyrics: e.target.value })} /></Field>
    </Modal>}
  </>;
}
function SongEdit({ song, onSaved }) {
  const { t } = useT();
  const [f, setF] = useState(song);
  return <div className="col" style={{ borderTop: '1px solid var(--line-2)', paddingTop: 12 }}>
    <div className="grid g2"><Field label={t('music.name')}><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label={t('music.keywords')}><input className="input" value={f.keywords} onChange={(e) => setF({ ...f, keywords: e.target.value })} /></Field></div>
    <Field label={t('music.lyrics')}><textarea className="input" rows={4} value={f.lyrics} onChange={(e) => setF({ ...f, lyrics: e.target.value })} /></Field>
    <div><button className="btn primary sm" onClick={async () => { await put('/songs/' + song.id, f); onSaved(); }}>{t('common.save')}</button></div>
  </div>;
}

// ============================== AI Studio: video generation, talking-head video, tasks ==============================
export function Create() {
  const { t } = useT();
  const onErr = useErr();
  const { me, refresh } = useSession();
  const [tab, setTab] = useState('video');
  const [chars] = useLoad(() => api('/characters'), []);
  const [jobs, reloadJobs] = useLoad(() => api('/jobs'), []);
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState({ mode: 'text', prompt: '', aspect_ratio: '9:16', duration: 5, resolution: me.resolutions?.[0]?.id || '480p', seed: 42, character_id: '', pose: null });
  const [poses, reloadPoses] = useLoad(() => api('/poses'), []);
  const resMult = (me.resolutions || []).find((r) => r.id === v.resolution)?.mult || 100;
  const videoCost = Math.ceil((me.prices?.video_job || 0) * resMult / 100);
  const [files, setFiles] = useState({});
  const [talk, setTalk] = useState({ character_id: '', file: null, duration: 0 });
  const [save, setSave] = useState(null);
  useEffect(() => { const timer = (jobs || []).some((j) => ['queued', 'running'].includes(j.status)) ? setInterval(reloadJobs, 6000) : null; return () => clearInterval(timer); }, [jobs, reloadJobs]);
  const optimize = async () => { try { setBusy(true); const r = await post('/prompt/optimize', { prompt: v.prompt }); setV({ ...v, prompt: r.prompt }); } catch (e) { onErr(e); } finally { setBusy(false); } };
  const submitVideo = async () => {
    setBusy(true);
    try {
      const fd = new FormData();
      for (const k of ['mode', 'prompt', 'aspect_ratio', 'duration', 'resolution', 'seed']) fd.append(k, v[k]);
      if (v.mode === 'character') fd.append('character_id', v.character_id);
      if (v.pose) { fd.append('pose_id', v.pose.id); fd.append('pose_kind', v.pose.kind); }
      if (files.first) fd.append('first_frame', files.first);
      if (files.last) fd.append('last_frame', files.last);
      (files.refs || []).forEach((x) => fd.append('refs', x));
      await api('/jobs/video', { method: 'POST', form: fd }); toast(t('create.submitted')); setTab('tasks'); reloadJobs(); refresh();
    } catch (e) { onErr(e); } finally { setBusy(false); }
  };
  const submitTalk = async () => {
    setBusy(true);
    try { const fd = new FormData(); fd.append('audio', talk.file); fd.append('character_id', talk.character_id); fd.append('duration', talk.duration); await api('/jobs/talking', { method: 'POST', form: fd }); toast(t('create.submitted')); setTab('tasks'); reloadJobs(); refresh(); }
    catch (e) { onErr(e); } finally { setBusy(false); }
  };
  const pickAudio = (file) => { const a = new Audio(URL.createObjectURL(file)); a.onloadedmetadata = () => setTalk((x) => ({ ...x, duration: a.duration })); setTalk((x) => ({ ...x, file })); };
  const FilePick = ({ k, label, multiple }) => <Field label={label}><label className="drop-sm">{files[k] ? (multiple ? t('create.nFiles', { n: files[k].length }) : files[k].name) : t('create.choose')}
    <input type="file" accept={multiple ? REF_ACCEPT : 'image/*'} multiple={multiple} hidden onChange={(e) => {
      const picked = [...e.target.files]; e.target.value = '';
      if (multiple && picked.length > MAX_REFS) onErr({ code: 'refs_limit' });
      setFiles({ ...files, [k]: multiple ? picked.slice(0, MAX_REFS) : picked[0] });
    }} /></label>
    <div><RefPickButton onFiles={(fs) => setFiles((cur) => ({ ...cur, [k]: multiple ? [...(cur[k] || []), ...fs].slice(0, MAX_REFS) : fs[0] }))} /></div>{multiple && <RefQuota items={files[k] || []} note={(files[k] || []).some(isVideoFile) ? t('up.videoNote') : null} />}</Field>;
  const canVideo = v.prompt && (v.mode !== 'character' || v.character_id) && (v.mode !== 'frames' || files.first) && (v.mode !== 'refs' || (files.refs || []).length);
  return <>
    <PageHead title={t('nav.create')} sub={t('create.sub')} />
    <Disclaimer />
    <div className="tabs">{['video', 'lora', 'talking', 'pose', 'tasks'].map((k) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t('create.tab.' + k)}{k === 'tasks' && jobs?.some((j) => j.status === 'running') ? ' ·' : ''}</button>)}</div>
    {tab === 'video' && <div className="grid g2" style={{ alignItems: 'start' }}>
      <div className="card col gap-lg">
        {!me.caps.video && <div className="notice warn">{t('chars.noVideoUp')}</div>}
        <Field label={t('create.mode')}><div className="seg">{['text', 'character', 'frames', 'refs'].map((m) => <button key={m} className={v.mode === m ? 'on' : ''} onClick={() => setV({ ...v, mode: m })}>{t('create.mode.' + m)}</button>)}</div></Field>
        <p className="muted small">{t('create.modeD.' + v.mode)}</p>
        {v.mode === 'character' && <Field label={t('rooms.character')}><select className="input" value={v.character_id} onChange={(e) => setV({ ...v, character_id: e.target.value })}><option value="">—</option>{(chars || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        {v.mode === 'frames' && <div className="grid g2"><FilePick k="first" label={t('create.first')} /><FilePick k="last" label={t('create.last')} /></div>}
        {v.mode === 'refs' && <FilePick k="refs" label={t('create.refs')} multiple />}
        <Field label={t('create.prompt')} hint={t('create.promptHint')}><textarea className="input" rows={5} value={v.prompt} placeholder={t('tpl.wave')} onChange={(e) => setV({ ...v, prompt: e.target.value })} />
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><PromptButton scope="video" value={v.prompt} onChange={(x) => setV({ ...v, prompt: x })} disabled={busy} /><button className="btn sm" disabled={!v.prompt || busy} onClick={optimize}>✦ {t('create.optimize')}</button></div></Field>
        <div className="grid g3">
          <Field label={t('create.aspect')}><select className="input" value={v.aspect_ratio} onChange={(e) => setV({ ...v, aspect_ratio: e.target.value })}>{['9:16', '16:9', '1:1', '3:4'].map((a) => <option key={a}>{a}</option>)}</select></Field>
          <Field label={t('create.duration')} hint="1–15s"><input className="input" type="number" min={1} max={15} step={0.5} value={v.duration} onChange={(e) => setV({ ...v, duration: Number(e.target.value) })} /></Field>
          <Field label={t('create.resolution')}><select className="input" value={v.resolution} onChange={(e) => setV({ ...v, resolution: e.target.value })}>{(me.resolutions || []).map((r) => <option key={r.id} value={r.id}>{t('res.' + r.id)} · ×{(r.mult / 100).toFixed(2)}</option>)}</select></Field>
        </div>
        <Field label={t('create.seed')}><input className="input" style={{ width: 140 }} type="number" value={v.seed} onChange={(e) => setV({ ...v, seed: Number(e.target.value) })} /></Field>
        <Field label={t('pose.anchor')} hint={t('pose.anchorHint')}><PosePicker poses={poses} value={v.pose} onChange={(x) => setV({ ...v, pose: x })} /></Field>
        <button className="btn gold lg" disabled={!canVideo || busy || !me.caps.video} onClick={submitVideo}>{busy ? t('common.working') : t('create.generate')}{videoCost ? ` · ${fmtNum(videoCost)}` : ''}</button>
      </div>
      <div className="card col"><h2>{t('create.forAvatar')}</h2><p className="muted">{t('create.forAvatarD')}</p><Link className="small" to="/app/characters" style={{ color: 'var(--gold)', fontWeight: 600 }}>{t('act.manage')} →</Link></div>
    </div>}
    {tab === 'pose' && <PosePanel />}
    {tab === 'lora' && <LoraPanel onSubmitted={() => { setTab('tasks'); reloadJobs(); }} />}
    {tab === 'talking' && <div className="grid g2" style={{ alignItems: 'start' }}>
      <div className="card col gap-lg">
        {!me.caps.talking && <div className="notice warn">{t('create.noTalking')}</div>}
        <Field label={t('create.audio')} hint={t('create.audioHint')}><label className="drop-sm">{talk.file ? `${talk.file.name}${talk.duration ? ' · ' + Math.round(talk.duration) + 's' : ''}` : t('create.choose')}<input type="file" accept="audio/*" hidden onChange={(e) => e.target.files[0] && pickAudio(e.target.files[0])} /></label></Field>
        <Field label={t('rooms.character')}><select className="input" value={talk.character_id} onChange={(e) => setTalk({ ...talk, character_id: e.target.value })}><option value="">—</option>{(chars || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <button className="btn gold lg" disabled={!talk.file || !talk.character_id || busy || !me.caps.talking} onClick={submitTalk}>{busy ? t('common.working') : t('create.start')}</button>
      </div>
      <div className="card col"><h2>{t('create.long')}</h2><p className="muted">{t('create.longD')}</p></div>
    </div>}
    {tab === 'tasks' && <div className="card" style={{ padding: 0 }}>{!jobs?.length ? <div className="empty" style={{ margin: 16 }}>{t('create.noJobs')}</div> :
      <table className="t"><tbody>{jobs.map((j) => <tr key={j.id}>
        <td style={{ width: 90 }}>{j.status === 'done' ? <div className="mini">{/\.(png|jpe?g|webp)$/i.test(j.result_file) ? <a href={img(j.result_file)} target="_blank" rel="noopener noreferrer"><img src={img(j.result_file)} alt="" /></a> : <video src={img(j.result_file)} muted loop playsInline onMouseEnter={(e) => e.target.play()} onMouseLeave={(e) => e.target.pause()} />}</div> : <span className={'badge ' + (j.status === 'failed' ? 'err' : 'warn')}>{t('job.' + j.status)}</span>}</td>
        <td><b>{t('create.tab.' + (j.kind === 'talking' ? 'talking' : String(j.kind).startsWith('lora') ? 'lora' : 'video'))}</b><div className="small muted" style={{ maxWidth: 520, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{j.title}</div>{j.error && <div className="small" style={{ color: 'var(--err)' }}>{j.error}</div>}</td>
        <td className="faint small">{fmtTime(j.created_at)}{j.cost ? ` · ${j.cost} ${t('common.credits')}` : ''}</td>
        <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>{j.status === 'done' && <><a className="btn sm" href={img(j.result_file)} download>{t('create.download')}</a> {(j.kind === 'video' || j.kind === 'lora_video') && <button className="btn sm" onClick={() => setSave({ job: j, character_id: j.params.character_id || chars?.[0]?.id, name: '', tag: 'wave', keywords: '' })}>{t('create.saveClip')}</button>}</>}
          <button className="btn sm ghost danger" onClick={async () => { await del('/jobs/' + j.id); reloadJobs(); }}>✕</button></td>
      </tr>)}</tbody></table>}</div>}
    {save && <Modal title={t('create.saveClip')} onClose={() => setSave(null)} footer={<button className="btn primary" disabled={!save.character_id} onClick={async () => { try { await post(`/jobs/${save.job.id}/save-clip`, save); toast(t('common.saved')); setSave(null); } catch (e) { onErr(e); } }}>{t('common.save')}</button>}>
      <Field label={t('rooms.character')}><select className="input" value={save.character_id} onChange={(e) => setSave({ ...save, character_id: e.target.value })}>{(chars || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <div className="grid g2"><Field label={t('act.name')}><input className="input" value={save.name} onChange={(e) => setSave({ ...save, name: e.target.value })} /></Field>
        <Field label={t('chars.actionTag')} hint={t('create.idleHint')}><input className="input" value={save.tag} onChange={(e) => setSave({ ...save, tag: e.target.value })} /></Field></div>
      <Field label={t('act.keywords')}><input className="input" value={save.keywords} placeholder={t('act.keywordsPh')} onChange={(e) => setSave({ ...save, keywords: e.target.value })} /></Field>
    </Modal>}
  </>;
}
