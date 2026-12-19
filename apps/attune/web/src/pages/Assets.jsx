// 演员助手 (actor assistant) / 片场助手 (set assistant): generate character cards and 3D cutaway set sheets,
// or use ready-made ones from the platform library (paid once, preview only, usable in the director).
import { PromptButton } from './Prompts.jsx';
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, post, put, del, useT, useSession, useLoad, useErr, toast, Field, Modal, Icon, fmtTime, fmtNum, Disclaimer, MB, fmtMB } from '../lib.jsx';
import { RefPickTile } from './RefLib.jsx';

const PageHead = ({ title, sub, children }) => <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="row wrap">{children}</div></div>;
const ATTRS = {
  person: ['name', 'gender', 'age', 'height', 'occupation'],
  pet: ['name', 'breed', 'age', 'weight'],
  set: ['name', 'area', 'dims', 'ceiling', 'style'],
};
// a sensible starting selection; every element stays optional
const PRESET = {
  person: ['views', 'expressions', 'face', 'skin', 'hands', 'hair', 'outfit', 'profile'],
  pet: ['views', 'expressions', 'face', 'fur', 'paws', 'size', 'profile'],
  set: ['cutaway', 'plan', 'section', 'angles', 'zones', 'params', 'materials'],
};
const STYLES = { actor: ['photoreal', 'cg', 'anime', 'toon3d', 'guofeng'], set: ['arch', 'photoreal', 'cg', 'anime', 'guofeng'] };
const LANGS = ['zh', 'en', 'ms', 'id', 'vi', 'th', 'ja', 'ko', 'es', 'fr', 'none'];
const noSave = { onContextMenu: (e) => e.preventDefault(), draggable: false };

export function AssetStudio({ kind }) {
  const { t } = useT();
  const [tab, setTab] = useState('make');
  const [mine, reloadMine] = useLoad(() => api('/assets/mine?kind=' + kind), [kind]);
  const running = (mine || []).some((a) => a.status === 'running');
  useEffect(() => { const x = running ? setInterval(reloadMine, 4000) : null; return () => clearInterval(x); }, [running, reloadMine]);
  useEffect(() => setTab('make'), [kind]);
  const nav = kind === 'actor' ? 'actors' : 'sets';
  return <>
    <PageHead title={t('nav.' + nav)} sub={t('as.' + kind + '.sub')} />
    <Disclaimer />
    <div className="tabs">{['make', 'library', 'mine'].map((k) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t('as.tab.' + k)}{k === 'mine' && mine?.length ? <span className="faint small"> {mine.length}</span> : null}</button>)}</div>
    {tab === 'make' && <Make kind={kind} mine={mine} reloadMine={reloadMine} t={t} openMine={() => setTab('mine')} />}
    {tab === 'library' && <LibraryTab kind={kind} t={t} reloadMine={reloadMine} />}
    {tab === 'mine' && <Mine kind={kind} mine={mine} reload={reloadMine} t={t} />}
  </>;
}

function Make({ kind, mine, reloadMine, t, openMine }) {
  const onErr = useErr(); const { me, refresh } = useSession(); const { lang } = useT();
  const [cfg] = useLoad(() => api('/assets/config'), []);
  const subs = kind === 'set' ? ['interior', 'commercial', 'outdoor'] : ['person', 'pet'];
  const [sub, setSub] = useState(subs[0]);
  const group = kind === 'set' ? 'set' : sub;
  const [attrs, setAttrs] = useState({});
  const [desc, setDesc] = useState('');
  const [els, setEls] = useState(PRESET[group]);
  const [counts, setCounts] = useState({});
  const [files, setFiles] = useState([]);
  const [style, setStyle] = useState(STYLES[kind][0]);
  const [textLang, setTextLang] = useState(LANGS.includes(lang) ? lang : 'en');
  const [orient, setOrient] = useState(kind === 'set' ? 'landscape' : 'portrait');
  const [modelId, setModelId] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setEls(PRESET[group]); setAttrs({}); }, [group]);
  useEffect(() => { setSub(subs[0]); setOrient(kind === 'set' ? 'landscape' : 'portrait'); setStyle(STYLES[kind][0]); }, [kind]); // eslint-disable-line
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);
  if (!cfg) return <p className="muted">{t('common.loading')}</p>;
  const model = cfg.models.find((m) => String(m.id) === String(modelId)) || cfg.models[0];
  const used = files.reduce((n, f) => n + f.size, 0);
  const over = files.length > cfg.max_images || used > cfg.max_mb * MB;
  const addFiles = (list) => {
    const ok = [...list].filter((f) => /^image\/(jpeg|png|webp)$/.test(f.type));
    if (ok.length < list.length) toast(t('as.onlyImages'), true);
    const next = [...files, ...ok];
    if (next.length > cfg.max_images) toast(t('err.too_many_images', { max: cfg.max_images }), true);
    setFiles(next.slice(0, cfg.max_images));
  };
  const toggle = (k) => setEls(els.includes(k) ? els.filter((x) => x !== k) : [...els, k]);
  const recent = (mine || []).filter((a) => a.scope === 'user').slice(0, 4);
  const go = async () => {
    if (over) return onErr({ code: 'upload_too_large', data: { limit_mb: cfg.max_mb } });
    const fd = new FormData();
    Object.entries({ kind, sub, title: attrs.name || '', description: desc, style, text_lang: textLang, orientation: orient, model_id: model.id }).forEach(([k, v]) => fd.append(k, v ?? ''));
    fd.append('elements', JSON.stringify(els)); fd.append('counts', JSON.stringify(counts)); fd.append('attrs', JSON.stringify(attrs));
    files.forEach((f) => fd.append('images', f));
    setBusy(true);
    try { await api('/assets/generate', { method: 'POST', form: fd, skipLimit: true }); toast(t('as.started')); setFiles([]); reloadMine(); refresh(); } catch (e) { onErr(e); } finally { setBusy(false); }
  };
  return <div className="grid g2-1 as-make" style={{ alignItems: 'start' }}>
    <div className="card col gap-lg">
      <div className="seg wrap">{subs.map((k) => <button key={k} className={sub === k ? 'on' : ''} onClick={() => setSub(k)}>{t('as.sub.' + k)}</button>)}</div>
      <div className="grid g3">{ATTRS[group].map((k) => <Field key={k} label={t('as.a.' + k)}>
        {k === 'gender' ? <select className="input" value={attrs.gender || ''} onChange={(e) => setAttrs({ ...attrs, gender: e.target.value })}><option value="">—</option>{['female', 'male', 'other'].map((g) => <option key={g} value={g}>{t('as.g.' + g)}</option>)}</select>
          : <input className="input" value={attrs[k] || ''} placeholder={t('as.ph.' + k) !== 'as.ph.' + k ? t('as.ph.' + k) : ''} onChange={(e) => setAttrs({ ...attrs, [k]: e.target.value })} />}</Field>)}</div>
      <Field label={t('as.desc')}><textarea className="input" rows={3} value={desc} placeholder={t('as.descPh.' + group)} onChange={(e) => setDesc(e.target.value)} /><div><PromptButton scope={kind === 'set' ? 'scene' : 'character'} value={desc} onChange={setDesc} /></div></Field>

      <Field label={t('as.refs')} hint={t('as.refsHint.' + (kind === 'set' ? 'set' : 'actor'))}>
        <div className="as-files">
          {files.map((f, i) => <div key={i} className="thumb"><img src={previews[i]} alt="" /><div className="acts"><button className="btn sm" aria-label={t('common.delete')} onClick={() => setFiles(files.filter((_, k) => k !== i))}>✕</button></div></div>)}
          {files.length < cfg.max_images && <label className="dropzone"><span>+<br /><span className="small">{files.length}/{cfg.max_images}</span></span><input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} /></label>}
          {files.length < cfg.max_images && <RefPickTile startKind={kind === 'set' ? 'scene' : 'portrait'} onFiles={addFiles} />}
        </div>
        <p className={'ref-quota small' + (over ? ' over' : '')}>{t('as.quota', { n: files.length, max: cfg.max_images, used: fmtMB(used), limit: cfg.max_mb })}</p>
      </Field>

      <Field label={t('as.els')} hint={t('as.elsHint')}>
        <div className="chips">{cfg.elements[group].map((k) => <button key={k} className={'chip' + (els.includes(k) ? ' on' : '')} onClick={() => toggle(k)}>{t('as.e.' + k)}</button>)}</div>
        {els.filter((k) => cfg.counted[k]).length > 0 && <div className="as-counts">{els.filter((k) => cfg.counted[k]).map((k) => { const [lo, hi, d] = cfg.counted[k];
          return <label key={k} className="row small" style={{ gap: 6 }}><span className="muted">{t('as.e.' + k)}</span>
            <select className="input sm" value={counts[k] || d} onChange={(e) => setCounts({ ...counts, [k]: Number(e.target.value) })}>{Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).filter((n) => k !== 'expressions' || n % 2 === 0).map((n) => <option key={n} value={n}>{n}</option>)}</select></label>; })}</div>}
        <div className="row" style={{ gap: 6, marginTop: 6 }}><button className="btn sm ghost" onClick={() => setEls(PRESET[group])}>{t('as.preset')}</button><button className="btn sm ghost" onClick={() => setEls(cfg.elements[group])}>{t('as.all')}</button><button className="btn sm ghost" onClick={() => setEls([])}>{t('as.none')}</button></div>
      </Field>

      <div className="grid g3">
        <Field label={t('as.style')}><select className="input" value={style} onChange={(e) => setStyle(e.target.value)}>{STYLES[kind].map((k) => <option key={k} value={k}>{t('as.st.' + k)}</option>)}</select></Field>
        <Field label={t('as.textLang')}><select className="input" value={textLang} onChange={(e) => setTextLang(e.target.value)}>{LANGS.map((k) => <option key={k} value={k}>{t('as.tl.' + k)}</option>)}</select></Field>
        <Field label={t('as.orient')}><div className="seg">{['portrait', 'landscape'].map((k) => <button key={k} className={orient === k ? 'on' : ''} onClick={() => setOrient(k)}>{t('as.o.' + k)}</button>)}</div></Field>
      </div>

      {!cfg.models.length ? <div className="notice warn small">{t('as.noModel')}</div> : <div className="row between wrap" style={{ gap: 10 }}>
        <Field label={t('as.model')}><select className="input" value={model.id} onChange={(e) => setModelId(e.target.value)}>{cfg.models.map((m) => <option key={m.id} value={m.id}>{m.name} · {t('as.price', { n: fmtNum(m.credits) })}</option>)}</select></Field>
        <button className="btn primary" disabled={busy || over || (me && me.balance < model.credits)} onClick={go}>{busy ? t('common.working') : t('as.go', { n: fmtNum(model.credits) })}</button>
      </div>}
      {me && model && me.balance < model.credits && <div className="notice warn small">{t('err.insufficient_credits')} <Link to="/app/billing">{t('nav.billing')} →</Link></div>}
    </div>

    <div className="card col gap">
      <div className="card-head"><h2>{t('as.recent')}</h2>{recent.length > 0 && <button className="btn sm ghost" onClick={openMine}>{t('as.tab.mine')} →</button>}</div>
      {!recent.length ? <p className="muted small">{t('as.recentEmpty.' + kind)}</p> : recent.map((a) => <AssetTile key={a.id} a={a} t={t} compact />)}
      <p className="faint small">{t('as.useHint.' + kind)}</p>
    </div>
  </div>;
}

function AssetTile({ a, t, compact, onOpen, children }) {
  return <div className={'as-tile' + (compact ? ' compact' : '')}>
    <div className="asset-img" onClick={() => a.status !== 'running' && a.status !== 'failed' && onOpen && onOpen(a)} style={{ cursor: onOpen ? 'zoom-in' : undefined }}>
      {a.status === 'running' ? <div className="ph running">{t('job.running')}</div> : a.status === 'failed' ? <div className="ph failed">{t('job.failed')}</div> : <img src={a.preview_url} alt="" {...noSave} />}
      {a.scope === 'library' && <span className="tag badge">{t('as.libTag')}</span>}
    </div>
    <div className="col" style={{ gap: 4, minWidth: 0 }}>
      <b className="ellipsis">{a.title}</b>
      <span className="muted small">{t('as.sub.' + a.sub)}{a.params?.model ? ' · ' + a.params.model : ''}{a.created_at ? ' · ' + fmtTime(a.created_at) : ''}</span>
      {a.status === 'failed' && <span className="err-text small" title={a.error}>{t('as.failed')}</span>}
      {children}
    </div>
  </div>;
}

function LibraryTab({ kind, t, reloadMine }) {
  const onErr = useErr(); const { me, refresh } = useSession();
  const [list, reload] = useLoad(() => api('/assets/library?kind=' + kind), [kind]);
  const [sub, setSub] = useState('');
  const [view, setView] = useState(null);
  const [buy, setBuy] = useState(null);
  if (!list) return <p className="muted">{t('common.loading')}</p>;
  const subs = [...new Set(list.map((a) => a.sub))];
  const items = list.filter((a) => !sub || a.sub === sub);
  const unlock = async () => { try { await post(`/assets/${buy.id}/unlock`); toast(t('as.unlocked')); setBuy(null); reload(); reloadMine(); refresh(); } catch (e) { onErr(e); } };
  return <div className="col gap-lg">
    <div className="row between wrap"><p className="muted small" style={{ margin: 0 }}>{t('as.libNote')}</p>
      {subs.length > 1 && <div className="seg">{['', ...subs].map((k) => <button key={k || 'all'} className={sub === k ? 'on' : ''} onClick={() => setSub(k)}>{k ? t('as.sub.' + k) : t('as.allSub')}</button>)}</div>}</div>
    {!items.length ? <div className="empty"><p>{t('as.libEmpty')}</p></div> : <div className="asset-grid">{items.map((a) => <div key={a.id} className="card asset-card">
      <div className="asset-img" onClick={() => setView(a)} style={{ cursor: 'zoom-in' }}><img src={a.preview_url} alt="" {...noSave} /></div>
      <b className="ellipsis">{a.title}</b>
      {a.description && <span className="muted small ellipsis2">{a.description}</span>}
      {a.tags.length > 0 && <div className="row wrap" style={{ gap: 4 }}>{a.tags.slice(0, 4).map((x) => <span key={x} className="badge">{x}</span>)}</div>}
      <div className="row between"><span className="small">{t('as.sub.' + a.sub)}</span>
        {a.unlocked ? <span className="badge ok">✓ {t('as.owned')}</span> : <button className="btn sm gold" onClick={() => setBuy(a)}>{t('as.use', { n: fmtNum(a.price) })}</button>}</div>
    </div>)}</div>}
    {view && <Modal title={view.title} wide onClose={() => setView(null)}><img className="as-big" src={view.preview_url} alt="" {...noSave} /><p className="faint small">{t('as.previewOnly')}</p></Modal>}
    {buy && <Modal title={t('as.useT')} onClose={() => setBuy(null)} footer={<><button className="btn ghost" onClick={() => setBuy(null)}>{t('common.cancel')}</button><button className="btn primary" disabled={me && me.balance < buy.price} onClick={unlock}>{t('as.use', { n: fmtNum(buy.price) })}</button></>}>
      <p><b>{buy.title}</b></p><p className="small">{t('as.useD.' + kind)}</p><p className="muted small">{t('as.balance', { n: fmtNum(me?.balance || 0) })}</p>
      {me && me.balance < buy.price && <div className="notice warn small">{t('err.insufficient_credits')}</div>}
    </Modal>}
  </div>;
}

function Mine({ kind, mine, reload, t }) {
  const onErr = useErr();
  const [view, setView] = useState(null);
  if (!mine) return <p className="muted">{t('common.loading')}</p>;
  if (!mine.length) return <div className="empty"><h3>{t('as.mineEmptyT')}</h3><p>{t('as.mineEmpty.' + kind)}</p></div>;
  const remove = async (a) => { if (!confirm(t('common.confirmDelete'))) return; try { await del('/assets/' + a.id); reload(); } catch (e) { onErr(e); } };
  return <div className="col gap-lg">
    <div className="notice small">{t('as.useHint.' + kind)} <Link to="/app/director">{t('nav.director')} →</Link></div>
    <div className="asset-grid">{mine.map((a) => <div key={a.scope + a.id} className="card asset-card">
      <AssetTile a={a} t={t} onOpen={setView}>
        <div className="row" style={{ gap: 6 }}>
          {a.download && a.status === 'done' && <a className="btn sm" href={a.url} download>{t('create.download')}</a>}
          {a.scope === 'user' && a.status !== 'running' && <button className="btn sm ghost" onClick={() => remove(a)}>{t('common.delete')}</button>}
          {a.scope === 'library' && <span className="faint small">{t('as.previewOnlyShort')}</span>}
        </div>
      </AssetTile>
    </div>)}</div>
    {view && <Modal title={view.title} wide onClose={() => setView(null)}><img className="as-big" src={view.preview_url} alt="" {...(view.scope === 'library' ? noSave : {})} />
      {view.scope === 'library' ? <p className="faint small">{t('as.previewOnly')}</p> : view.params?.prompt && <details className="small"><summary className="muted">{t('as.promptUsed')}</summary><pre className="code" style={{ whiteSpace: 'pre-wrap' }}>{view.params.prompt}</pre></details>}</Modal>}
  </div>;
}

// Director: pick an own sheet or an unlocked library item as a reference for a character / location
export function AssetPicker({ kind, onPick, onClose }) {
  const { t } = useT();
  const [list] = useLoad(() => api('/assets/mine?kind=' + kind), [kind]);
  const items = (list || []).filter((a) => a.scope === 'library' || a.status === 'done');
  return <Modal title={t('as.pickT.' + kind)} wide onClose={onClose}>
    {!list ? <p className="muted">{t('common.loading')}</p> : !items.length ? <div className="empty" style={{ padding: 20 }}><p>{t('as.pickEmpty.' + kind)}</p><Link className="btn" to={kind === 'actor' ? '/app/actors' : '/app/sets'}>{t('nav.' + (kind === 'actor' ? 'actors' : 'sets'))} →</Link></div>
      : <div className="asset-grid">{items.map((a) => <button key={a.scope + a.id} className="card asset-card as-pick" onClick={() => onPick(a)}>
        <div className="asset-img"><img src={a.preview_url} alt="" {...noSave} />{a.scope === 'library' && <span className="tag badge">{t('as.libTag')}</span>}</div>
        <b className="ellipsis">{a.title}</b><span className="muted small">{t('as.sub.' + a.sub)}</span></button>)}</div>}
  </Modal>;
}
