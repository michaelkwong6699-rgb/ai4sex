// 参考库 — open reference library (CC0 poses, costumes, portraits, scenes …) + links to galleries we may not bundle.
// RefPickButton / RefPickTile let any upload spot (AI studio, LoRA skills, actor / set assistant, director) take images from it.
import React, { useEffect, useState } from 'react';
import { api, post, put, del, useT, useLoad, useErr, toast, Field, Modal, Icon, Switch, fmtNum } from '../lib.jsx';

export const L = (o, lang) => (o ? o[lang] || o.en || o.zh || Object.values(o)[0] || '' : '');
const PageHead = ({ title, sub, children }) => <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="row">{children}</div></div>;
const POSE_VARIANTS = ['line', 'clay', 'depth', 'normal', 'photo'];
// first image of an item, preferring the chosen variant (poses come as line art / clay / depth / normal / photo)
const coverOf = (it, variant) => { const v = it.views[0]; if (!v) return ''; const x = v.variants[variant] || Object.values(v.variants)[0]; return x ? x.thumb : ''; };

async function toFile(url, base) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const blob = await res.blob();
  const ext = { 'image/webp': '.webp', 'image/png': '.png', 'image/jpeg': '.jpg' }[blob.type] || '.jpg';
  const type = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
  return new File([blob], base.replace(/[^\w.-]+/g, '_') + ext, { type });
}

export function RefBrowser({ pick, onPick, kinds, startKind }) {
  const { t, lang } = useT(); const onErr = useErr();
  const [meta] = useLoad(() => api('/reflib/meta'), []);
  const [kind, setKind] = useState(startKind || (kinds && kinds[0]) || 'pose');
  const [f, setF] = useState({ q: '', gender: '', series: '', variant: 'line' });
  const [data, setData] = useState(null);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);
  const qs = (p) => '/reflib/items?' + new URLSearchParams({ kind, page: p, size: 48, ...(f.q ? { q: f.q } : {}), ...(f.gender ? { gender: f.gender } : {}), ...(f.series ? { series: f.series } : {}) });
  useEffect(() => {
    if (kind === 'links') return;
    let off = false; setPage(0);
    const tm = setTimeout(() => api(qs(0)).then((d) => !off && setData(d)).catch(onErr), f.q ? 300 : 0);
    return () => { off = true; clearTimeout(tm); };
  }, [kind, f.q, f.gender, f.series]); // eslint-disable-line
  const more = async () => { try { const d = await api(qs(page + 1)); setData({ ...d, items: [...data.items, ...d.items] }); setPage(page + 1); } catch (e) { onErr(e); } };
  if (!meta) return <p className="muted">{t('common.loading')}</p>;
  const lb = meta.labels;
  const kindList = meta.kinds.filter((k) => k.count > 0 && (!kinds || kinds.includes(k.kind)));
  const series = meta.series.filter((s) => s.kind === kind && s.series);
  const genders = meta.genders.filter((g) => g.kind === kind);
  const choose = async (it, v, variant) => {
    if (!pick) return window.open(it.views.find((x) => x.view === v).variants[variant].full, '_blank', 'noopener');
    setBusy(true);
    try { const file = await toFile(it.views.find((x) => x.view === v).variants[variant].full, `${it.id}_${v}_${variant}`); onPick([file]); setOpen(null); }
    catch (e) { onErr(e); } finally { setBusy(false); }
  };
  const links = meta.links.filter((l) => !kinds || !l.kind || kinds.includes(l.kind));
  return <div className="col gap">
    <div className="chips">
      {kindList.map((k) => <button key={k.kind} className={'chip' + (kind === k.kind ? ' on' : '')} onClick={() => { setKind(k.kind); setF({ ...f, gender: '', series: '' }); setData(null); }}>{L(lb.kinds[k.kind], lang)} <span className="faint">{fmtNum(k.count)}</span></button>)}
      {links.length > 0 && <button className={'chip' + (kind === 'links' ? ' on' : '')} onClick={() => setKind('links')}><Icon name="ext" size={13} />{t('rl.links')}</button>}
    </div>
    {kind === 'links' ? <LinkList links={links} lb={lb} /> : <>
      <div className="row wrap" style={{ gap: 10 }}>
        <input className="input" style={{ maxWidth: 240 }} placeholder={t('rl.search')} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        {genders.length > 0 && <select className="input" style={{ width: 'auto' }} value={f.gender} onChange={(e) => setF({ ...f, gender: e.target.value })}><option value="">{t('rl.anyGender')}</option>{genders.map((g) => <option key={g.gender} value={g.gender}>{L(lb.genders[g.gender], lang)} ({g.n})</option>)}</select>}
        {series.length > 1 && <select className="input" style={{ width: 'auto' }} value={f.series} onChange={(e) => setF({ ...f, series: e.target.value })}><option value="">{t('rl.anySeries')}</option>{series.map((s) => <option key={s.series} value={s.series}>{L(lb.series[s.series], lang) || s.series} ({s.n})</option>)}</select>}
        {kind === 'pose' && <div className="seg">{POSE_VARIANTS.map((v) => <button key={v} className={f.variant === v ? 'on' : ''} onClick={() => setF({ ...f, variant: v })}>{L(lb.variants[v], lang)}</button>)}</div>}
        {data && <span className="faint small">{t('rl.count', { n: fmtNum(data.total) })}</span>}
      </div>
      {kind === 'pose' && <p className="faint small">{t('rl.poseNote')}</p>}
      {!data ? <p className="muted">{t('common.loading')}</p> : !data.items.length ? <div className="empty"><p>{t('rl.empty')}</p></div> :
        <div className="rl-grid">{data.items.map((it) => <button key={it.id} className="rl-card" onClick={() => setOpen(it)} title={L(it.name, lang)}>
          <span className="rl-img"><img src={coverOf(it, f.variant)} alt="" loading="lazy" /></span>
          <span className="rl-name">{L(it.name, lang)}</span><span className="rl-sub">{L(it.group, lang)}</span></button>)}</div>}
      {data && data.items.length < data.total && <div className="row center"><button className="btn" onClick={more}>{t('rl.more')}</button></div>}
    </>}
    {open && <Modal wide title={L(open.name, lang)} onClose={() => setOpen(null)}>
      <div className="row wrap" style={{ gap: 6 }}>{L(open.group, lang) && <span className="badge">{L(open.group, lang)}</span>}{open.gender && <span className="badge">{L(lb.genders[open.gender], lang)}</span>}
        {open.series && lb.series[open.series] && <span className="badge">{L(lb.series[open.series], lang)}</span>}<span className="badge gold">{(meta.sources[open.source] || {}).license || ''}</span></div>
      {open.desc && <p className="muted small">{open.desc}</p>}
      <p className="small muted">{pick ? t('rl.pickHint') : t('rl.openHint')}</p>
      <div className="col gap">{open.views.map((v) => <div key={v.view}>
        <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>{L(lb.views[v.view], lang) || v.view}</div>
        <div className="rl-grid sm">{Object.entries(v.variants).map(([k, x]) => <button key={k} className="rl-card" disabled={busy} onClick={() => choose(open, v.view, k)}>
          <span className="rl-img"><img src={x.thumb} alt="" loading="lazy" /></span><span className="rl-sub">{L(lb.variants[k], lang)}</span></button>)}</div>
      </div>)}</div>
      <p className="faint small">{t('rl.source')}: <a href={(meta.sources[open.source] || {}).url} target="_blank" rel="noopener noreferrer">{(meta.sources[open.source] || {}).name}</a>{open.extra?.source_url && <> · <a href={open.extra.source_url} target="_blank" rel="noopener noreferrer">{t('rl.original')}</a></>}</p>
    </Modal>}
  </div>;
}

function LinkList({ links, lb }) {
  const { t, lang } = useT();
  if (!links.length) return <div className="empty"><p>{t('rl.noLinks')}</p></div>;
  return <div className="col gap">
    <p className="muted small">{t('rl.linksD')}</p>
    <div className="grid g2">{links.map((l) => <div key={l.id} className="card col gap" style={{ padding: 16 }}>
      <div className="row between"><b>{L(l.name, lang) || l.url}</b><div className="row" style={{ gap: 4 }}>{l.kind && <span className="badge">{L(lb.kinds[l.kind], lang)}</span>}{l.gender && <span className="badge">{L(lb.genders[l.gender], lang)}</span>}</div></div>
      {L(l.note, lang) && <p className="small muted">{L(l.note, lang)}</p>}
      <div><a className="btn sm" href={l.url} target="_blank" rel="noopener noreferrer"><Icon name="ext" size={14} />{t('rl.openSite')}</a></div>
    </div>)}</div>
  </div>;
}

// customer page /app/refs
export function RefLibPage() {
  const { t } = useT();
  return <>
    <PageHead title={t('nav.refs')} sub={t('rl.sub')} />
    <div className="card"><RefBrowser /></div>
    <p className="faint small" style={{ marginTop: 12 }}>{t('rl.licenseNote')}</p>
  </>;
}

// "从参考库选" — opens the library as a picker and hands back File objects (like a normal file input)
function PickerModal({ onClose, onFiles, kinds, startKind }) {
  const { t } = useT();
  return <Modal wide title={t('rl.pickTitle')} onClose={onClose}><RefBrowser pick kinds={kinds} startKind={startKind} onPick={(files) => { onFiles(files); onClose(); toast(t('rl.added')); }} /></Modal>;
}
export function RefPickButton({ onFiles, kinds, startKind, disabled, className = 'btn sm' }) {
  const { t } = useT(); const [o, setO] = useState(false);
  return <><button type="button" className={className} disabled={disabled} onClick={() => setO(true)}><Icon name="grid" size={14} />{t('rl.fromLib')}</button>
    {o && <PickerModal onClose={() => setO(false)} onFiles={onFiles} kinds={kinds} startKind={startKind} />}</>;
}
// same, styled as an upload tile (actor / set assistant, director references)
export function RefPickTile({ onFiles, kinds, startKind }) {
  const { t } = useT(); const [o, setO] = useState(false);
  return <><button type="button" className="dropzone as-from" onClick={() => setO(true)}><span><Icon name="grid" size={18} /><br /><span className="small">{t('rl.fromLib')}</span></span></button>
    {o && <PickerModal onClose={() => setO(false)} onFiles={onFiles} kinds={kinds} startKind={startKind} />}</>;
}

// ---------------- admin /admin/refs ----------------
const KIND_IDS = ['pose', 'costume', 'portrait', 'scene', 'animal', 'furniture', 'prop', 'light'];
const PH_CATS = ['indoor', 'urban', 'nature', 'outdoor', 'studio', 'night'];
export function AdminRefLib() {
  const { t, lang } = useT(); const onErr = useErr();
  const [st, reload] = useLoad(() => api('/admin/reflib/status'), []);
  const [tab, setTab] = useState('overview');
  const [src, setSrc] = useState({ shisei: true, portrait: true });
  const [ph, setPh] = useState({ limit: 50, categories: ['indoor', 'urban', 'nature'] });
  useEffect(() => { if (!st?.job?.running) return; const i = setInterval(reload, 3000); return () => clearInterval(i); }, [st?.job?.running, reload]);
  if (!st) return null;
  const lb = st.labels; const job = st.job;
  const start = async (path, body) => { try { await post(path, body); toast(t('adm.rl.started')); reload(); } catch (e) { onErr(e); } };
  const bySource = Object.entries(st.counts.reduce((m, c) => { (m[c.source] ||= []).push(c); return m; }, {}));
  return <>
    <PageHead title={t('adm.nav.refs')} sub={t('adm.rl.sub')} />
    <div className="tabs">{['overview', 'items', 'upload', 'links'].map((k) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t('adm.rl.tab.' + k)}</button>)}</div>
    {tab === 'overview' && <div className="col gap-lg">
      {(job.running || job.finished_at > 0) && <div className={'notice' + (job.error ? ' err' : job.running ? ' gold' : '')} style={{ display: 'block' }}>
        <b>{job.running ? t('adm.rl.running') : job.error ? t('adm.rl.failed') : t('adm.rl.finished')}</b> · {job.task} · {job.step}
        {job.total > 0 && <><div className="track" style={{ margin: '8px 0' }}><div className="fill" style={{ width: Math.round(100 * job.done / job.total) + '%', height: '100%', background: 'var(--gold)' }} /></div>
          <div className="small">{t('adm.rl.progress', { done: job.done, total: job.total, added: job.added, errors: job.errors })}</div></>}
        {job.log.length > 0 && <pre className="small mono" style={{ whiteSpace: 'pre-wrap', maxHeight: 160, overflow: 'auto', margin: '8px 0 0' }}>{job.log.slice(-12).join('\n')}</pre>}
      </div>}
      {st.pack?.present && <div className={'notice' + (st.pack.error ? ' err' : '')} style={{ display: 'block' }}><b>{t('adm.rl.pack')}</b> · {st.pack.error ? t('adm.rl.packErr', { e: st.pack.error }) : t('adm.rl.packOk', { v: st.pack.version, n: fmtNum(st.pack.items) })}</div>}
      <div className="grid g2" style={{ alignItems: 'start' }}>
        <div className="card col gap"><h2>{t('adm.rl.import')}</h2><p className="muted small">{t('adm.rl.importD')}</p>
          <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={src.shisei} onChange={(e) => setSrc({ ...src, shisei: e.target.checked })} />{t('adm.rl.src.shisei')}</label>
          <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={src.portrait} onChange={(e) => setSrc({ ...src, portrait: e.target.checked })} />{t('adm.rl.src.portrait')}</label>
          <div><button className="btn primary" disabled={job.running || (!src.shisei && !src.portrait)} onClick={() => start('/admin/reflib/import', { sources: Object.keys(src).filter((k) => src[k]) })}>{t('adm.rl.importGo')}</button></div>
          <p className="faint small">{t('adm.rl.importNote')}</p>
        </div>
        <div className="card col gap"><h2>{t('adm.rl.ph')}</h2><p className="muted small">{t('adm.rl.phD')}</p>
          <Field label={t('adm.rl.phLimit')}><input className="input" style={{ width: 120 }} type="number" min={1} max={500} value={ph.limit} onChange={(e) => setPh({ ...ph, limit: e.target.value })} /></Field>
          <div className="chips">{PH_CATS.map((c) => <button key={c} className={'chip' + (ph.categories.includes(c) ? ' on' : '')} onClick={() => setPh({ ...ph, categories: ph.categories.includes(c) ? ph.categories.filter((x) => x !== c) : [...ph.categories, c] })}>{L(lb.scene_categories[c], lang)}</button>)}</div>
          <div><button className="btn primary" disabled={job.running || !ph.categories.length} onClick={() => start('/admin/reflib/polyhaven', { limit: Number(ph.limit) || 50, categories: ph.categories })}>{t('adm.rl.phGo')}</button></div>
          <p className="faint small">{t('adm.rl.phNote')}</p>
        </div>
      </div>
      <div className="card col gap">
        <div className="row between"><h2>{t('adm.rl.stats')}</h2><span className="faint small">{t('adm.rl.disk', { mb: fmtNum(st.disk_mb) })}</span></div>
        {!st.counts.length ? <div className="empty"><p>{t('adm.rl.emptyLib')}</p></div> :
          <div className="table-wrap"><table className="t"><thead><tr><th>{t('adm.rl.source')}</th><th>{t('adm.rl.kind')}</th><th>{t('adm.rl.total')}</th><th>{t('adm.rl.shown')}</th><th>{t('adm.rl.sug')}</th></tr></thead><tbody>
            {bySource.map(([s, rows]) => rows.map((c, i) => <tr key={s + c.kind}><td>{i === 0 ? <b>{(st.sources[s] || {}).name || s}</b> : ''}{i === 0 && (st.sources[s] || {}).license ? <div className="faint small">{st.sources[s].license}</div> : null}</td>
              <td>{L(lb.kinds[c.kind], lang)}</td><td>{fmtNum(c.n)}</td><td>{fmtNum(c.on_n)}</td><td>{c.sug ? fmtNum(c.sug) : '—'}</td></tr>))}</tbody></table></div>}
        <div className="row" style={{ gap: 10 }}><Switch on={st.show_suggestive} onChange={async (x) => { await post('/admin/reflib/settings', { show_suggestive: x }); reload(); }} label="suggestive" /><span>{t('adm.rl.showSug')}</span></div>
        <p className="faint small">{t('adm.rl.showSugD')}</p>
      </div>
    </div>}
    {tab === 'items' && <AdminItems lb={lb} sources={st.sources} />}
    {tab === 'upload' && <AdminUpload lb={lb} onDone={() => { reload(); setTab('items'); }} />}
    {tab === 'links' && <AdminLinks lb={lb} />}
  </>;
}

function AdminItems({ lb, sources }) {
  const { t, lang } = useT(); const onErr = useErr();
  const [f, setF] = useState({ source: '', kind: '', enabled: '', rating: '', q: '' });
  const [page, setPage] = useState(0);
  const qs = '/admin/reflib/items?' + new URLSearchParams({ page, size: 60, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '')) });
  const [d, reload] = useLoad(() => api(qs), [qs]);
  const setOne = async (id, body) => { try { await put('/admin/reflib/items/' + encodeURIComponent(id), body); reload(); } catch (e) { onErr(e); } };
  const bulk = async (enabled) => {
    const filter = Object.fromEntries(['source', 'kind', 'rating'].filter((k) => f[k]).map((k) => [k, f[k]]));
    if (!Object.keys(filter).length) return toast(t('adm.rl.bulkNeedFilter'), true);
    if (!window.confirm(t('adm.rl.bulkConfirm'))) return;
    try { const r = await post('/admin/reflib/items/bulk', { filter, enabled }); toast(t('adm.rl.changed', { n: r.changed })); reload(); } catch (e) { onErr(e); }
  };
  const sel = (k, opts) => <select className="input" style={{ width: 'auto' }} value={f[k]} onChange={(e) => { setF({ ...f, [k]: e.target.value }); setPage(0); }}>{opts}</select>;
  return <div className="card col gap">
    <div className="row wrap" style={{ gap: 8 }}>
      {sel('source', <><option value="">{t('adm.rl.allSources')}</option>{Object.entries(sources).map(([k, s]) => <option key={k} value={k}>{s.name}</option>)}</>)}
      {sel('kind', <><option value="">{t('adm.rl.allKinds')}</option>{KIND_IDS.map((k) => <option key={k} value={k}>{L(lb.kinds[k], lang)}</option>)}</>)}
      {sel('enabled', <><option value="">{t('adm.rl.anyState')}</option><option value="1">{t('adm.rl.shownOnly')}</option><option value="0">{t('adm.rl.hiddenOnly')}</option></>)}
      {sel('rating', <><option value="">{t('adm.rl.anyRating')}</option><option value="general">{t('adm.rl.general')}</option><option value="suggestive">{t('adm.rl.suggestive')}</option></>)}
      <input className="input" style={{ maxWidth: 200 }} placeholder={t('rl.search')} value={f.q} onChange={(e) => { setF({ ...f, q: e.target.value }); setPage(0); }} />
      <button className="btn sm" onClick={() => bulk(true)}>{t('adm.rl.showAll')}</button><button className="btn sm" onClick={() => bulk(false)}>{t('adm.rl.hideAll')}</button>
    </div>
    {!d ? <p className="muted">{t('common.loading')}</p> : <>
      <div className="faint small">{t('rl.count', { n: fmtNum(d.total) })}</div>
      <div className="table-wrap"><table className="t"><tbody>{d.items.map((it) => <tr key={it.id}>
        <td style={{ width: 64 }}><div className="mini"><img src={coverOf(it, 'line')} alt="" loading="lazy" /></div></td>
        <td><b>{L(it.name, lang)}</b><div className="faint small mono">{it.id}</div></td>
        <td className="small">{L(lb.kinds[it.kind], lang)}{it.gender ? ' · ' + L(lb.genders[it.gender], lang) : ''}<div className="faint">{(sources[it.source] || {}).name}</div></td>
        <td>{it.rating === 'suggestive' ? <span className="badge warn">{t('adm.rl.suggestive')}</span> : null}</td>
        <td><Switch on={it.enabled} onChange={(x) => setOne(it.id, { enabled: x })} label={it.id} /></td>
        <td style={{ textAlign: 'right' }}>{it.source === 'custom' && <button className="btn sm ghost danger" onClick={async () => { if (window.confirm(t('common.confirmDelete'))) { await del('/admin/reflib/items/' + encodeURIComponent(it.id)); reload(); } }}>✕</button>}</td>
      </tr>)}</tbody></table></div>
      <div className="row center" style={{ gap: 8 }}><button className="btn sm" disabled={!page} onClick={() => setPage(page - 1)}>←</button><span className="small">{page + 1} / {Math.max(1, Math.ceil(d.total / d.size))}</span><button className="btn sm" disabled={(page + 1) * d.size >= d.total} onClick={() => setPage(page + 1)}>→</button></div>
    </>}
  </div>;
}

function AdminUpload({ lb, onDone }) {
  const { t, lang } = useT(); const onErr = useErr();
  const [files, setFiles] = useState([]);
  const [f, setF] = useState({ kind: 'pose', gender: 'male', variant: 'image', view: 'main', name_zh: '', name_en: '', group_zh: '', group_en: '', tags: '', license: '', source_url: '', rating: 'general' });
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try { const fd = new FormData(); Object.entries(f).forEach(([k, v]) => fd.append(k, v)); files.forEach((x) => fd.append('files', x));
      const r = await api('/admin/reflib/upload', { method: 'POST', form: fd, skipLimit: true }); toast(t('adm.rl.uploaded', { n: r.ids.length })); setFiles([]); onDone(); }
    catch (e) { onErr(e); } finally { setBusy(false); }
  };
  const inp = (k, label, hint) => <Field label={label} hint={hint}><input className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>;
  return <div className="card col gap-lg">
    <p className="muted">{t('adm.rl.uploadD')}</p>
    <Field label={t('adm.rl.files')} hint={t('adm.rl.filesHint')}><label className="drop-sm">{files.length ? t('create.nFiles', { n: files.length }) : t('create.choose')}<input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { setFiles([...e.target.files].slice(0, 50)); e.target.value = ''; }} /></label></Field>
    <div className="grid g3">
      <Field label={t('adm.rl.kind')}><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{KIND_IDS.map((k) => <option key={k} value={k}>{L(lb.kinds[k], lang)}</option>)}</select></Field>
      <Field label={t('adm.rl.gender')}><select className="input" value={f.gender} onChange={(e) => setF({ ...f, gender: e.target.value })}><option value="">—</option>{Object.keys(lb.genders).map((g) => <option key={g} value={g}>{L(lb.genders[g], lang)}</option>)}</select></Field>
      <Field label={t('adm.rl.variant')}><select className="input" value={f.variant} onChange={(e) => setF({ ...f, variant: e.target.value })}>{Object.keys(lb.variants).map((g) => <option key={g} value={g}>{L(lb.variants[g], lang)}</option>)}</select></Field>
      <Field label={t('adm.rl.view')}><select className="input" value={f.view} onChange={(e) => setF({ ...f, view: e.target.value })}>{['main', 'front', 'diag', 'side', 'back', 'above', 'below'].map((g) => <option key={g} value={g}>{L(lb.views[g], lang)}</option>)}</select></Field>
      <Field label={t('adm.rl.rating')}><select className="input" value={f.rating} onChange={(e) => setF({ ...f, rating: e.target.value })}><option value="general">{t('adm.rl.general')}</option><option value="suggestive">{t('adm.rl.suggestive')}</option></select></Field>
    </div>
    <div className="grid g2">{inp('name_zh', t('adm.rl.nameZh'), t('adm.rl.nameHint'))}{inp('name_en', t('adm.rl.nameEn'))}{inp('group_zh', t('adm.rl.groupZh'))}{inp('group_en', t('adm.rl.groupEn'))}</div>
    <div className="grid g3">{inp('tags', t('adm.rl.tags'))}{inp('license', t('adm.rl.license'), t('adm.rl.licenseHint'))}{inp('source_url', t('adm.rl.sourceUrl'))}</div>
    <div><button className="btn primary" disabled={!files.length || busy} onClick={submit}>{busy ? t('common.uploading') : t('common.upload')}</button></div>
  </div>;
}

function AdminLinks({ lb }) {
  const { t, lang } = useT(); const onErr = useErr();
  const [list, reload] = useLoad(() => api('/admin/reflib/links'), []);
  const [ed, setEd] = useState(null);
  const save = async () => { try { const body = { ...ed, name: { ...(ed.name || {}), zh: ed.name_zh, en: ed.name_en }, note: { ...(ed.note || {}), zh: ed.note_zh, en: ed.note_en } }; if (ed.id) await put('/admin/reflib/links/' + ed.id, body); else await post('/admin/reflib/links', body); setEd(null); reload(); } catch (e) { onErr(e); } };
  const open = (l) => setEd(l ? { ...l, name_zh: l.name.zh || '', name_en: l.name.en || '', note_zh: l.note.zh || '', note_en: l.note.en || '' } : { url: '', kind: 'pose', gender: '', name_zh: '', name_en: '', note_zh: '', note_en: '', enabled: true, sort: 50 });
  return <div className="card col gap">
    <div className="row between"><p className="muted small" style={{ margin: 0 }}>{t('adm.rl.linksD')}</p><button className="btn primary sm" onClick={() => open(null)}><Icon name="plus" size={14} />{t('common.add')}</button></div>
    <div className="table-wrap"><table className="t"><tbody>{(list || []).map((l) => <tr key={l.id}>
      <td><b>{L(l.name, lang)}</b><div className="faint small mono" style={{ wordBreak: 'break-all' }}>{l.url}</div></td>
      <td className="small">{l.kind ? L(lb.kinds[l.kind], lang) : '—'}{l.gender ? ' · ' + L(lb.genders[l.gender], lang) : ''}</td>
      <td><Switch on={l.enabled} onChange={async (x) => { await put('/admin/reflib/links/' + l.id, { enabled: x }); reload(); }} label={l.id} /></td>
      <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}><button className="btn sm" onClick={() => open(l)}>{t('common.edit')}</button> {l.custom && <button className="btn sm ghost danger" onClick={async () => { if (window.confirm(t('common.confirmDelete'))) { await del('/admin/reflib/links/' + l.id); reload(); } }}>✕</button>}</td>
    </tr>)}</tbody></table></div>
    {ed && <Modal title={ed.id ? t('common.edit') : t('common.add')} onClose={() => setEd(null)} footer={<button className="btn primary" disabled={!/^https?:\/\//.test(ed.url)} onClick={save}>{t('common.save')}</button>}>
      <Field label="URL"><input className="input mono" value={ed.url} onChange={(e) => setEd({ ...ed, url: e.target.value })} /></Field>
      <div className="grid g2">
        <Field label={t('adm.rl.kind')}><select className="input" value={ed.kind} onChange={(e) => setEd({ ...ed, kind: e.target.value })}><option value="">—</option>{KIND_IDS.map((k) => <option key={k} value={k}>{L(lb.kinds[k], lang)}</option>)}</select></Field>
        <Field label={t('adm.rl.gender')}><select className="input" value={ed.gender} onChange={(e) => setEd({ ...ed, gender: e.target.value })}><option value="">—</option>{Object.keys(lb.genders).map((g) => <option key={g} value={g}>{L(lb.genders[g], lang)}</option>)}</select></Field>
        <Field label={t('adm.rl.nameZh')}><input className="input" value={ed.name_zh} onChange={(e) => setEd({ ...ed, name_zh: e.target.value })} /></Field>
        <Field label={t('adm.rl.nameEn')}><input className="input" value={ed.name_en} onChange={(e) => setEd({ ...ed, name_en: e.target.value })} /></Field>
      </div>
      <Field label={t('adm.rl.noteZh')}><textarea className="input" rows={2} value={ed.note_zh} onChange={(e) => setEd({ ...ed, note_zh: e.target.value })} /></Field>
      <Field label={t('adm.rl.noteEn')}><textarea className="input" rows={2} value={ed.note_en} onChange={(e) => setEd({ ...ed, note_en: e.target.value })} /></Field>
      <Field label={t('adm.rl.sort')}><input className="input" style={{ width: 100 }} type="number" value={ed.sort} onChange={(e) => setEd({ ...ed, sort: e.target.value })} /></Field>
    </Modal>}
  </div>;
}
