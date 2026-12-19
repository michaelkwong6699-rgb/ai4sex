// 存储 (admin): how much disk the platform uses, what it is, and the retention policy that keeps it small.
// Files are only deleted when nothing in the database refers to them any more (server/storage.js).
import React, { useEffect, useState } from 'react';
import { api, post, put, useT, useErr, toast, Field, Switch, fmtNum } from '../lib.jsx';

const PageHead = ({ title, sub, children }) => <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="row wrap">{children}</div></div>;
export const fmtBytes = (n) => { n = Number(n) || 0; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; } return `${n.toFixed(i && n < 10 ? 1 : 0)} ${u[i]}`; };
const CATS = ['shot_active', 'shot_old', 'final', 'pack', 'cut', 'music', 'refs', 'works', 'other', 'recent', 'orphan', 'trash', 'unknown'];

export function AdminStorage() {
  const { t } = useT(); const onErr = useErr();
  const [d, setD] = useState(null);
  const [f, setF] = useState(null);
  const [scan, setScan] = useState(null);
  const [busy, setBusy] = useState('');
  const load = () => api('/admin/storage').then((x) => { setD(x); setF(x.policy); }).catch(onErr);
  useEffect(() => { load(); }, []);
  if (!d || !f) return <p className="muted">{t('common.loading')}</p>;
  const set = (k, v) => setF({ ...f, [k]: v });
  const save = async () => { setBusy('save'); try { const x = await put('/admin/storage/settings', f); setD(x); setF(x.policy); toast(t('common.saved')); } catch (e) { onErr(e); } finally { setBusy(''); } };
  const dry = async () => { setBusy('scan'); try { setScan(await post('/admin/storage/scan')); } catch (e) { onErr(e); } finally { setBusy(''); } };
  const runNow = async () => {
    if (!confirm(t('adm.st.runQ'))) return;
    setBusy('run'); try { const x = await post('/admin/storage/run'); setD(x.stats); setScan(null); toast(t('adm.st.freed', { n: x.gc.files, b: fmtBytes(x.gc.bytes) })); } catch (e) { onErr(e); } finally { setBusy(''); }
  };
  const num = (k, max = 3650) => <input className="input" type="number" min={0} max={max} value={f[k]} onChange={(e) => set(k, Number(e.target.value))} />;
  const total = d.uploads.bytes;
  return <div className="col gap-lg">
    <PageHead title={t('adm.nav.storage')} sub={t('adm.st.sub')}>
      <button className="btn" disabled={!!busy} onClick={dry}>{busy === 'scan' ? t('common.working') : t('adm.st.scan')}</button>
      <button className="btn primary" disabled={!!busy} onClick={runNow}>{busy === 'run' ? t('common.working') : t('adm.st.run')}</button>
    </PageHead>
    <div className="grid g4">
      <div className="card"><div className="muted small">{t('adm.st.uploads')}</div><h2>{fmtBytes(total)}</h2><div className="faint small">{t('adm.st.files', { n: fmtNum(d.uploads.files) })}</div></div>
      <div className="card"><div className="muted small">{t('adm.st.est')}</div><h2>${fmtNum(d.est_month_usd, 2)}</h2><div className="faint small">{t('adm.st.estHint', { p: f.price_gb })}</div></div>
      <div className="card"><div className="muted small">{t('adm.st.disk')}</div><h2>{d.disk ? fmtBytes(d.disk.free) : '—'}</h2><div className="faint small">{d.disk ? t('adm.st.diskOf', { n: fmtBytes(d.disk.total) }) : ''}</div></div>
      <div className="card"><div className="muted small">{t('adm.st.otherDirs')}</div><div className="small" style={{ marginTop: 6 }}>{Object.entries(d.others).map(([k, v]) => <div key={k} className="row between"><span>{t('adm.st.dir.' + k)}</span><b>{fmtBytes(v.bytes)}</b></div>)}</div></div>
    </div>
    <div className="card col gap">
      <div className="card-head"><h2>{t('adm.st.byCat')}</h2></div>
      <div className="table-wrap"><table className="t"><thead><tr><th>{t('adm.st.cat')}</th><th>{t('adm.st.nfiles')}</th><th>{t('adm.st.size')}</th><th style={{ width: '40%' }} /></tr></thead>
        <tbody>{CATS.filter((c) => d.by[c]).map((c) => <tr key={c}><td><b>{t('adm.st.c.' + c)}</b><div className="faint small">{t('adm.st.ch.' + c)}</div></td><td>{fmtNum(d.by[c].files)}</td><td>{fmtBytes(d.by[c].bytes)}</td>
          <td><div style={{ width: '100%', minWidth: 80, height: 8, borderRadius: 8, background: 'var(--line-2)', overflow: 'hidden' }}><div style={{ height: '100%', background: 'var(--gold)', width: Math.max(1, (100 * d.by[c].bytes) / (total || 1)) + '%' }} /></div></td></tr>)}</tbody></table></div>
    </div>
    {scan && <div className="notice gold" style={{ display: 'block' }}>
      <b>{t('adm.st.scanT')}</b>
      <div className="small" style={{ marginTop: 6 }}>{t('adm.st.scanR', { takes: scan.sweep.takes, packs: scan.sweep.packs, cuts: scan.sweep.cuts, finals: scan.sweep.finals, works: scan.sweep.works, left: scan.sweep.leftovers, b: fmtBytes(scan.sweep.bytes) })}</div>
      <div className="small">{t('adm.st.scanG', { n: scan.gc.files, b: fmtBytes(scan.gc.bytes), k: scan.gc.kept })}</div>
    </div>}
    <div className="card col gap">
      <div className="card-head"><div><h2>{t('adm.st.policy')}</h2><p className="muted small">{t('adm.st.policySub')}</p></div></div>
      <div className="grid g2">
        <Field label={t('adm.st.take')} hint={t('adm.st.takeH')}>{num('take_days')}</Field>
        <Field label={t('adm.st.pack')} hint={t('adm.st.packH')}>{num('pack_days')}</Field>
        <Field label={t('adm.st.cut')} hint={t('adm.st.cutH')}>{num('cut_days')}</Field>
        <Field label={t('adm.st.work')} hint={t('adm.st.workH')}>{num('work_days')}</Field>
        <Field label={t('adm.st.orphan')} hint={t('adm.st.orphanH')}><div className="row" style={{ gap: 10 }}><Switch on={f.orphan_auto} onChange={(v) => set('orphan_auto', v)} label={t('adm.st.orphan')} />{num('orphan_hours', 8760)}<span className="muted small" style={{ whiteSpace: "nowrap" }}>{t("adm.st.hours")}</span></div></Field>
        <Field label={t('adm.st.price')} hint={t('adm.st.priceH')}><input className="input" type="number" min={0} step={0.001} value={f.price_gb} onChange={(e) => set('price_gb', Number(e.target.value))} /></Field>
      </div>
      <div className="row end"><button className="btn primary" disabled={!!busy} onClick={save}>{t('common.save')}</button></div>
    </div>
    <div className="grid g2">
      <div className="card col gap"><div className="card-head"><h2>{t('adm.st.top')}</h2></div>
        {d.top.length ? <table className="t"><tbody>{d.top.map((u) => <tr key={u.id}><td>{u.email || '#' + u.id}</td><td style={{ textAlign: 'right' }}><b>{fmtBytes(u.bytes)}</b></td></tr>)}</tbody></table> : <p className="faint small">—</p>}</div>
      <div className="card col gap"><div className="card-head"><h2>{t('adm.st.log')}</h2></div>
        {d.log.length ? <table className="t"><tbody>{d.log.map((x) => <tr key={x.id}><td className="small">{new Date(x.at).toLocaleString()}</td><td className="small">{t('adm.st.k.' + x.kind)}</td><td className="small" style={{ textAlign: 'right' }}>{fmtNum(x.files)} · {fmtBytes(x.bytes)}</td></tr>)}</tbody></table> : <p className="faint small">{t('adm.st.noLog')}</p>}</div>
    </div>
    <div className="notice" style={{ display: 'block' }}><b>{t('adm.st.nextT')}</b><p className="small" style={{ margin: '6px 0 0' }}>{t('adm.st.next')}</p></div>
  </div>;
}
