import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AssetPicker } from './Assets.jsx';
import { api, post, put, del, useT, useSession, useLoad, useErr, toast, Field, Modal, Icon, fmtTime, fmtNum, Disclaimer, checkRefs, RefQuota, RefMedia, REF_ACCEPT } from '../lib.jsx';
import { LANGS } from '../i18n/langs.js';
import { PosePicker } from './Pose.jsx';
import { RefPickTile } from './RefLib.jsx';
import { PromptButton, CastSelect } from './Prompts.jsx';

const PageHead = ({ title, sub, children }) => <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="row wrap">{children}</div></div>;
const SIZES = ['els', 'ls', 'fs', 'ms', 'mcu', 'cu', 'ecu', 'ots', 'pov', 'insert'];
const ANGLES = ['eye', 'high', 'low', 'overhead', 'dutch'];
const MOVES = ['static', 'push', 'pull', 'pan', 'tilt', 'track', 'follow', 'crane', 'handheld', 'orbit'];
const TRANS = ['cut', 'match', 'jump', 'dissolve', 'fade', 'whip'];
const GENRES = ['keep', 'romance', 'sweet', 'revenge', 'suspense', 'costume', 'family', 'fantasy', 'comedy', 'thriller'];
const STEPS = ['source', 'script', 'cast', 'board', 'render'];
const fmtDur = (s) => { s = Math.round(s || 0); return s >= 60 ? `${Math.floor(s / 60)}′${String(s % 60).padStart(2, '0')}″` : `${s}″`; };
const speakSec = (text, lang) => { const t = String(text || ''); return ['zh', 'ja', 'ko'].includes(lang) ? t.replace(/\s/g, '').length / 4 : t.split(/\s+/).filter(Boolean).length / 2.5; };

// Shared confirm-before-spending dialog
function Spend({ title, cost, children, onOk, onClose, balance }) {
  const { t } = useT();
  const short = balance !== undefined && cost > balance;
  return <Modal title={title} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>{t('common.cancel')}</button>
    <button className="btn gold" disabled={short} onClick={onOk}>{t('dr.spendGo', { n: fmtNum(cost) })}</button></>}>
    {children}
    <div className="row between notice gold"><span>{t('dr.estCost')}</span><b>{fmtNum(cost)} {t('dr.credits')}</b></div>
    {short && <div className="notice warn">{t('dr.notEnough')} <Link to="/app/billing" style={{ fontWeight: 600 }}>{t('nav.billing')} →</Link></div>}
  </Modal>;
}

// ======================= project list =======================
export function DirectorList() {
  const { t } = useT();
  const [list, reload] = useLoad(() => api('/director/projects'), []);
  const [open, setOpen] = useState(false);
  useEffect(() => { const x = (list || []).some((p) => p.busy?.task && !p.busy.error) ? setInterval(reload, 4000) : null; return () => clearInterval(x); }, [list, reload]);
  return <>
    <PageHead title={t('nav.director')} sub={t('dr.sub')}><button className="btn primary" onClick={() => setOpen(true)}><Icon name="plus" size={16} />{t('dr.new')}</button></PageHead>
    <Disclaimer />
    <div className="steps dr-flow" style={{ marginBottom: 22 }}>
      {STEPS.map((k, i) => <div key={k} className="step"><div className="n">{i + 1}</div><div><b>{t('dr.step.' + k)}</b><div className="muted small">{t('dr.stepD.' + k)}</div></div></div>)}
    </div>
    {!list ? <p className="muted">{t('common.loading')}</p> : !list.length ? <div className="empty"><h3>{t('dr.emptyT')}</h3><p>{t('dr.emptyS')}</p><button className="btn primary" style={{ marginTop: 14 }} onClick={() => setOpen(true)}>{t('dr.new')}</button></div>
      : <div className="grid g3">{list.map((p) => <Link key={p.id} to={'/app/director/' + p.id} className="card dr-card">
        <div className="row between"><h3>{p.title}</h3>{p.busy?.task && !p.busy.error && <span className="badge gold">{t('dr.task.' + p.busy.task)}…</span>}</div>
        <div className="muted small">{t('dr.units', { n: fmtNum(p.source_chars) })} · {p.episodes ? t('dr.epsN', { n: p.episodes }) : t('dr.noPlan')}</div>
        {p.episodes > 0 && <div className="col" style={{ gap: 6, marginTop: 12 }}>
          {[['scripted', p.scripted], ['boarded', p.boarded]].map(([k, n]) => <div key={k} className="bar"><div className="row between small"><span>{t('dr.prog.' + k)}</span><span className="muted">{n}/{p.episodes}</span></div><div className="track"><div className="fill gold" style={{ width: (100 * n) / p.episodes + '%' }} /></div></div>)}
        </div>}
        <div className="faint small" style={{ marginTop: 10 }}>{fmtTime(p.updated_at)}</div>
      </Link>)}</div>}
    {open && <NewProject onClose={() => setOpen(false)} />}
  </>;
}

function NewProject({ onClose }) {
  const { t, lang } = useT();
  const onErr = useErr(); const nav = useNavigate();
  const [presets] = useLoad(() => api('/culture-presets'), []);
  const [f, setF] = useState({ mode: 'file', title: '', text: '', file: null, lang, region: 'global', rights: false });
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const fd = new FormData();
      for (const k of ['title', 'lang', 'region']) fd.append(k, f[k]);
      fd.append('rights', String(f.rights));
      if (f.mode === 'file') fd.append('file', f.file); else fd.append('text', f.text);
      const r = await api('/director/projects', { method: 'POST', form: fd });
      nav('/app/director/' + r.id);
    } catch (e) { onErr(e); setBusy(false); }
  };
  const ok = f.rights && (f.mode === 'file' ? f.file : f.text.length >= 200);
  return <Modal title={t('dr.new')} onClose={onClose} wide footer={<><button className="btn ghost" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={!ok || busy} onClick={go}>{busy ? t('common.working') : t('dr.create')}</button></>}>
    <div className="seg">{['file', 'paste'].map((m) => <button key={m} className={f.mode === m ? 'on' : ''} onClick={() => setF({ ...f, mode: m })}>{t('dr.src.' + m)}</button>)}</div>
    {f.mode === 'file' ? <Field label={t('dr.srcFile')} hint={t('dr.srcFileHint')}><label className="drop-sm">{f.file ? `${f.file.name} · ${(f.file.size / 1024).toFixed(0)} KB` : t('create.choose')}
      <input type="file" accept=".txt,.md,.pdf,.docx" hidden onChange={(e) => setF({ ...f, file: e.target.files[0], title: f.title || e.target.files[0]?.name.replace(/\.[^.]+$/, '') })} /></label></Field>
      : <Field label={t('dr.srcText')} hint={t('dr.charsN', { n: fmtNum(f.text.length) })}><textarea className="input" rows={9} value={f.text} placeholder={t('dr.srcTextPh')} onChange={(e) => setF({ ...f, text: e.target.value })} /></Field>}
    <div className="grid g3">
      <Field label={t('dr.title')}><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <Field label={t('dr.outLang')}><select className="input" value={f.lang} onChange={(e) => setF({ ...f, lang: e.target.value })}>{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field>
      <Field label={t('dr.region')}><select className="input" value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })}>{(presets || []).map((p) => <option key={p.id} value={p.id}>{t('cult.' + p.id)}</option>)}</select></Field>
    </div>
    <label className="row" style={{ alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}><input type="checkbox" checked={f.rights} onChange={(e) => setF({ ...f, rights: e.target.checked })} style={{ marginTop: 3 }} /><span className="small">{t('dr.rights')}</span></label>
  </Modal>;
}

// ======================= project workspace =======================
export function DirectorProject() {
  const { id } = useParams();
  const { t } = useT(); const onErr = useErr();
  const { me, refresh } = useSession();
  const [p, reload, setP] = useLoad(() => api('/director/projects/' + id), [id]);
  const [step, setStep] = useState('source');
  const [spend, setSpend] = useState(null);
  const firstLoad = useRef(true);
  useEffect(() => { // open the step that matches the project's progress
    if (!p || !firstLoad.current) return; firstLoad.current = false;
    const eps = p.episodes || [];
    setStep(eps.some((e) => e.shots?.length) ? 'board' : eps.some((e) => e.script) ? 'script' : eps.length ? 'script' : 'source');
  }, [p]);
  const working = p && p.busy?.task && !p.busy.error;
  const rendering = p && Object.values(p.jobs || {}).some((j) => j.pending || ['queued', 'running'].includes(j.status));
  useEffect(() => { const x = working || rendering ? setInterval(reload, working ? 2500 : 6000) : null; return () => clearInterval(x); }, [working, rendering, reload]);
  const prevWorking = useRef(false);
  useEffect(() => { if (prevWorking.current && !working) { refresh(); if (p && !p.busy?.error) toast(t('dr.taskDone')); } prevWorking.current = !!working; }, [working]); // eslint-disable-line
  if (!p) return <p className="muted">{t('common.loading')}</p>;
  // Run a paid action after the user confirms the estimated cost
  const ask = (title, cost, path, body, extra) => setSpend({ title, cost, extra, run: async () => {
    setSpend(null);
    try { await post(path, body); await reload(); refresh(); } catch (e) { onErr(e); reload(); }
  } });
  const ctx = { p, setP, reload, ask, me, t, onErr, setStep };
  const eps = p.episodes || [];
  const done = { source: !!p.bible?.characters, script: eps.length && eps.every((e) => e.script), cast: p.refs.length > 0, board: eps.length && eps.every((e) => e.shots?.length), render: false };
  return <>
    <div className="page-head"><div><div className="small muted"><Link to="/app/director">{t('nav.director')}</Link> /</div><h1>{p.bible?.title || p.title}</h1>
      <p>{p.bible?.logline || t('dr.units', { n: fmtNum(p.source_chars) })}</p></div>
      <div className="row wrap">
        <a className="btn" href={`/api/director/projects/${p.id}/export/script.txt`}>{t('dr.exportScript')}</a>
        <a className="btn" href={`/api/director/projects/${p.id}/export/storyboard.csv`}>{t('dr.exportBoard')}</a>
      </div></div>
    <Disclaimer />
    {working && <div className="notice gold dr-busy"><div className="grow"><b>{t('dr.task.' + p.busy.task)}…</b> <span className="muted small">{p.busy.label ? (t('dr.ae.step.' + p.busy.label) !== 'dr.ae.step.' + p.busy.label ? t('dr.ae.step.' + p.busy.label) : p.busy.label) : ''} · {t('dr.canLeave')}</span>
      <div className="track" style={{ marginTop: 8 }}><div className="fill gold" style={{ width: Math.max(4, (100 * (p.busy.done || 0)) / (p.busy.total || 1)) + '%' }} /></div></div></div>}
    {p.busy?.error && <div className="notice err row between"><span>{t('dr.taskFailed', { task: t('dr.task.' + p.busy.task) })} <span className="small">({t('err.' + p.busy.error) !== 'err.' + p.busy.error ? t('err.' + p.busy.error) : p.busy.error})</span> · {t('dr.refunded')}</span>
      <button className="btn sm" onClick={async () => { await post(`/director/projects/${p.id}/clear-error`); reload(); }}>{t('common.close')}</button></div>}
    <div className="dr-steps">{STEPS.map((k, i) => <button key={k} className={(step === k ? 'on ' : '') + (done[k] ? 'done' : '')} onClick={() => setStep(k)}><span className="n">{done[k] ? '✓' : i + 1}</span>{t('dr.step.' + k)}</button>)}</div>
    {step === 'source' && <SourceStep {...ctx} />}
    {step === 'script' && <ScriptStep {...ctx} />}
    {step === 'cast' && <CastStep {...ctx} />}
    {step === 'board' && <BoardStep {...ctx} />}
    {step === 'render' && <RenderStep {...ctx} />}
    {spend && <Spend title={spend.title} cost={spend.cost} balance={me.balance} onClose={() => setSpend(null)} onOk={spend.run}>{spend.extra}</Spend>}
  </>;
}

// ---------- step 1: source & adaptation plan ----------
function SourceStep({ p, reload, ask, t, onErr, setStep }) {
  const a = p.analysis || {};
  const [presets] = useLoad(() => api('/culture-presets'), []);
  const [s, setS] = useState(p.settings);
  const [preview, setPreview] = useState(null);
  useEffect(() => setS(p.settings), [p.settings]);
  const units = p.source_chars;
  const total = s.episodes * s.ep_seconds;
  const perMin = Math.round(units / Math.max(1, total / 60));
  const level = perMin > 15000 ? 'heavy' : perMin < 1500 ? 'expand' : 'ok';
  const analyzeCost = p.prices.analyze_per_10k * Math.max(1, Math.ceil(units / 10000));
  const planCost = p.prices.plan + p.prices.outline_ep * s.episodes;
  const recs = a.recommendations || p.recommendations;
  const saveS = async (patch) => { const n = { ...s, ...patch }; setS(n); try { await put('/director/projects/' + p.id, { settings: n }); } catch (e) { onErr(e); } };
  const tm = p.models.text.find((m) => m.id === Number(s.text_model_id)) || p.models.text[0];
  return <div className="grid g2" style={{ alignItems: 'start' }}>
    <div className="col gap-lg">
      <div className="card col gap">
        <div className="card-head"><h2>{t('dr.source')}</h2><button className="btn sm ghost" onClick={async () => setPreview(preview ? null : (await api(`/director/projects/${p.id}/source?limit=3000`)).text)}>{preview ? t('common.close') : t('dr.preview')}</button></div>
        <div className="grid g3">
          <div className="kpi"><div className="label">{t('dr.length')}</div><div className="value" style={{ fontSize: 22 }}>{fmtNum(units)}</div><div className="muted small">{t('dr.lengthUnit')}</div></div>
          <div className="kpi"><div className="label">{t('dr.readTime')}</div><div className="value" style={{ fontSize: 22 }}>{fmtDur((units / 400) * 60)}</div><div className="muted small">{t('dr.readTimeD')}</div></div>
          <div className="kpi"><div className="label">{t('dr.parts')}</div><div className="value" style={{ fontSize: 22 }}>{a.parts || Math.max(1, Math.ceil(units / 6000))}</div><div className="muted small">{t('dr.partsD')}</div></div>
        </div>
        {preview && <pre className="dr-preview">{preview}</pre>}
        <div className="row between"><span className="muted small">{a.at ? t('dr.analyzedAt', { t: fmtTime(a.at) }) : t('dr.analyzeHint')}</span>
          <button className={'btn ' + (a.at ? '' : 'gold')} disabled={!!p.busy?.task} onClick={() => ask(t('dr.analyze'), analyzeCost, `/director/projects/${p.id}/analyze`, {}, <p className="muted">{t('dr.analyzeD')}</p>)}>{a.at ? t('dr.reanalyze') : t('dr.analyze')} · {fmtNum(analyzeCost)}</button></div>
      </div>
      {a.logline && <div className="card col gap">
        <h2>{t('dr.analysis')}</h2>
        <div className="chips">{[a.genre, a.tone].filter(Boolean).map((x) => <span key={x} className="chip">{x}</span>)}{(a.themes || []).map((x) => <span key={x} className="chip">{x}</span>)}</div>
        <p><b>{t('dr.logline')}：</b>{a.logline}</p>
        {a.synopsis && <p className="muted">{a.synopsis}</p>}
        {!!a.main_characters?.length && <div><div className="label small muted">{t('dr.mainChars')}</div>{a.main_characters.map((c) => <div key={c.name} className="small" style={{ marginTop: 4 }}><b>{c.name}</b> · {c.role} — {c.arc}</div>)}</div>}
        {!!a.turning_points?.length && <div><div className="label small muted">{t('dr.turns')}</div><ol className="small" style={{ margin: '4px 0 0 18px' }}>{a.turning_points.map((x, i) => <li key={i}>{x}</li>)}</ol></div>}
        {a.cut_suggestions && <div className="notice"><div><b className="small">{t('dr.cuts')}</b><div className="small">{a.cut_suggestions}</div></div></div>}
        {!!a.sensitive?.length && <div className="notice warn"><div><b className="small">{t('dr.sensitive')}</b><div className="small">{a.sensitive.join('；')}</div></div></div>}
      </div>}
    </div>
    <div className="card col gap-lg">
      <div className="card-head"><h2>{t('dr.plan')}</h2></div>
      <Field label={t('dr.recs')} hint={t('dr.recsHint')}>
        <div className="grid g3">{recs.map((r) => <button key={r.pace} className={'dr-rec' + (s.episodes === r.episodes && s.ep_seconds === r.ep_seconds ? ' on' : '')} onClick={() => saveS({ episodes: r.episodes, ep_seconds: r.ep_seconds })}>
          <b>{t('dr.pace.' + r.pace)}</b><span>{t('dr.epsxsec', { n: r.episodes, s: r.ep_seconds })}</span><span className="muted small">{t('dr.totalMin', { n: r.total_minutes })}</span></button>)}</div>
      </Field>
      <div className="grid g2">
        <Field label={t('dr.episodes')}><input className="input" type="number" min={1} max={200} value={s.episodes} onChange={(e) => setS({ ...s, episodes: Number(e.target.value) })} onBlur={() => saveS({})} /></Field>
        <Field label={t('dr.epSeconds')} hint={t('dr.epSecondsHint')}><input className="input" type="number" min={15} max={1200} step={5} value={s.ep_seconds} onChange={(e) => setS({ ...s, ep_seconds: Number(e.target.value) })} onBlur={() => saveS({})} /></Field>
      </div>
      <div className={'notice ' + (level === 'ok' ? '' : 'warn')}><div className="small"><b>{t('dr.runtime', { d: fmtDur(total) })}</b> · {t('dr.perMin', { n: fmtNum(perMin) })}<div>{t('dr.level.' + level)}</div></div></div>
      <Field label={t('dr.genre')}><div className="chips">{GENRES.map((g) => <button key={g} className={'chip' + ((s.genre || 'keep') === g ? ' on' : '')} onClick={() => saveS({ genre: g === 'keep' ? '' : g })}>{t('dr.genre.' + g)}</button>)}</div></Field>
      <div className="grid g3">
        <Field label={t('create.aspect')}><select className="input" value={s.aspect} onChange={(e) => saveS({ aspect: e.target.value })}><option value="9:16">9:16 {t('dr.vertical')}</option><option value="16:9">16:9 {t('dr.horizontal')}</option></select></Field>
        <Field label={t('dr.region')}><select className="input" value={s.region} onChange={(e) => saveS({ region: e.target.value })}>{(presets || []).map((x) => <option key={x.id} value={x.id}>{t('cult.' + x.id)}</option>)}</select></Field>
        <Field label={t('dr.outLang')}><select className="input" value={s.lang} onChange={(e) => saveS({ lang: e.target.value })}>{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field>
      </div>
      <Field label={t('dr.cast')} hint={t('dr.castHint')}><CastSelect value={s.cast} onChange={(x) => saveS({ cast: x })} /></Field>
      <Field label={t('dr.tone')}><input className="input" value={s.tone || ''} placeholder={t('dr.tonePh')} onChange={(e) => setS({ ...s, tone: e.target.value })} onBlur={() => saveS({})} /></Field>
      <Field label={t('dr.notes')} hint={t('dr.notesHint')}><textarea className="input" rows={4} value={s.notes || ''} placeholder={t('dr.notesPh')} onChange={(e) => setS({ ...s, notes: e.target.value })} onBlur={() => saveS({})} /></Field>
      <Field label={t('dr.textModel')} hint={t('dr.textModelHint')}><select className="input" value={s.text_model_id || ''} onChange={(e) => saveS({ text_model_id: Number(e.target.value) || null })}>
        {p.models.text.map((m) => <option key={m.id} value={m.id || ''}>{m.id ? m.name : t('dr.defaultModel')} · ×{(m.credits / 100).toFixed(2)}</option>)}</select></Field>
      <div className="row between">
        <span className="muted small">{p.bible?.characters ? t('dr.replanWarn') : t('dr.planHint')}</span>
        <button className="btn gold lg" disabled={!!p.busy?.task} onClick={() => ask(p.bible?.characters ? t('dr.replan') : t('dr.makePlan'), planCost, `/director/projects/${p.id}/plan`, { settings: s },
          <div className="col gap"><p>{t('dr.planD', { n: s.episodes, s: s.ep_seconds })}</p><p className="muted small">{t('dr.modelUsed', { m: tm.id ? tm.name : t('dr.defaultModel') })}</p>{p.bible?.characters && <div className="notice warn small">{t('dr.replanWarn')}</div>}</div>)}>
          {p.bible?.characters ? t('dr.replan') : t('dr.makePlan')} · {fmtNum(planCost)}</button>
      </div>
      {p.bible?.characters && <button className="btn" onClick={() => setStep('script')}>{t('dr.next')}: {t('dr.step.script')} →</button>}
    </div>
  </div>;
}

// ---------- step 2: outline & screenplay ----------
function ScriptStep({ p, setP, ask, t, onErr }) {
  const eps = p.episodes || [];
  const [no, setNo] = useState(eps[0]?.no || 1);
  const [note, setNote] = useState('');
  const [edit, setEdit] = useState(null);
  const [ext, setExt] = useState(null);
  const ep = eps.find((e) => e.no === no) || eps[0];
  const B = p.bible || {};
  const cname = (id) => (B.characters || []).find((c) => c.id === id)?.name || id;
  if (!eps.length) return <div className="empty"><h3>{t('dr.noPlanT')}</h3><p>{t('dr.noPlanS')}</p></div>;
  const missing = eps.filter((e) => !e.script);
  const lang = p.settings.lang;
  const scriptSec = ep?.script ? ep.script.scenes.reduce((n, sc) => n + sc.blocks.reduce((m, b) => m + (b.t === 'dialogue' ? speakSec(b.text, lang) : 2), 0), 0) : 0;
  const saveEp = async (patch) => { try { setP(await put(`/director/projects/${p.id}/episodes/${ep.no}`, patch)); setEdit(null); } catch (e) { onErr(e); } };
  return <div className="dr-split">
    <div className="card dr-eplist">
      <div className="card-head"><h3>{t('dr.epsN', { n: eps.length })}</h3></div>
      <div className="dr-scroll">{eps.map((e) => <button key={e.no} className={'dr-ep' + (e.no === ep.no ? ' on' : '')} onClick={() => setNo(e.no)}>
        <span className="no">{e.no}</span><span className="grow ellipsis">{e.title}</span>
        {e.paywall && <span className="badge gold" title={t('dr.paywallD')}>{t('dr.paywall')}</span>}
        <span className={'dot ' + (e.shots?.length ? 'ok' : e.script ? 'gold' : '')} title={t(e.shots?.length ? 'dr.st.board' : e.script ? 'dr.st.script' : 'dr.st.outline')} /></button>)}</div>
      <div className="col gap" style={{ marginTop: 10 }}>
        {missing.length > 0 && <button className="btn gold" disabled={!!p.busy?.task} onClick={() => ask(t('dr.scriptAll'), missing.length * p.prices.script_ep, `/director/projects/${p.id}/script`, { episodes: missing.map((e) => e.no) }, <p>{t('dr.scriptAllD', { n: missing.length })}</p>)}>
          {t('dr.scriptAll')} ({missing.length}) · {fmtNum(missing.length * p.prices.script_ep)}</button>}
        <button className="btn" onClick={() => setExt({ count: 5, note: '' })}><Icon name="plus" size={15} />{t('dr.extend')}</button>
      </div>
    </div>
    <div className="col gap-lg">
      <div className="card col gap">
        <div className="card-head"><div><h2>{ep.no}. {ep.title}</h2><div className="muted small">{t('dr.target', { d: fmtDur(ep.target_seconds) })}{ep.paywall ? ' · ' + t('dr.paywallD') : ''}</div></div>
          <button className="btn sm" onClick={() => setEdit({ ...ep, beatsText: (ep.beats || []).join('\n') })}>{t('dr.editOutline')}</button></div>
        <p>{ep.summary}</p>
        <div className="grid g2">
          <div className="dr-beat"><span className="label">{t('dr.hook')}</span>{ep.hook || '—'}</div>
          <div className="dr-beat"><span className="label">{t('dr.cliff')}</span>{ep.cliffhanger || '—'}</div>
        </div>
        {!!ep.beats?.length && <ol className="small" style={{ margin: '0 0 0 18px' }}>{ep.beats.map((b, i) => <li key={i}>{b}</li>)}</ol>}
      </div>
      <div className="card col gap">
        <div className="card-head"><div><h2>{t('dr.screenplay')}</h2>{ep.script && <div className="muted small">{t('dr.scriptEst', { d: fmtDur(scriptSec), n: ep.script.scenes.length })}</div>}</div>
          <div className="row">{ep.script && <a className="btn sm" href={`/api/director/projects/${p.id}/export/script.txt?ep=${ep.no}`}>{t('dr.export')}</a>}
            <button className={'btn sm ' + (ep.script ? '' : 'gold')} disabled={!!p.busy?.task} onClick={() => ask(t('dr.writeScript'), p.prices.script_ep, `/director/projects/${p.id}/script`, { episodes: [ep.no] })}>{ep.script ? t('dr.rewriteAll') : t('dr.writeScript')} · {p.prices.script_ep}</button></div></div>
        {!ep.script ? <div className="empty" style={{ padding: 28 }}>{t('dr.noScript')}</div> : <div className="screenplay">
          {ep.script.scenes.map((sc) => <div key={sc.id} className="sp-scene">
            <div className="sp-head">{ep.no}-{sc.id}　{sc.heading}</div>
            {sc.blocks.map((b, i) => b.t === 'dialogue' ? <div key={i} className="sp-dlg"><div className="sp-char">{cname(b.char)}{b.vo ? ' (V.O.)' : ''}</div>{b.paren && <div className="sp-paren">({b.paren})</div>}<div>{b.text}</div></div>
              : <p key={i} className="sp-action">{b.text}</p>)}
          </div>)}</div>}
        {ep.script && <div className="col gap" style={{ borderTop: '1px solid var(--line)', paddingTop: 14 }}>
          <Field label={t('dr.tweak')} hint={t('dr.tweakHint')}><textarea className="input" rows={3} value={note} placeholder={t('dr.tweakPh')} onChange={(e) => setNote(e.target.value)} /></Field>
          <div className="row end"><button className="btn primary" disabled={!note.trim() || !!p.busy?.task} onClick={() => { ask(t('dr.tweakGo'), p.prices.rewrite_ep, `/director/projects/${p.id}/script`, { episodes: [ep.no], note }); setNote(''); }}>{t('dr.tweakGo')} · {p.prices.rewrite_ep}</button></div>
        </div>}
      </div>
    </div>
    {edit && <Modal title={t('dr.editOutline')} wide onClose={() => setEdit(null)} footer={<><button className="btn ghost" onClick={() => setEdit(null)}>{t('common.cancel')}</button>
      <button className="btn primary" onClick={() => saveEp({ title: edit.title, summary: edit.summary, hook: edit.hook, cliffhanger: edit.cliffhanger, paywall: edit.paywall, target_seconds: Number(edit.target_seconds) || ep.target_seconds, beats: edit.beatsText.split('\n').map((x) => x.trim()).filter(Boolean) })}>{t('common.save')}</button></>}>
      <div className="grid g2"><Field label={t('dr.epTitle')}><input className="input" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
        <Field label={t('dr.epSeconds')}><input className="input" type="number" value={edit.target_seconds} onChange={(e) => setEdit({ ...edit, target_seconds: e.target.value })} /></Field></div>
      <Field label={t('dr.summary')}><textarea className="input" rows={3} value={edit.summary} onChange={(e) => setEdit({ ...edit, summary: e.target.value })} /></Field>
      <Field label={t('dr.hook')} hint={t('dr.hookHint')}><input className="input" value={edit.hook} onChange={(e) => setEdit({ ...edit, hook: e.target.value })} /></Field>
      <Field label={t('dr.beats')} hint={t('dr.beatsHint')}><textarea className="input" rows={4} value={edit.beatsText} onChange={(e) => setEdit({ ...edit, beatsText: e.target.value })} /></Field>
      <Field label={t('dr.cliff')} hint={t('dr.cliffHint')}><input className="input" value={edit.cliffhanger} onChange={(e) => setEdit({ ...edit, cliffhanger: e.target.value })} /></Field>
      <label className="row small" style={{ cursor: 'pointer' }}><input type="checkbox" checked={!!edit.paywall} onChange={(e) => setEdit({ ...edit, paywall: e.target.checked })} />{t('dr.paywallD')}</label>
    </Modal>}
    {ext && <Modal title={t('dr.extend')} onClose={() => setExt(null)} footer={<><button className="btn ghost" onClick={() => setExt(null)}>{t('common.cancel')}</button>
      <button className="btn gold" disabled={!!p.busy?.task} onClick={() => { const x = ext; setExt(null); ask(t('dr.extend'), x.count * p.prices.outline_ep, `/director/projects/${p.id}/extend`, { count: x.count, note: x.note }); }}>{t('common.continue')}</button></>}>
      <p className="muted">{t('dr.extendD')}</p>
      <Field label={t('dr.extendCount')}><input className="input" type="number" min={1} max={30} value={ext.count} onChange={(e) => setExt({ ...ext, count: Number(e.target.value) })} /></Field>
      <Field label={t('dr.extendNote')}><textarea className="input" rows={4} value={ext.note} placeholder={t('dr.extendPh')} onChange={(e) => setExt({ ...ext, note: e.target.value })} /></Field>
    </Modal>}
  </div>;
}

// ---------- step 3: cast & locations with reference images ----------
function RefGrid({ p, setP, entity, kind, t, onErr }) {
  const refs = p.refs.filter((r) => r.entity === entity);
  const [picking, setPicking] = useState(false);
  const pick = async (a) => { setPicking(false); try { setP(await post(`/director/projects/${p.id}/refs/from-asset`, { entity, asset_id: a.id })); } catch (e) { onErr(e); } };
  const upload = async (files) => {
    const bad = checkRefs(files, refs, p.max_refs); if (bad) return onErr(bad);
    const fd = new FormData(); fd.append('entity', entity); [...files].forEach((f) => fd.append('files', f));
    try { setP(await api(`/director/projects/${p.id}/refs`, { method: 'POST', form: fd })); } catch (e) { onErr(e); }
  };
  return <><div className="dr-refs">
    {refs.map((r) => <div key={r.id} className={'thumb' + (r.is_primary ? ' primary' : '')} onContextMenu={r.locked ? (e) => e.preventDefault() : undefined}><RefMedia src={r.url} video={r.kind === 'video'} />
      {r.is_primary ? <span className="tag badge gold">★</span> : null}
      {r.locked ? <span className={'tag badge' + (r.is_primary ? ' tag2' : '')}>{t('as.libTag')}</span> : null}
      <div className="acts">{!r.is_primary && <button className="btn sm" title={t('dr.setPrimary')} onClick={async () => setP(await put(`/director/projects/${p.id}/refs/${r.id}/primary`))}>★</button>}
        <button className="btn sm" title={t('common.delete')} onClick={async () => setP(await del(`/director/projects/${p.id}/refs/${r.id}`))}>✕</button></div></div>)}
    {refs.length < p.max_refs && <label className="dropzone"><span>+<br /><span className="small">{refs.length}/{p.max_refs}</span></span><input type="file" accept={REF_ACCEPT} multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ''; }} /></label>}
    {refs.length < p.max_refs && <RefPickTile startKind={kind === 'set' ? 'scene' : undefined} onFiles={upload} />}
    {refs.length < p.max_refs && kind && <button className="dropzone as-from" onClick={() => setPicking(true)}><span><Icon name={kind} size={18} /><br /><span className="small">{t('as.fromAsset.' + kind)}</span></span></button>}
  </div>
  {picking && <AssetPicker kind={kind} onPick={pick} onClose={() => setPicking(false)} />}
  <RefQuota items={refs} max={p.max_refs} note={refs.some((r) => r.kind === 'video') ? t('up.videoNote') : null} /></>;
}
function CastStep({ p, setP, t, onErr }) {
  const B = p.bible || {};
  const [edit, setEdit] = useState(null);
  if (!B.characters) return <div className="empty"><h3>{t('dr.noPlanT')}</h3><p>{t('dr.noPlanS')}</p></div>;
  const saveBible = async (patch) => { try { setP(await put(`/director/projects/${p.id}/bible`, patch)); setEdit(null); } catch (e) { onErr(e); } };
  const saveEntity = () => {
    const list = edit.kind === 'c' ? 'characters' : 'locations';
    const arr = (B[list] || []).some((x) => x.id === edit.id) ? B[list].map((x) => (x.id === edit.id ? { ...edit, kind: undefined } : x)) : [...(B[list] || []), { ...edit, kind: undefined }];
    saveBible({ [list]: arr });
  };
  const count = (id) => p.refs.filter((r) => r.entity === id).length;
  const missing = [...B.characters.filter((c) => c.role !== 'minor'), ...(B.locations || [])].filter((x) => !count(x.id)).length;
  return <div className="col gap-lg">
    <div className="notice"><div className="small"><b>{t('dr.refsWhy')}</b> {t('dr.refsWhyD', { n: p.max_refs })}{missing > 0 && <div style={{ marginTop: 4, color: 'var(--warn)' }}>{t('dr.refsMissing', { n: missing })}</div>}</div></div>
    <div className="card col gap"><div className="card-head"><h2>{t('dr.style')}</h2><button className="btn sm" onClick={() => setEdit({ kind: 'style', ...(B.style || {}) })}>{t('common.edit')}</button></div>
      <p className="small"><b>{t('dr.visual')}：</b>{B.style?.visual || '—'}</p><p className="small muted"><b>{t('dr.music')}：</b>{B.style?.music || '—'}</p></div>
    <div className="row between"><h2>{t('dr.cast')}</h2><button className="btn sm" onClick={() => setEdit({ kind: 'c', id: 'c' + (B.characters.length + 1) + Math.random().toString(36).slice(2, 4), name: '', role: 'support', look: '', costume: '' })}><Icon name="plus" size={14} />{t('common.add')}</button></div>
    <div className="grid g2">{B.characters.map((c) => <div key={c.id} className="card col gap">
      <div className="card-head"><div><h3>{c.name} <span className={'badge ' + (c.role === 'lead' ? 'gold' : '')}>{t('dr.role.' + (c.role || 'support'))}</span></h3><div className="muted small">{[c.gender, c.age, c.personality].filter(Boolean).join(' · ')}</div></div>
        <button className="btn sm ghost" onClick={() => setEdit({ kind: 'c', ...c })}>{t('common.edit')}</button></div>
      <p className="small"><b>{t('dr.look')}：</b>{c.look}</p><p className="small"><b>{t('dr.costume')}：</b>{c.costume}</p>
      <div className="muted small">{t('dr.refTipChar')}</div>
      <RefGrid p={p} setP={setP} entity={c.id} kind="actor" t={t} onErr={onErr} />
    </div>)}</div>
    <div className="row between"><h2>{t('dr.locations')}</h2><button className="btn sm" onClick={() => setEdit({ kind: 'l', id: 's' + ((B.locations || []).length + 1) + Math.random().toString(36).slice(2, 4), name: '', int_ext: 'INT', time: 'DAY', description: '' })}><Icon name="plus" size={14} />{t('common.add')}</button></div>
    <div className="grid g2">{(B.locations || []).map((l) => <div key={l.id} className="card col gap">
      <div className="card-head"><div><h3>{l.name}</h3><div className="muted small">{l.int_ext} · {l.time}</div></div><button className="btn sm ghost" onClick={() => setEdit({ kind: 'l', ...l })}>{t('common.edit')}</button></div>
      <p className="small">{l.description}</p><div className="muted small">{t('dr.refTipLoc')}</div>
      <RefGrid p={p} setP={setP} entity={l.id} kind="set" t={t} onErr={onErr} />
    </div>)}</div>
    {edit && <Modal title={edit.kind === 'style' ? t('dr.style') : edit.kind === 'c' ? t('dr.character') : t('dr.location')} wide onClose={() => setEdit(null)} footer={<><button className="btn ghost" onClick={() => setEdit(null)}>{t('common.cancel')}</button>
      <button className="btn primary" onClick={() => (edit.kind === 'style' ? saveBible({ style: { ...(B.style || {}), visual: edit.visual, music: edit.music } }) : saveEntity())}>{t('common.save')}</button></>}>
      {edit.kind === 'style' ? <>
        <Field label={t('dr.visual')} hint={t('dr.visualHint')}><textarea className="input" rows={4} value={edit.visual || ''} onChange={(e) => setEdit({ ...edit, visual: e.target.value })} /><div><PromptButton scope="scene" value={edit.visual} onChange={(x) => setEdit({ ...edit, visual: x })} /></div></Field>
        <Field label={t('dr.music')}><input className="input" value={edit.music || ''} onChange={(e) => setEdit({ ...edit, music: e.target.value })} /></Field></>
        : edit.kind === 'c' ? <>
          <div className="grid g3"><Field label={t('dr.name')}><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label={t('dr.roleL')}><select className="input" value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}>{['lead', 'support', 'minor'].map((r) => <option key={r} value={r}>{t('dr.role.' + r)}</option>)}</select></Field>
            <Field label={t('dr.age')}><input className="input" value={edit.age || ''} onChange={(e) => setEdit({ ...edit, age: e.target.value })} /></Field></div>
          <Field label={t('dr.look')} hint={t('dr.lookHint')}><textarea className="input" rows={3} value={edit.look || ''} onChange={(e) => setEdit({ ...edit, look: e.target.value })} /><div><PromptButton scope="character" value={edit.look} onChange={(x) => setEdit({ ...edit, look: x })} /></div></Field>
          <Field label={t('dr.costume')}><input className="input" value={edit.costume || ''} onChange={(e) => setEdit({ ...edit, costume: e.target.value })} /></Field>
          <Field label={t('dr.voice')}><input className="input" value={edit.voice || ''} onChange={(e) => setEdit({ ...edit, voice: e.target.value })} /></Field></>
        : <>
          <div className="grid g3"><Field label={t('dr.name')}><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="INT / EXT"><select className="input" value={edit.int_ext} onChange={(e) => setEdit({ ...edit, int_ext: e.target.value })}><option>INT</option><option>EXT</option></select></Field>
            <Field label={t('dr.time')}><select className="input" value={edit.time} onChange={(e) => setEdit({ ...edit, time: e.target.value })}>{['DAY', 'NIGHT', 'DUSK', 'DAWN'].map((x) => <option key={x}>{x}</option>)}</select></Field></div>
          <Field label={t('dr.locDesc')} hint={t('dr.lookHint')}><textarea className="input" rows={4} value={edit.description || ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /><div><PromptButton scope="scene" value={edit.description} onChange={(x) => setEdit({ ...edit, description: x })} /></div></Field></>}
    </Modal>}
  </div>;
}

// ---------- step 4: storyboard ----------
function ModelPicker({ p, value, onChange, t }) {
  if (!p.models.video.length) return <div className="notice warn small">{t('dr.noVideoModel')}</div>;
  return <div className="dr-models">{p.models.video.map((m) => <button key={m.id} className={'dr-model' + (Number(value) === m.id ? ' on' : '')} onClick={() => onChange(m.id)}>
    <b>{m.name}</b><span className="small">{t('dr.maxShot', { n: m.max_sec })}</span><span className="small muted">{t('dr.perSec', { n: m.credits })}</span></button>)}</div>;
}
function Timeline({ shots, target, max, jobs }) {
  const total = shots.reduce((n, s) => n + Number(s.duration || 0), 0) || 1;
  const width = Math.max(total, target || 0);
  return <div className="dr-timeline" title={`${fmtDur(total)} / ${fmtDur(target)}`}>
    {shots.map((s, i) => <div key={s.id} className={'seg-' + (jobs?.[s.id]?.status || (s.duration > max ? 'over' : 'idle'))} style={{ width: (100 * s.duration) / width + '%' }} title={`#${i + 1} · ${s.duration}s`} />)}
    {target > total && <div className="gap" style={{ width: (100 * (target - total)) / width + '%' }} />}
  </div>;
}
function BoardStep({ p, setP, ask, t, onErr }) {
  const eps = p.episodes || [];
  const scripted = eps.filter((e) => e.script);
  const [no, setNo] = useState((eps.find((e) => e.shots?.length) || scripted[0] || eps[0] || {}).no);
  const [model, setModel] = useState(p.settings.video_model_id || p.models.video[0]?.id);
  const [edit, setEdit] = useState(null);
  const ep = eps.find((e) => e.no === no);
  const vm = p.models.video.find((m) => m.id === Number(model));
  const B = p.bible || {};
  const cname = (id) => (B.characters || []).find((c) => c.id === id)?.name || id;
  if (!scripted.length) return <div className="empty"><h3>{t('dr.noScriptT')}</h3><p>{t('dr.noScriptS')}</p></div>;
  const unboarded = scripted.filter((e) => !e.shots?.length);
  const shots = ep?.shots || [];
  const total = shots.reduce((n, s) => n + Number(s.duration || 0), 0);
  const max = vm?.max_sec || 30;
  const optN = vm ? shots.filter((x) => x.prompts?.[vm.id]).length : 0;
  const call = async (fn) => { try { setP(await fn()); } catch (e) { onErr(e); } };
  return <div className="col gap-lg">
    <div className="card col gap">
      <div className="card-head"><div><h2>{t('dr.videoModel')}</h2><div className="muted small">{t('dr.videoModelHint')}</div></div></div>
      <ModelPicker p={p} value={model} onChange={setModel} t={t} />
      <div className="row between wrap">
        <span className="muted small">{t('dr.boardHint', { n: max })}</span>
        {unboarded.length > 0 && <button className="btn gold" disabled={!!p.busy?.task || !vm} onClick={() => ask(t('dr.boardAll'), unboarded.length * p.prices.storyboard_ep, `/director/projects/${p.id}/storyboard`, { episodes: unboarded.map((e) => e.no), model_id: model }, <p>{t('dr.boardAllD', { n: unboarded.length, m: vm?.name, s: max })}</p>)}>
          {t('dr.boardAll')} ({unboarded.length}) · {fmtNum(unboarded.length * p.prices.storyboard_ep)}</button>}
      </div>
    </div>
    <div className="card col gap">
      <div className="card-head wrap">
        <div className="row"><select className="input" style={{ width: 'auto' }} value={no} onChange={(e) => setNo(Number(e.target.value))}>{eps.map((e) => <option key={e.no} value={e.no} disabled={!e.script}>{e.no}. {e.title}{e.shots?.length ? ` · ${e.shots.length}` : ''}</option>)}</select>
          {ep?.shots?.length > 0 && <span className="muted small">{t('dr.shotsSum', { n: shots.length, d: fmtDur(total), t: fmtDur(ep.target_seconds) })}</span>}</div>
        <div className="row wrap">
          {ep?.shots?.length > 0 && <a className="btn sm" href={`/api/director/projects/${p.id}/export/storyboard.csv?ep=${ep.no}`}>CSV</a>}
          {shots.length > 0 && vm && <button className="btn sm" style={{ maxWidth: "100%", whiteSpace: "normal", height: "auto" }} disabled={!!p.busy?.task} title={t('dr.optD', { m: vm.name })} onClick={() => ask(t('dr.optT', { m: vm.name }), p.prices.prompt_opt_ep, `/director/projects/${p.id}/optimize`, { episodes: [ep.no], model_id: vm.id }, <p className="small">{t('dr.optD', { m: vm.name })}</p>)}>
            {t('dr.opt', { m: vm.name })}{optN ? ` (${optN}/${shots.length})` : ''} · {p.prices.prompt_opt_ep}</button>}
          {ep?.script && <button className={'btn sm ' + (shots.length ? '' : 'gold')} disabled={!!p.busy?.task || !vm} onClick={() => ask(shots.length ? t('dr.reboard') : t('dr.board'), p.prices.storyboard_ep, `/director/projects/${p.id}/storyboard`, { episodes: [ep.no], model_id: model }, shots.length ? <div className="notice warn small">{t('dr.reboardWarn')}</div> : null)}>{shots.length ? t('dr.reboard') : t('dr.board')} · {p.prices.storyboard_ep}</button>}
        </div>
      </div>
      {!shots.length ? <div className="empty" style={{ padding: 28 }}>{t('dr.noBoard')}</div> : <>
        <Timeline shots={shots} target={ep.target_seconds} max={max} jobs={p.jobs} />
        {Math.abs(total - ep.target_seconds) > ep.target_seconds * 0.2 && <div className="notice warn small">{t('dr.lengthOff', { d: fmtDur(total), t: fmtDur(ep.target_seconds) })}</div>}
        <div className="table-wrap"><table className="t dr-shots"><thead><tr><th>#</th><th>{t('dr.sh.dur')}</th><th>{t('dr.sh.camera')}</th><th>{t('dr.sh.visual')}</th><th>{t('dr.sh.dialogue')}</th><th>{t('dr.sh.refs')}</th><th></th></tr></thead><tbody>
          {shots.map((s, i) => {
            const refs = s.refs?.length ? s.refs.length : null;
            return <tr key={s.id}>
              <td className="mono">{i + 1}{s.part && <div className="faint small">{s.part}</div>}</td>
              <td className={s.duration > max ? 'err-text' : ''}>{s.duration}s</td>
              <td className="small"><b>{t('sz.' + s.size)}</b><div className="muted">{t('ag.' + s.angle)} · {t('mv.' + s.move)}</div></td>
              <td className="small" style={{ maxWidth: 360 }}>{s.visual}<div className="faint">{(s.characters || []).map(cname).join('、')}{s.sound ? ' · ♪ ' + s.sound : ''}</div>{vm && s.prompts?.[vm.id] && <span className="badge ok" title={s.prompts[vm.id].text}>✓ {vm.name}</span>}</td>
              <td className="small" style={{ maxWidth: 260 }}>{(s.dialogue || []).map((d, k) => <div key={k}><b>{cname(d.char)}</b>：{d.text}</div>)}</td>
              <td className="small">{refs ? `${refs}/${p.max_refs}` : <span className="muted">{t('dr.auto')}</span>}{s.pose?.id ? <div><span className="badge gold">{t('pose.k.' + s.pose.kind)}</span></div> : null}</td>
              <td><div className="row" style={{ gap: 4 }}>
                <button className="btn sm ghost" title="↑" disabled={i === 0} onClick={() => call(() => post(`/director/projects/${p.id}/episodes/${ep.no}/shots/${s.id}/move`, { dir: -1 }))}>↑</button>
                <button className="btn sm ghost" title="↓" disabled={i === shots.length - 1} onClick={() => call(() => post(`/director/projects/${p.id}/episodes/${ep.no}/shots/${s.id}/move`, { dir: 1 }))}>↓</button>
                <button className="btn sm" onClick={() => setEdit({ ...s, dialogue: (s.dialogue || []).map((d) => ({ ...d })) })}>{t('common.edit')}</button>
                <button className="btn sm ghost" title={t('dr.addAfter')} onClick={() => call(() => post(`/director/projects/${p.id}/episodes/${ep.no}/shots`, { after: s.id, location_id: s.location_id, characters: s.characters }))}>+</button>
              </div></td></tr>;
          })}</tbody></table></div>
      </>}
    </div>
    {edit && <ShotEdit p={p} ep={ep} shot={edit} max={max} vm={vm} setP={setP} onClose={() => setEdit(null)} onSaved={(np) => { setP(np); setEdit(null); }} t={t} onErr={onErr} />}
  </div>;
}
function ShotEdit({ p, ep, shot, max, vm, setP, onClose, onSaved, t, onErr }) {
  const [s, setS] = useState(shot);
  const [ptab, setPtab] = useState(vm && shot.prompts?.[vm.id] ? 'model' : 'generic');
  const [opting, setOpting] = useState(false);
  const optimizeOne = async () => {
    setOpting(true);
    try {
      const np = await post(`/director/projects/${p.id}/optimize`, { shots: [s.id], model_id: vm.id });
      const fresh = np.episodes.find((e) => e.no === ep.no)?.shots.find((x) => x.id === s.id);
      if (fresh) setS({ ...s, prompts: fresh.prompts }); setPtab('model'); setP(np); toast(t('dr.optDone'));
    } catch (e) { onErr(e); } finally { setOpting(false); }
  };
  const mText = (vm && s.prompts?.[vm.id]?.text) || '';
  const setMText = (v) => set('prompts', { ...(s.prompts || {}), [vm.id]: { ...(s.prompts?.[vm.id] || {}), text: v } });
  const B = p.bible || {};
  const set = (k, v) => setS({ ...s, [k]: v });
  const refs = s.refs || [];
  const toggleRef = (id) => set('refs', refs.includes(id) ? refs.filter((x) => x !== id) : refs.length >= p.max_refs ? refs : [...refs, id]);
  const ents = [...(B.characters || []).map((c) => [c.id, c.name]), ...(B.locations || []).map((l) => [l.id, l.name])];
  const lineSec = (s.dialogue || []).reduce((n, d) => n + speakSec(d.text, p.settings.lang), 0);
  const save = async () => { try { onSaved(await put(`/director/projects/${p.id}/episodes/${ep.no}/shots/${s.id}`, { ...s, refs: refs.length ? refs : null })); } catch (e) { onErr(e); } };
  const remove = async () => { if (!confirm(t('dr.delShot'))) return; try { onSaved(await del(`/director/projects/${p.id}/episodes/${ep.no}/shots/${s.id}`)); } catch (e) { onErr(e); } };
  return <Modal title={t('dr.editShot')} wide onClose={onClose} footer={<><button className="btn ghost" style={{ marginRight: 'auto', color: 'var(--err)' }} onClick={remove}>{t('common.delete')}</button><button className="btn ghost" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" onClick={save}>{t('common.save')}</button></>}>
    <div className="grid g4">
      <Field label={t('dr.sh.dur')} hint={t('dr.maxShot', { n: max })}><input className="input" type="number" min={1} max={max} step={0.5} value={s.duration} onChange={(e) => set('duration', Number(e.target.value))} /></Field>
      <Field label={t('dr.sh.size')}><select className="input" value={s.size} onChange={(e) => set('size', e.target.value)}>{SIZES.map((x) => <option key={x} value={x}>{t('sz.' + x)}</option>)}</select></Field>
      <Field label={t('dr.sh.angle')}><select className="input" value={s.angle} onChange={(e) => set('angle', e.target.value)}>{ANGLES.map((x) => <option key={x} value={x}>{t('ag.' + x)}</option>)}</select></Field>
      <Field label={t('dr.sh.move')}><select className="input" value={s.move} onChange={(e) => set('move', e.target.value)}>{MOVES.map((x) => <option key={x} value={x}>{t('mv.' + x)}</option>)}</select></Field>
    </div>
    {lineSec > s.duration && <div className="notice warn small">{t('dr.tooMuchTalk', { n: Math.ceil(lineSec) })}</div>}
    <div className="grid g2">
      <Field label={t('dr.sh.chars')}><div className="chips">{(B.characters || []).map((c) => <button key={c.id} className={'chip' + ((s.characters || []).includes(c.id) ? ' on' : '')} onClick={() => set('characters', (s.characters || []).includes(c.id) ? s.characters.filter((x) => x !== c.id) : [...(s.characters || []), c.id])}>{c.name}</button>)}</div></Field>
      <div className="grid g2"><Field label={t('dr.location')}><select className="input" value={s.location_id} onChange={(e) => set('location_id', e.target.value)}><option value="">—</option>{(B.locations || []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
        <Field label={t('dr.sh.trans')}><select className="input" value={s.transition} onChange={(e) => set('transition', e.target.value)}>{TRANS.map((x) => <option key={x} value={x}>{t('tr.' + x)}</option>)}</select></Field></div>
    </div>
    <Field label={t('dr.sh.visual')}><textarea className="input" rows={2} value={s.visual} onChange={(e) => set('visual', e.target.value)} /><div><PromptButton scope="video" value={s.visual} onChange={(x) => set('visual', x)} /></div></Field>
    <Field label={t('dr.sh.dialogue')}>
      {(s.dialogue || []).map((d, i) => <div key={i} className="row" style={{ marginBottom: 6 }}>
        <select className="input" style={{ width: 140 }} value={d.char} onChange={(e) => set('dialogue', s.dialogue.map((x, k) => (k === i ? { ...x, char: e.target.value } : x)))}>{(B.characters || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <input className="input grow" value={d.text} onChange={(e) => set('dialogue', s.dialogue.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)))} />
        <button className="btn sm ghost" onClick={() => set('dialogue', s.dialogue.filter((_, k) => k !== i))}>✕</button></div>)}
      <div><button className="btn sm" onClick={() => set('dialogue', [...(s.dialogue || []), { char: (s.characters || [])[0] || (B.characters || [])[0]?.id, text: '' }])}>+ {t('dr.addLine')}</button></div></Field>
    <Field label={t('dr.sh.sound')}><input className="input" value={s.sound} onChange={(e) => set('sound', e.target.value)} /></Field>
    <Field label={t('dr.sh.prompt')} hint={ptab === 'model' ? t('dr.promptModelHint', { m: vm?.name }) : t('dr.promptHint')}>
      {vm && <div className="row between wrap" style={{ marginBottom: 6, gap: 8 }}>
        <div className="seg"><button className={ptab === 'generic' ? 'on' : ''} onClick={() => setPtab('generic')}>{t('dr.promptGeneric')}</button>
          <button className={ptab === 'model' ? 'on' : ''} onClick={() => setPtab('model')}>{vm.name}{mText ? ' ✓' : ''}</button></div>
        <button className="btn sm" disabled={opting || !!p.busy?.task} onClick={optimizeOne}>{opting ? t('common.working') : t('dr.optOne', { m: vm.name, n: p.prices.prompt_opt_shot })}</button></div>}
      {ptab === 'model' && vm
        ? (mText || s.prompts?.[vm.id] ? <textarea className="input mono" rows={6} value={mText} onChange={(e) => setMText(e.target.value)} /> : <div className="muted small" style={{ padding: '10px 0' }}>{t('dr.optNone', { m: vm.name })}</div>)
        : <textarea className="input mono" rows={4} value={s.prompt} onChange={(e) => set('prompt', e.target.value)} />}
      {(ptab !== 'model' || !vm || mText) && <div><PromptButton scope="video" value={ptab === 'model' && vm ? mText : s.prompt} onChange={(x) => (ptab === 'model' && vm ? setMText(x) : set('prompt', x))} /></div>}
    </Field>
    <Field label={t('pose.anchor')} hint={t('pose.anchorShotHint')}><PosePicker poses={p.poses} value={s.pose} onChange={(x) => set('pose', x)} /></Field>
    <Field label={t('dr.sh.refsPick', { n: refs.length, m: p.max_refs })} hint={t('dr.refsAutoHint')}>
      {!p.refs.length ? <div className="muted small">{t('dr.noRefs')}</div> : ents.filter(([id]) => p.refs.some((r) => r.entity === id)).map(([id, name]) => <div key={id} style={{ marginBottom: 8 }}>
        <div className="small muted">{name}</div>
        <div className="row wrap" style={{ gap: 6 }}>{p.refs.filter((r) => r.entity === id).map((r) => <button key={r.id} className={'dr-refpick' + (refs.includes(r.id) ? ' on' : '')} onClick={() => toggleRef(r.id)}><RefMedia src={r.url} video={r.kind === 'video'} />{refs.includes(r.id) && <span>{refs.indexOf(r.id) + 1}</span>}</button>)}</div></div>)}
    </Field>
  </Modal>;
}

// ---------- auto-edit: one click from shot clips to a finished episode ----------
function AutoEdit({ p, ep, doneN, ask, t }) {
  const [songs, setSongs] = useState([]);
  const [o, setO] = useState({ music: ep.final?.music ? 'keep' : p.music ? 'ai' : 'none', song_id: '', mood: '', subtitles: true, transitions: 'storyboard', beat_sync: true });
  useEffect(() => { api('/songs').then(setSongs).catch(() => {}); }, []);
  const set = (k, v) => setO((x) => ({ ...x, [k]: v }));
  const cost = doneN * (p.prices.autoedit_shot || 0) + (o.music === 'ai' ? p.prices.autoedit_music || 0 : 0);
  const f = ep.final;
  const musicOpts = [...(f?.music ? ['keep'] : []), ...(p.music ? ['ai'] : []), 'library', 'none'];
  const ok = o.music !== 'library' || o.song_id;
  return <div className="card col gap dr-ae">
    <div className="card-head wrap"><div><h2>{t('dr.ae.title')}</h2><p className="muted small">{t('dr.ae.sub')}</p></div></div>
    <div className="grid g2">
      <Field label={t('dr.ae.music')}>
        <div className="seg wrap">{musicOpts.map((k) => <button key={k} className={o.music === k ? 'on' : ''} onClick={() => set('music', k)}>{t('dr.ae.m.' + k)}</button>)}</div>
        {o.music === 'ai' && <input className="input" style={{ marginTop: 8 }} placeholder={t('dr.ae.moodPh')} value={o.mood} onChange={(e) => set('mood', e.target.value)} />}
        {o.music === 'library' && (songs.length ? <select className="input" style={{ marginTop: 8 }} value={o.song_id} onChange={(e) => set('song_id', e.target.value)}>
          <option value="">{t('dr.ae.pickSong')}</option>{songs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          : <div className="faint small" style={{ marginTop: 8 }}>{t('dr.ae.noSongs')}</div>)}
        {!p.music && <div className="faint small" style={{ marginTop: 6 }}>{t('dr.ae.noMusicUp')}</div>}
      </Field>
      <Field label={t('dr.ae.trans')}>
        <div className="seg wrap">{['storyboard', 'cut', 'soft'].map((k) => <button key={k} className={o.transitions === k ? 'on' : ''} onClick={() => set('transitions', k)}>{t('dr.ae.t.' + k)}</button>)}</div>
      </Field>
    </div>
    <div className="row wrap" style={{ gap: 18 }}>
      <label className="check"><input type="checkbox" checked={o.subtitles} onChange={(e) => set('subtitles', e.target.checked)} /> {t('dr.ae.subs')}</label>
      <label className="check"><input type="checkbox" checked={o.beat_sync && o.music !== 'none'} disabled={o.music === 'none'} onChange={(e) => set('beat_sync', e.target.checked)} /> {t('dr.ae.beat')}</label>
    </div>
    <div className="row between wrap">
      <span className="muted small">{t('dr.ae.costD', { n: doneN, s: p.prices.autoedit_shot || 0 })}{o.music === 'ai' ? ' + ' + t('dr.ae.costM', { m: p.prices.autoedit_music || 0 }) : ''}</span>
      <button className="btn gold" disabled={!!p.busy?.task || !ok} onClick={() => ask(t('dr.ae.run'), cost, `/director/projects/${p.id}/episodes/${ep.no}/autoedit`, o,
        <p>{t('dr.ae.runD', { n: doneN })}</p>)}>{f ? t('dr.ae.again') : t('dr.ae.run')} · {fmtNum(cost)}</button>
    </div>
    {f && <div className="dr-cut">{f.url ? <video src={f.url} controls playsInline /> : <div className="ph">{t('rv.expired')}</div>}
      <div className="col gap"><b>{t('dr.ae.final')}</b>
        <span className="muted small">{t('dr.ae.info', { n: f.shots, d: f.duration, t: fmtTime(f.at) })}</span>
        {f.music && <span className="muted small">{t('dr.ae.m.' + (f.music.source === 'ai' ? 'ai' : 'library'))}{f.music.bpm ? ` · ${f.music.bpm} BPM` : ''}</span>}
        {f.url ? <a className="btn sm primary" href={f.url} download>{t('dr.ae.dlVideo')}</a> : <span className="notice warn small">{t('dr.ae.finalGone')}</span>}
        {f.pack_url ? <a className="btn sm" href={f.pack_url} download>{t('dr.ae.dlPack')}</a> : f.url && <span className="faint small">{t('dr.ae.packGone')}</span>}
        {f.url && <KeepUntil at={f.at} days={p.storage?.work_days} t={t} />}
        {f.pack_url && <p className="faint small">{t('dr.ae.packHint')}{p.storage?.pack_days ? ' ' + t('dr.ae.packDays', { n: p.storage.pack_days }) : ''}</p>}</div></div>}
  </div>;
}

// ---------- step 5: production (render shots, rough cut) ----------
function RenderStep({ p, setP, ask, t, onErr }) {
  const eps = (p.episodes || []).filter((e) => e.shots?.length);
  const [no, setNo] = useState(eps[0]?.no);
  const [model, setModel] = useState(p.settings.video_model_id || p.models.video[0]?.id);
  const [cutting, setCutting] = useState(false);
  const [reso, setReso] = useState(p.resolutions.find((r) => r.id === p.settings.resolution)?.id || p.resolutions[0]?.id);
  const rm = p.resolutions.find((r) => r.id === reso)?.mult || 100;
  const vm = p.models.video.find((m) => m.id === Number(model));
  if (!eps.length) return <div className="empty"><h3>{t('dr.noBoardT')}</h3><p>{t('dr.noBoardS')}</p></div>;
  const ep = eps.find((e) => e.no === no) || eps[0];
  const cost = (shots) => shots.reduce((n, s) => n + Math.ceil(Math.ceil(s.duration) * (vm?.credits || 0) * rm / 100), 0);
  const todo = (e) => e.shots.filter((s) => !p.jobs[s.id] || (!p.jobs[s.id].pending && ['failed', 'expired'].includes(p.jobs[s.id].status)));
  const [review, setReview] = useState(null); // shot id being reviewed
  const [editing, setEditing] = useState(null);
  const allTodo = eps.flatMap(todo);
  const doneN = ep.shots.filter((s) => p.jobs[s.id]?.status === 'done').length;
  const over = ep.shots.some((s) => s.duration > (vm?.max_sec || 0));
  const assemble = async () => { setCutting(true); try { setP(await post(`/director/projects/${p.id}/episodes/${ep.no}/assemble`)); toast(t('dr.cutDone')); } catch (e) { onErr(e); } finally { setCutting(false); } };
  return <div className="col gap-lg">
    <div className="card col gap">
      <div className="card-head"><h2>{t('dr.videoModel')}</h2></div>
      <ModelPicker p={p} value={model} onChange={setModel} t={t} />
      <Field label={t('create.resolution')} hint={t('res.hint')}><div className="seg">{p.resolutions.map((r) => <button key={r.id} className={reso === r.id ? 'on' : ''} onClick={() => setReso(r.id)}>{t('res.' + r.id)} <span className="faint small">×{(r.mult / 100).toFixed(2)}</span></button>)}</div></Field>
      {over && <div className="notice warn small">{t('dr.overMax', { n: vm?.max_sec })}</div>}
      <div className="row between wrap"><span className="muted small">{t('dr.renderHint')}</span>
        {allTodo.length > 0 && <button className="btn" disabled={!vm} onClick={() => ask(t('dr.renderAll'), cost(allTodo), `/director/projects/${p.id}/render`, { episodes: 'all', model_id: model, resolution: reso }, <p>{t('dr.renderD', { n: allTodo.length, m: vm?.name })}</p>)}>{t('dr.renderAll')} ({allTodo.length}) · {fmtNum(cost(allTodo))}</button>}</div>
    </div>
    <div className="card col gap">
      <div className="card-head wrap"><div className="row"><select className="input" style={{ width: 'auto' }} value={ep.no} onChange={(e) => setNo(Number(e.target.value))}>{eps.map((e) => <option key={e.no} value={e.no}>{e.no}. {e.title}</option>)}</select>
        <span className="muted small">{t('dr.renderProg', { n: doneN, m: ep.shots.length })}{vm ? ' · ' + t('dr.optRender', { n: ep.shots.filter((x) => x.prompts?.[vm.id]).length, m: ep.shots.length, model: vm.name }) : ''}</span></div>
        <div className="row wrap" style={{ gap: 6 }}>
          {todo(ep).length > 0 && <button className="btn gold" disabled={!vm || over} onClick={() => ask(t('dr.renderEp'), cost(todo(ep)), `/director/projects/${p.id}/render`, { episodes: [ep.no], model_id: model, resolution: reso }, <p>{t('dr.renderD', { n: todo(ep).length, m: vm?.name })}</p>)}>{t('dr.renderEp')} · {fmtNum(cost(todo(ep)))}</button>}
          {p.ffmpeg && doneN > 0 && <button className="btn primary" disabled={cutting} onClick={assemble}>{cutting ? t('common.working') : t('dr.assemble')}</button>}
          {doneN > 0 && <a className="btn" href={`/api/director/projects/${p.id}/episodes/${ep.no}/package.zip`} title={t('dr.pkgHint')}>↓ {t('dr.pkg')}</a>}
        </div></div>
      {doneN > 0 && <p className="faint small" style={{ margin: 0 }}>{t('dr.pkgHint')}</p>}
      <Timeline shots={ep.shots} target={ep.target_seconds} max={vm?.max_sec || 30} jobs={p.jobs} />
      {ep.cut && <div className="dr-cut"><video src={ep.cut.url} controls playsInline /><div className="col gap"><b>{t('dr.cut')}</b><span className="muted small">{t('dr.cutInfo', { n: ep.cut.shots, t: fmtTime(ep.cut.at) })}</span><a className="btn sm" href={ep.cut.url} download>{t('create.download')}</a><KeepUntil at={ep.cut.at} days={p.storage?.cut_days} t={t} /><p className="faint small">{t('dr.cutNote')}</p></div></div>}
      {!p.ffmpeg && <p className="faint small">{t('dr.noFfmpeg')}</p>}
      {p.ffmpeg && doneN > 0 && <AutoEdit p={p} ep={ep} doneN={doneN} ask={ask} t={t} />}
      <div className="dr-render">{ep.shots.map((s, i) => { const j = p.jobs[s.id];
        return <div key={s.id} className="dr-rcard">
          <div className="media">{j?.status === 'done' ? <video src={j.url} controls playsInline preload="metadata" /> : <div className={'ph ' + (j?.status || '')}>{j ? (j.status === 'expired' ? t('rv.expired') : t('job.' + ({ queued: 'queued', running: 'running', failed: 'failed', done: 'done' }[j.status] || 'queued'))) : t('dr.notRendered')}</div>}
            {j?.takes > 1 && <span className="dr-takes">{t('rv.takes', { n: j.takes })}</span>}</div>
          {j?.pending && j.status === 'done' && <div className="small" style={{ color: 'var(--gold)' }}>{t('rv.pending')}</div>}
          <div className="small"><b>#{i + 1}</b> · {s.duration}s · {t('sz.' + s.size)}</div>
          <div className="faint small ellipsis2">{s.visual}</div>
          <div className="row wrap" style={{ gap: 4 }}>{j && <button className="btn sm primary" onClick={() => setReview(s.id)}>{t('rv.btn')}</button>}
            {j?.status === 'done' && <a className="btn sm ghost" href={j.url} download>↓</a>}
            {(!j || (!j.pending && ['done', 'failed', 'expired'].includes(j.status))) && <button className="btn sm" disabled={!vm || s.duration > (vm?.max_sec || 0)} onClick={() => ask(j ? t('dr.rerender') : t('dr.render1'), cost([s]), `/director/projects/${p.id}/render`, { shots: [s.id], model_id: model, resolution: reso }, j?.status === 'done' ? <p className="small muted">{t('rv.keepOld')}</p> : null)}>{j ? t('dr.rerender') : t('dr.render1')} · {cost([s])}</button>}</div>
          {j?.status === 'failed' && <div className="err-text small" title={j.error}>{t('dr.failedRefund')}</div>}
        </div>; })}</div>
      {review && ep.shots.some((x) => x.id === review) && !editing && <ShotReview p={p} ep={ep} shot={ep.shots.find((x) => x.id === review)} index={ep.shots.findIndex((x) => x.id === review)} vm={vm} model={model} reso={reso} cost={cost}
        ask={ask} setP={setP} t={t} onErr={onErr} onClose={() => setReview(null)} onEditShot={() => setEditing(review)} />}
      {editing && ep.shots.some((x) => x.id === editing) && <ShotEdit p={p} ep={ep} shot={ep.shots.find((x) => x.id === editing)} max={vm?.max_sec || 30} vm={vm} setP={setP} t={t} onErr={onErr}
        onClose={() => setEditing(null)} onSaved={(np) => { setP(np); setEditing(null); toast(t('common.saved')); }} />}
    </div>
  </div>;
}

// "Keep until <date>" for files the storage policy will release (nothing when the admin keeps works forever)
function KeepUntil({ at, days, t }) {
  if (!days || !at) return null;
  return <span className="faint small">{t('dr.keepUntil', { d: new Date(at + days * 86400000).toLocaleDateString() })}</span>;
}

// ---------- shot review: every take of one shot with exactly what it was made from; fix and render again ----------
function ShotReview({ p, ep, shot, index, vm, model, reso, cost, ask, setP, t, onErr, onClose, onEditShot }) {
  const [d, setD] = useState(null);
  const [sel, setSel] = useState(null);
  const own = !!(vm && shot.prompts?.[vm.id]?.text);
  const cur = own ? shot.prompts[vm.id].text : shot.prompt || '';
  const [text, setText] = useState(cur);
  const [busy, setBusy] = useState(false);
  const j = p.jobs[shot.id];
  const sig = j ? `${j.id}:${j.status}:${j.takes}:${j.pending}:${j.chosen}` : '';
  const load = () => api(`/director/projects/${p.id}/shots/${shot.id}/takes`).then((x) => { setD(x); setSel((s0) => (x.takes.some((k) => k.id === s0) ? s0 : (x.takes.find((k) => k.active) || x.takes[0])?.id)); }).catch(onErr);
  useEffect(() => { load(); }, [sig]); // eslint-disable-line
  useEffect(() => { setText(cur); }, [cur]);
  const k = d?.takes.find((x) => x.id === sel);
  const date = (ms) => (ms ? new Date(ms).toLocaleDateString() : '');
  const use = async (id) => { try { setP(await put(`/director/projects/${p.id}/episodes/${ep.no}/shots/${shot.id}/take`, { job_id: id })); toast(t('rv.chosenToast')); } catch (e) { onErr(e); } };
  const remove = async (id) => { if (!confirm(t('rv.delQ'))) return; try { setP(await del(`/director/projects/${p.id}/takes/${id}`)); } catch (e) { onErr(e); } };
  const savePrompt = async () => {
    const body = own ? { prompts: { ...shot.prompts, [vm.id]: { text } } } : { prompt: text };
    setP(await put(`/director/projects/${p.id}/episodes/${ep.no}/shots/${shot.id}`, body));
  };
  const save = async () => { setBusy(true); try { await savePrompt(); toast(t('common.saved')); } catch (e) { onErr(e); } finally { setBusy(false); } };
  const saveRender = async () => {
    setBusy(true);
    try { if (text !== cur) await savePrompt(); ask(t('dr.rerender'), cost([shot]), `/director/projects/${p.id}/render`, { shots: [shot.id], model_id: model, resolution: reso }, <p className="small muted">{t('rv.keepOld')}</p>); }
    catch (e) { onErr(e); } finally { setBusy(false); }
  };
  const canRender = vm && shot.duration <= (vm.max_sec || 0) && !j?.pending;
  return <Modal title={t('rv.title', { n: index + 1 })} wide onClose={onClose}>
    {!d ? <p className="muted">{t('common.loading')}</p> : !d.takes.length ? <p className="muted">{t('rv.none')}</p> : <>
      <div className="chips">{d.takes.map((x) => <button key={x.id} className={'chip' + (x.id === sel ? ' on' : '')} onClick={() => setSel(x.id)}>
        {t('rv.take', { n: x.no })}{x.active ? ' ✓' : ''}<span className="faint"> · {x.status === 'done' ? date(x.at) : x.status === 'expired' ? t('rv.expired') : t('job.' + x.status)}</span></button>)}</div>
      {k && <div className="rv-grid">
        <div className="col gap">
          <div className="rv-media">{k.status === 'done' ? <video key={k.url} src={k.url} controls playsInline preload="metadata" />
            : <div className={'ph ' + k.status}>{k.status === 'expired' ? t('rv.expired') : t('job.' + k.status)}</div>}</div>
          <div className="row wrap" style={{ gap: 6 }}>
            {k.active ? <span className="badge ok">{t('rv.active')}{k.chosen ? '' : ' · ' + t('rv.autoShort')}</span>
              : k.status === 'done' && <button className="btn sm primary" onClick={() => use(k.id)}>{t('rv.use')}</button>}
            {k.status === 'done' && <a className="btn sm" href={k.url} download>{t('create.download')}</a>}
            {!['queued', 'running'].includes(k.status) && <button className="btn sm ghost" style={{ color: 'var(--err)' }} onClick={() => remove(k.id)}>{t('rv.del')}</button>}
          </div>
          {k.expires_at && <span className="faint small">{k.active ? t('rv.expWork', { d: date(k.expires_at) }) : t('rv.expTake', { d: date(k.expires_at) })}</span>}
          {k.status === 'failed' && <div className="err-text small">{t('dr.failedRefund')} {k.error ? `(${k.error})` : ''}</div>}
          <div className="muted small">{[k.model_name, k.resolution && t('res.' + k.resolution), k.duration && k.duration + 's', k.aspect, k.seed != null && t('rv.seed', { n: k.seed }), fmtTime(k.at), k.cost ? fmtNum(k.cost) + ' ' + t('dr.credits') : ''].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="col gap">
          {k.prompt == null ? <div className="notice small">{t('rv.noRecord')}</div> : <>
            <div><div className="row between wrap"><b className="small">{t('rv.sent')}</b><span className={'badge ' + (k.prompt_by === 'user' ? 'warn' : '')}>{k.prompt_by === 'user' ? t('rv.byUser') : t('rv.bySystem')}</span></div>
              <pre className="rv-prompt">{k.prompt}</pre></div>
            <div><b className="small">{t('rv.refs')}</b>
              {k.refs?.length || k.pose ? <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                {(k.refs || []).map((r, i) => <figure key={i} className="rv-ref" title={r.name}>{r.gone ? <div className="ph">{t('rv.gone')}</div> : <RefMedia src={r.url} video={r.kind === 'video'} />}<figcaption>{i + 1}. {r.name}{r.locked ? ' 🔒' : ''}</figcaption></figure>)}
                {k.pose && <figure className="rv-ref">{k.pose.gone ? <div className="ph">{t('rv.gone')}</div> : <RefMedia src={k.pose.url} />}<figcaption>{t('rv.pose')}{k.pose.name ? ' · ' + k.pose.name : ''}</figcaption></figure>}
              </div> : <div className="faint small">—</div>}</div>
            {k.shot && <div className="small"><b>{t('rv.shotThen')}</b><div className="muted">{k.shot.visual}</div>
              {(k.shot.dialogue || []).filter((x) => x?.text).map((x, i) => <div key={i} className="faint">{(p.bible?.characters || []).find((c) => c.id === x.char)?.name || x.char}: {x.text}</div>)}</div>}
          </>}
        </div>
      </div>}
    </>}
    <div className="card col gap" style={{ background: 'var(--surface-2)' }}>
      <div><b>{t('rv.editT')}</b><p className="faint small" style={{ margin: '4px 0 0' }}>{t('rv.editHint')}</p></div>
      <Field label={own ? t('dr.promptModelHint', { m: vm.name }) : t('dr.sh.prompt')}>
        <textarea className="input mono" rows={5} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row wrap" style={{ gap: 6, marginTop: 6 }}><PromptButton scope="video" value={text} onChange={setText} />
          {k?.prompt_base && k.prompt_base !== text && <button className="btn sm ghost" onClick={() => setText(k.prompt_base)}>{t('rv.restore', { n: k.no })}</button>}</div>
      </Field>
      <div className="row wrap" style={{ gap: 6 }}>
        <button className="btn sm" onClick={onEditShot}>{t('rv.editShot')}</button>
        <span className="grow" />
        <button className="btn sm" disabled={busy || text === cur} onClick={save}>{t('rv.savePrompt')}</button>
        <button className="btn sm gold" disabled={busy || !canRender} onClick={saveRender}>{t('rv.saveRender')} · {fmtNum(cost([shot]))}</button>
      </div>
      {j?.pending && <span className="small" style={{ color: 'var(--gold)' }}>{t('rv.pending')}</span>}
    </div>
  </Modal>;
}
