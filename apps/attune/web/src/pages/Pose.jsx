import React, { useEffect, useState } from 'react';
import { api, del, useT, useErr, useLoad, useSession, toast, Field, Icon, fmtNum } from '../lib.jsx';

// Small original illustrations so users see at a glance what each output looks like
const FIGURE = (stroke, fill) => <>
  <ellipse cx="50" cy="20" rx="10" ry="12" fill={fill} stroke={stroke} strokeWidth="1.6" />
  {fill === 'none' && <path d="M50 8v24M40.5 21c6 3 13 3 19 0" stroke={stroke} strokeWidth=".7" fill="none" />}
  <path d="M46 31l-1 6h10l-1-6" fill={fill} stroke={stroke} strokeWidth="1.4" />
  <path d="M37 40c4-4 22-4 26 0l-3 24c-6 3-14 3-20 0z" fill={fill} stroke={stroke} strokeWidth="1.6" />
  {fill === 'none' && <path d="M50 38v27M40 52c6 2 14 2 20 0" stroke={stroke} strokeWidth=".7" fill="none" />}
  <path d="M38 42l-10 14-2 14M62 42l9 -16 3-12M43 66l-3 22-1 20M57 66l4 21 2 21" stroke={stroke} strokeWidth="5.5" strokeLinecap="round" fill="none" />
  {fill !== 'none' && <path d="M38 42l-10 14-2 14M62 42l9 -16 3-12M43 66l-3 22-1 20M57 66l4 21 2 21" stroke={fill} strokeWidth="3.6" strokeLinecap="round" fill="none" />}
  {fill === 'none' && <path d="M38 42l-10 14-2 14M62 42l9 -16 3-12M43 66l-3 22-1 20M57 66l4 21 2 21" stroke="#fff" strokeWidth="3" strokeLinecap="round" fill="none" />}
  {[[38, 42], [28, 56], [26, 70], [62, 42], [71, 26], [74, 14], [43, 66], [40, 88], [39, 108], [57, 66], [61, 87], [63, 108]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3.4" fill={fill === 'none' ? '#fff' : fill} stroke={stroke} strokeWidth="1.3" />)}
</>;
export const PoseArt = ({ kind }) => kind === 'clay'
  ? <svg viewBox="0 0 100 118" className="pose-art"><defs><linearGradient id="clayBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3a3a3e" /><stop offset="1" stopColor="#0f0f11" /></linearGradient>
    <radialGradient id="clayFill" cx=".35" cy=".3" r=".9"><stop offset="0" stopColor="#f4f4f4" /><stop offset="1" stopColor="#a9a9ad" /></radialGradient></defs>
    <rect width="100" height="118" fill="url(#clayBg)" />{FIGURE('#8d8d92', 'url(#clayFill)')}</svg>
  : <svg viewBox="0 0 100 118" className="pose-art"><rect width="100" height="118" fill="#fff" />{FIGURE('#141416', 'none')}</svg>;

const KINDS = ['lineart', 'clay'];
// Pose references: a photo is redrawn by the image model as a featureless mannequin that keeps the pose
export function PosePanel() {
  const { t } = useT(); const onErr = useErr(); const { me, refresh } = useSession();
  const [list, reload] = useLoad(() => api('/poses'), []);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [want, setWant] = useState({ lineart: true, clay: false });
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const price = { lineart: me?.prices?.pose_lineart || 0, clay: me?.prices?.pose_clay || 0 };
  const total = KINDS.reduce((n, k) => n + (want[k] ? price[k] : 0), 0);
  const running = (list || []).some((x) => x.status === 'running');
  useEffect(() => { const x = running ? setInterval(reload, 4000) : null; return () => clearInterval(x); }, [running, reload]);
  useEffect(() => { if (!running) refresh(); }, [running]); // eslint-disable-line
  const pick = (f) => { if (!f || !/^image\//.test(f.type)) return; setFile(f); setName(f.name.replace(/\.[^.]+$/, '').slice(0, 40)); setPreview(URL.createObjectURL(f)); };
  const go = async () => {
    setBusy(true);
    try {
      const fd = new FormData(); fd.append('source', file); fd.append('name', name); fd.append('kinds', KINDS.filter((k) => want[k]).join(','));
      await api('/poses', { method: 'POST', form: fd }); toast(t('pose.submitted')); setFile(null); setPreview(''); reload(); refresh();
    } catch (e) { onErr(e); } finally { setBusy(false); }
  };
  return <div className="col gap-lg">
    {!me?.caps?.image && <div className="notice warn">{t('pose.noImageUp')}</div>}
    <div className="grid g2" style={{ alignItems: 'start' }}>
      <div className="card col gap-lg">
        <div><h2>{t('pose.title')}</h2><p className="muted small">{t('pose.sub')}</p></div>
        <label className={'pose-drop' + (preview ? ' has' : '')} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
          {preview ? <img src={preview} alt="" /> : <><Icon name="plus" size={22} /><b>{t('pose.upload')}</b><span className="muted small">{t('pose.uploadHint')}</span></>}
          <input type="file" accept="image/*" hidden onChange={(e) => { pick(e.target.files[0]); e.target.value = ''; }} />
        </label>
        <Field label={t('pose.choose')}><div className="pose-kinds">{KINDS.map((k) => <button key={k} type="button" className={'pose-kind' + (want[k] ? ' on' : '')} onClick={() => setWant({ ...want, [k]: !want[k] })}>
          <PoseArt kind={k} /><div className="col" style={{ gap: 3 }}><b>{t('pose.k.' + k)}</b><span className="small muted">{t('pose.kd.' + k)}</span><span className="small" style={{ color: 'var(--gold)', fontWeight: 600 }}>{fmtNum(price[k])} {t('dr.credits')}</span></div>
          <span className="tick">{want[k] ? '✓' : ''}</span></button>)}</div></Field>
        <Field label={t('pose.name')}><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <button className="btn gold lg" disabled={!file || !KINDS.some((k) => want[k]) || busy || !me?.caps?.image} onClick={go}>{busy ? t('common.working') : t('pose.generate')} · {fmtNum(total)} {t('dr.credits')}</button>
      </div>
      <div className="card col gap"><h2>{t('pose.howT')}</h2>
        {KINDS.map((k) => <div key={k} className="small"><b>{t('pose.k.' + k)}</b> — {t('pose.how.' + k)}</div>)}
        <div className="small muted">{t('pose.howUse')}</div>
        <div className="notice small">{t('pose.tips')}</div>
      </div>
    </div>
    <div className="card"><div className="card-head"><h2>{t('pose.library')}</h2><span className="muted small">{(list || []).length}</span></div>
      {!list?.length ? <div className="empty" style={{ padding: 28 }}>{t('pose.empty')}</div> : <div className="pose-lib">{list.map((x) => <div key={x.id} className="pose-card">
        <div className="imgs">
          <a href={x.source_url} target="_blank" rel="noreferrer"><img src={x.source_url} alt="" /><span>{t('pose.k.source')}</span></a>
          {KINDS.filter((k) => x.kinds[k]).map((k) => x[k + '_url']
            ? <a key={k} href={x[k + '_url']} download target="_blank" rel="noreferrer"><img src={x[k + '_url']} alt="" /><span>{t('pose.k.' + k)} ↓</span></a>
            : <div key={k} className={'ph ' + x.kinds[k].status}>{t('pose.st.' + x.kinds[k].status)}<span>{t('pose.k.' + k)}</span></div>)}
        </div>
        <div className="row between"><span className="small ellipsis">{x.name || '#' + x.id}</span>
          {x.status !== 'running' && <button className="btn sm ghost" onClick={async () => { if (confirm(t('common.confirmDelete'))) { await del('/poses/' + x.id); reload(); } }}>✕</button>}</div>
      </div>)}</div>}
    </div>
  </div>;
}

// Choose a finished pose (mannequin sketch or clay render) to anchor a generation. value = { id, kind } | null
export function PosePicker({ poses, value, onChange }) {
  const { t } = useT();
  const [pref, setPref] = useState('lineart');
  const ready = (poses || []).filter((x) => x.lineart_url || x.clay_url);
  if (!ready.length) return <div className="muted small">{t('pose.noneYet')}</div>;
  const kind = value?.kind || pref;
  const setKind = (k) => { setPref(k); if (value) onChange({ ...value, kind: k }); };
  return <div className="col gap">
    <div className="row wrap"><div className="seg">{KINDS.map((k) => <button key={k} type="button" className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{t('pose.k.' + k)}</button>)}</div>
      {value && <button type="button" className="btn sm ghost" onClick={() => onChange(null)}>{t('pose.clear')}</button>}</div>
    <div className="row wrap" style={{ gap: 8 }}>{ready.map((x) => { const k = x[kind + '_url'] ? kind : (x.lineart_url ? 'lineart' : 'clay'); const on = value?.id === x.id;
      return <button key={x.id} type="button" title={x.name} className={'pose-pick ' + k + (on ? ' on' : '')} onClick={() => onChange(on ? null : { id: x.id, kind })}>
        <img src={x[k + '_url']} alt="" />{on && <i>✓</i>}<span>{x.name}</span></button>; })}</div>
  </div>;
}
