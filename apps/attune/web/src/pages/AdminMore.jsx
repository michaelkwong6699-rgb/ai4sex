import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, post, put, del, useT, useLoad, useErr, toast, Switch, Field, Modal, Icon, fmtTime, fmtNum, copy } from '../lib.jsx';

const PageHead = ({ title, sub, children }) => <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="row wrap">{children}</div></div>;
const DENOMS = [1, 5, 10, 20, 50, 100];

// ============================== Pricing & model catalogue ==============================
export function Pricing() {
  const { t } = useT(); const onErr = useErr();
  const [d, reload] = useLoad(() => api('/admin/pricing'), []);
  const [vals, setVals] = useState(null);
  const [m, setM] = useState(null);
  const [resv, setResv] = useState(null);
  if (!d) return null;
  const rs = resv || d.resolutions;
  const saveRes = async () => { try { await put('/admin/pricing', { resolutions: rs }); toast(t('common.saved')); setResv(null); reload(); } catch (e) { onErr(e); } };
  const v = vals || Object.fromEntries(d.items.map((x) => [x.key, x.value]));
  const groups = [...new Set(d.items.map((x) => x.group))];
  const save = async () => { try { await put('/admin/pricing', v); toast(t('common.saved')); setVals(null); reload(); } catch (e) { onErr(e); } };
  const saveModel = async () => { try { if (m.id) await put('/admin/models/' + m.id, m); else await post('/admin/models', m); setM(null); reload(); } catch (e) { onErr(e); } };
  const ups = (kind) => d.upstreams.filter((u) => u.capability === ({ text: 'llm', image: 'image' }[kind] || 'video'));
  const priceOf = (x) => (x.kind === 'video' ? `${x.credits} / s` : x.kind === 'image' ? t('adm.md.perImageV', { n: x.credits }) : `${x.credits}%`);
  return <>
    <PageHead title={t('adm.nav.pricing')} sub={t('adm.pr.sub')}><button className="btn primary" disabled={!vals} onClick={save}>{t('common.save')}</button></PageHead>
    <div className="grid g2" style={{ alignItems: 'start' }}>
      {groups.map((g) => <div key={g} className="card col gap"><h2>{t('adm.pr.g.' + g)}</h2><p className="muted small">{t('adm.pr.gd.' + g)}</p>
        <div className="grid g2">{d.items.filter((x) => x.group === g).map((x) => <Field key={x.key} label={t('adm.pr.' + x.key)}>
          <input className="input" type="number" min={0} step="any" value={v[x.key]} onChange={(e) => setVals({ ...v, [x.key]: e.target.value })} /></Field>)}</div>
        {g === 'live' && <Link className="small" to="/admin/gifts" style={{ color: 'var(--gold)', fontWeight: 600 }}>{t('adm.pr.giftsLink')} →</Link>}
      </div>)}
    </div>
    <div className="card" style={{ marginTop: 22 }}>
      <div className="card-head"><div><h2>{t('adm.rs.title')}</h2><div className="muted small">{t('adm.rs.sub')}</div></div><button className="btn primary" disabled={!resv} onClick={saveRes}>{t('common.save')}</button></div>
      <div className="table-wrap"><table className="t"><thead><tr><th>{t('create.resolution')}</th><th>{t('adm.rs.offer')}</th><th>{t('adm.rs.mult')}</th><th>{t('adm.rs.example')}</th></tr></thead><tbody>
        {rs.map((r) => <tr key={r.id}><td><b>{t('res.' + r.id)}</b></td>
          <td><Switch on={!!r.on} onChange={(x) => setResv(rs.map((y) => (y.id === r.id ? { ...y, on: x ? 1 : 0 } : y)))} label={r.id} /></td>
          <td><input className="input" style={{ width: 110 }} type="number" min={1} value={r.mult} onChange={(e) => setResv(rs.map((y) => (y.id === r.id ? { ...y, mult: e.target.value } : y)))} /> %</td>
          <td className="small muted">{t('adm.rs.exampleV', { n: Math.ceil(10 * 3 * r.mult / 100) })}</td></tr>)}</tbody></table></div>
      <p className="faint small" style={{ marginTop: 10 }}>{t('adm.rs.note')}</p>
    </div>
    {['video', 'image', 'text'].map((kind) => <div key={kind} className="card" style={{ marginTop: 22 }}>
      <div className="card-head"><div><h2>{t('adm.md.' + kind)}</h2><div className="muted small">{t('adm.md.' + kind + 'D')}</div></div>
        <button className="btn" onClick={() => setM({ kind, name: '', upstream_id: ups(kind)[0]?.id || '', model: '', max_sec: kind === 'video' ? 15 : 0, credits: kind === 'video' ? 3 : kind === 'image' ? 8 : 100, enabled: true, sort: 0, note: '', prompt_style: 'generic', prompt_guide: '' })}><Icon name="plus" size={15} />{t('common.add')}</button></div>
      <div className="table-wrap"><table className="t"><thead><tr><th>{t('adm.md.name')}</th><th>{t('adm.md.upstream')}</th>{kind === 'video' && <th>{t('adm.md.maxSec')}</th>}{kind === 'video' && <th>{t('adm.md.pstyle')}</th>}<th>{t(kind === 'video' ? 'adm.md.perSec' : kind === 'image' ? 'adm.md.perImage' : 'adm.md.mult')}</th><th>{t('common.status')}</th><th></th></tr></thead><tbody>
        {d.models.filter((x) => x.kind === kind).map((x) => <tr key={x.id}><td><b>{x.name}</b>{x.model && <div className="faint small mono">{x.model}</div>}</td>
          <td className="small">{x.upstream_name || <span className="badge warn">{t('adm.md.unbound')}</span>}</td>
          {kind === 'video' && <td>{x.max_sec}s</td>}{kind === 'video' && <td className="small">{t('adm.md.ps.' + (x.prompt_style || 'generic'))}{x.prompt_guide ? ' *' : ''}</td>}<td>{priceOf(x)}</td>
          <td>{x.enabled ? <span className="badge ok">{t('adm.md.on')}</span> : <span className="badge">{t('adm.md.off')}</span>}</td>
          <td><div className="row"><button className="btn sm" onClick={() => setM({ ...x, enabled: !!x.enabled })}>{t('common.edit')}</button><button className="btn sm ghost" onClick={async () => { if (confirm(t('common.confirmDelete'))) { await del('/admin/models/' + x.id); reload(); } }}>✕</button></div></td></tr>)}
      </tbody></table></div>
      {kind === 'text' && !d.models.some((x) => x.kind === 'text') && <p className="muted small" style={{ marginTop: 10 }}>{t('adm.md.noText')}</p>}
    </div>)}
    {m && <Modal title={t('adm.md.' + m.kind)} onClose={() => setM(null)} footer={<><button className="btn ghost" onClick={() => setM(null)}>{t('common.cancel')}</button><button className="btn primary" disabled={!m.name} onClick={saveModel}>{t('common.save')}</button></>}>
      <div className="grid g2"><Field label={t('adm.md.name')} hint={t('adm.md.nameHint')}><input className="input" value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} /></Field>
        <Field label={t('adm.md.upstream')}><select className="input" value={m.upstream_id || ''} onChange={(e) => setM({ ...m, upstream_id: e.target.value })}><option value="">—</option>{ups(m.kind).map((u) => <option key={u.id} value={u.id}>{u.name} · {u.model}</option>)}</select></Field></div>
      <Field label={t('adm.md.model')} hint={t('adm.md.modelHint')}><input className="input mono" value={m.model || ''} onChange={(e) => setM({ ...m, model: e.target.value })} /></Field>
      <div className="grid g3">
        {m.kind === 'video' && <Field label={t('adm.md.maxSec')} hint={t('adm.md.maxSecHint')}><input className="input" type="number" min={1} value={m.max_sec} onChange={(e) => setM({ ...m, max_sec: e.target.value })} /></Field>}
        <Field label={t(m.kind === 'video' ? 'adm.md.perSec' : m.kind === 'image' ? 'adm.md.perImage' : 'adm.md.mult')} hint={t(m.kind === 'video' ? 'adm.md.perSecHint' : m.kind === 'image' ? 'adm.md.perImageHint' : 'adm.md.multHint')}><input className="input" type="number" min={0} step="any" value={m.credits} onChange={(e) => setM({ ...m, credits: e.target.value })} /></Field>
        <Field label={t('adm.md.sort')}><input className="input" type="number" value={m.sort} onChange={(e) => setM({ ...m, sort: e.target.value })} /></Field></div>
      <Field label={t('adm.md.note')}><input className="input" value={m.note || ''} onChange={(e) => setM({ ...m, note: e.target.value })} /></Field>
      {m.kind === 'video' && <PromptStyle m={m} setM={setM} t={t} />}
      <div className="row"><Switch on={m.enabled} onChange={(x) => setM({ ...m, enabled: x })} label="enabled" /><span>{t('adm.md.enabled')}</span></div>
      {m.enabled && !m.upstream_id && <div className="notice warn small">{t('adm.md.needUp')}</div>}
    </Modal>}
  </>;
}

// how the director rewrites shot prompts for this video model (built-in guide per family, or the admin's own text)
function PromptStyle({ m, setM, t }) {
  const [g] = useLoad(() => api('/admin/prompt-guides'), []);
  const [open, setOpen] = useState(!!m.prompt_guide);
  return <div className="col" style={{ gap: 8 }}>
    <Field label={t('adm.md.pstyle')} hint={t('adm.md.pstyleHint')}><select className="input" value={m.prompt_style || 'generic'} onChange={(e) => setM({ ...m, prompt_style: e.target.value })}>
      {['seedance', 'minimax', 'wan', 'generic'].map((k) => <option key={k} value={k}>{t('adm.md.ps.' + k)}</option>)}</select></Field>
    {!open ? <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(true)}>{t('adm.md.guideEdit')}</button>
      : <Field label={t('adm.md.guide')} hint={t('adm.md.guideHint')}><textarea className="input mono" rows={7} value={m.prompt_guide || ''} placeholder={g?.[m.prompt_style || 'generic']?.guide || ''} onChange={(e) => setM({ ...m, prompt_guide: e.target.value })} /></Field>}
  </div>;
}

// ============================== Platform library (actor / set assistant) ==============================
export function Library() {
  const { t } = useT(); const onErr = useErr();
  const [list, reload] = useLoad(() => api('/admin/assets'), []);
  const [edit, setEdit] = useState(null);
  const [kind, setKind] = useState('actor');
  const SUBS = { actor: ['person', 'pet'], set: ['interior', 'commercial', 'outdoor'] };
  if (!list) return null;
  const save = async () => {
    try {
      if (edit.id) await put('/admin/assets/' + edit.id, edit);
      else { if (!edit.file) return; const fd = new FormData(); for (const k of ['kind', 'sub', 'title', 'description', 'tags', 'price', 'sort']) fd.append(k, edit[k] ?? ''); fd.append('enabled', edit.enabled ? '1' : '0'); fd.append('file', edit.file); await api('/admin/assets', { method: 'POST', form: fd }); }
      setEdit(null); reload(); toast(t('common.saved'));
    } catch (e) { onErr(e); }
  };
  const items = list.filter((x) => x.kind === kind);
  return <>
    <PageHead title={t('adm.nav.library')} sub={t('adm.lib.sub')}><button className="btn primary" onClick={() => setEdit({ kind, sub: SUBS[kind][0], title: '', description: '', tags: '', price: 20, sort: 0, enabled: true, file: null })}><Icon name="plus" size={15} />{t('adm.lib.add')}</button></PageHead>
    <div className="seg" style={{ marginBottom: 16 }}>{['actor', 'set'].map((k) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{t('nav.' + (k === 'actor' ? 'actors' : 'sets'))} <span className="faint small">{list.filter((x) => x.kind === k).length}</span></button>)}</div>
    {!items.length ? <div className="empty"><p>{t('adm.lib.empty')}</p></div> : <div className="asset-grid">{items.map((a) => <div key={a.id} className="card asset-card">
      <div className="asset-img"><img src={a.preview_url} alt="" draggable={false} /></div>
      <div className="row between"><b className="ellipsis">{a.title}</b>{a.enabled ? <span className="badge ok">{t('adm.md.on')}</span> : <span className="badge">{t('adm.md.off')}</span>}</div>
      <div className="muted small">{t('as.sub.' + a.sub)} · {t('as.price', { n: fmtNum(a.price) })} · {t('adm.lib.sold', { n: a.unlocks?.n || 0, c: fmtNum(a.unlocks?.s || 0) })}</div>
      <div className="row"><button className="btn sm" onClick={() => setEdit({ ...a, tags: a.tags.join(', ') })}>{t('common.edit')}</button>
        <button className="btn sm ghost" onClick={async () => { if (!confirm(t('adm.lib.delQ'))) return; const r = await del('/admin/assets/' + a.id); toast(r.hidden ? t('adm.lib.hidden') : t('common.deleted')); reload(); }}>✕</button></div>
    </div>)}</div>}
    <p className="faint small" style={{ marginTop: 14 }}>{t('adm.lib.note')}</p>
    {edit && <Modal title={edit.id ? t('common.edit') : t('adm.lib.add')} onClose={() => setEdit(null)} footer={<><button className="btn ghost" onClick={() => setEdit(null)}>{t('common.cancel')}</button><button className="btn primary" disabled={!edit.id && !edit.file} onClick={save}>{t('common.save')}</button></>}>
      {!edit.id && <Field label={t('adm.lib.file')} hint={t('adm.lib.fileHint')}><input className="input" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setEdit({ ...edit, file: e.target.files[0] || null })} /></Field>}
      <div className="grid g2"><Field label={t('adm.lib.kind')}><select className="input" value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value, sub: SUBS[e.target.value][0] })}>{['actor', 'set'].map((k) => <option key={k} value={k}>{t('nav.' + (k === 'actor' ? 'actors' : 'sets'))}</option>)}</select></Field>
        <Field label={t('adm.lib.subL')}><select className="input" value={edit.sub} onChange={(e) => setEdit({ ...edit, sub: e.target.value })}>{SUBS[edit.kind].map((k) => <option key={k} value={k}>{t('as.sub.' + k)}</option>)}</select></Field></div>
      <Field label={t('adm.lib.title')}><input className="input" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
      <Field label={t('adm.lib.desc')}><textarea className="input" rows={2} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
      <div className="grid g3"><Field label={t('adm.lib.tags')}><input className="input" value={edit.tags} onChange={(e) => setEdit({ ...edit, tags: e.target.value })} /></Field>
        <Field label={t('adm.lib.price')}><input className="input" type="number" min={0} value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value })} /></Field>
        <Field label={t('adm.md.sort')}><input className="input" type="number" value={edit.sort} onChange={(e) => setEdit({ ...edit, sort: e.target.value })} /></Field></div>
      <div className="row"><Switch on={!!edit.enabled} onChange={(x) => setEdit({ ...edit, enabled: x })} label="enabled" /><span>{t('adm.lib.onSale')}</span></div>
    </Modal>}
  </>;
}

// ============================== Recharge cards ==============================
export function Cards() {
  const { t } = useT(); const onErr = useErr();
  const [stats, reloadStats] = useLoad(() => api('/admin/cards/stats'), []);
  const [batches, reloadBatches] = useLoad(() => api('/admin/cards/batches'), []);
  const [f, setF] = useState({ status: '', denom: '', q: '' });
  const [cards, reloadCards] = useLoad(() => api('/admin/cards?' + new URLSearchParams(f)), [f.status, f.denom, f.q]);
  const [tab, setTab] = useState('cards');
  const [attempts] = useLoad(() => (tab === 'attempts' ? api('/admin/cards/attempts') : Promise.resolve(null)), [tab]);
  const [gen, setGen] = useState(null);
  const [made, setMade] = useState(null);
  const reloadAll = () => { reloadStats(); reloadBatches(); reloadCards(); };
  if (!stats) return null;
  const create = async () => { try { setMade(await post('/admin/cards/batches', gen)); setGen(null); reloadAll(); } catch (e) { onErr(e); } };
  const csv = (rows) => { const blob = new Blob(['﻿serial,code,denom_usd,credits\r\n' + rows.map((c) => [c.serial, c.code, c.denom, c.credits].join(',')).join('\r\n')], { type: 'text/csv' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `cards-batch-${made.batch_id}.csv`; a.click(); };
  const T = stats.totals || {};
  const badge = (s) => <span className={'badge ' + ({ active: 'ok', redeemed: 'gold', void: 'err' }[s] || '')}>{t('adm.cd.st.' + s)}</span>;
  return <>
    <PageHead title={t('adm.nav.cards')} sub={t('adm.cd.sub')}>
      <a className="btn" href="/api/admin/cards/export.csv">{t('adm.cd.exportStatus')}</a>
      <button className="btn primary" onClick={() => setGen({ denom: 10, qty: 10, credits: '', expires_days: 0, note: '' })}><Icon name="plus" size={16} />{t('adm.cd.generate')}</button></PageHead>
    <div className="grid g4" style={{ marginBottom: 22 }}>
      <div className="card kpi"><div className="label">{t('adm.cd.issued')}</div><div className="value">${fmtNum(T.issued_usd)}</div><div className="muted small">{t('adm.cd.cardsN', { n: fmtNum(T.issued) })}</div></div>
      <div className="card kpi"><div className="label">{t('adm.cd.redeemed')}</div><div className="value">${fmtNum(T.redeemed_usd)}</div><div className="muted small">{T.issued ? Math.round((100 * (T.redeemed || 0)) / T.issued) : 0}% · {t('adm.cd.today', { n: stats.today.n, usd: stats.today.usd })}</div></div>
      <div className="card kpi"><div className="label">{t('adm.cd.outstanding')}</div><div className="value">${fmtNum(T.active_usd)}</div><div className="muted small">{t('adm.cd.outstandingD')}</div></div>
      <div className="card kpi"><div className="label">{t('adm.cd.fails')}</div><div className="value" style={{ color: stats.fails24h > 20 ? 'var(--err)' : undefined }}>{stats.fails24h}</div><div className="muted small">{t('adm.cd.failsD')}</div></div>
    </div>
    {!stats.support_contact && <div className="notice warn small" style={{ marginBottom: 16 }}>{t('adm.cd.noContact')} <Link to="/admin/settings" style={{ fontWeight: 600 }}>{t('adm.nav.settings')} →</Link></div>}
    {stats.suspicious.length > 0 && <div className="notice err" style={{ marginBottom: 16 }}><div><b>{t('adm.cd.suspicious')}</b>{stats.suspicious.map((x) => <div key={x.user_id} className="small">{x.email} · {t('adm.cd.failsN', { n: x.fails })} · IP {x.ips} · {fmtTime(x.last)}</div>)}</div></div>}
    <div className="card" style={{ marginBottom: 22 }}><div className="card-head"><h2>{t('adm.cd.byDenom')}</h2></div>
      <div className="table-wrap"><table className="t"><thead><tr><th>{t('adm.cd.denom')}</th><th>{t('adm.cd.creditsEach')}</th><th>{t('adm.cd.issuedN')}</th><th>{t('adm.cd.st.redeemed')}</th><th>{t('adm.cd.st.active')}</th><th>{t('adm.cd.st.void')}</th></tr></thead><tbody>
        {stats.denoms.map((x) => <tr key={x.denom}><td><b>${x.denom}</b></td><td>{fmtNum(x.credits)}</td><td>{x.issued || 0}</td><td>{x.redeemed || 0}</td><td>{x.active || 0}</td><td>{x.void || 0}</td></tr>)}</tbody></table></div></div>
    <div className="tabs">{['cards', 'batches', 'attempts'].map((k) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t('adm.cd.tab.' + k)}</button>)}</div>
    {tab === 'cards' && <div className="card">
      <div className="row wrap" style={{ marginBottom: 14 }}>
        <select className="input" style={{ width: 'auto' }} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">{t('adm.cd.allStatus')}</option>{['active', 'redeemed', 'void'].map((s) => <option key={s} value={s}>{t('adm.cd.st.' + s)}</option>)}</select>
        <select className="input" style={{ width: 'auto' }} value={f.denom} onChange={(e) => setF({ ...f, denom: e.target.value })}><option value="">{t('adm.cd.allDenoms')}</option>{DENOMS.map((d) => <option key={d} value={d}>${d}</option>)}</select>
        <input className="input" style={{ width: 280 }} placeholder={t('adm.cd.search')} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
      <div className="table-wrap"><table className="t"><thead><tr><th>{t('adm.cd.serial')}</th><th>{t('adm.cd.hint')}</th><th>{t('adm.cd.denom')}</th><th>{t('common.status')}</th><th>{t('adm.cd.redeemedBy')}</th><th>{t('adm.cd.redeemedAt')}</th><th></th></tr></thead><tbody>
        {(cards || []).map((c) => <tr key={c.id}><td className="mono small">{c.serial}</td><td className="mono small">····{c.hint}</td><td>${c.denom} <span className="faint small">→ {fmtNum(c.credits)}</span></td><td>{badge(c.status)}{c.expires_at && c.status === 'active' && c.expires_at < Date.now() ? <span className="badge warn">{t('adm.cd.expired')}</span> : null}</td>
          <td className="small">{c.redeemed_email || '—'}{c.redeem_ip && <div className="faint">{c.redeem_ip}</div>}</td><td className="small muted">{c.redeemed_at ? fmtTime(c.redeemed_at) : '—'}</td>
          <td>{c.status === 'active' && <button className="btn sm ghost" onClick={async () => { if (confirm(t('adm.cd.voidConfirm'))) { await post(`/admin/cards/${c.id}/void`); reloadAll(); } }}>{t('adm.cd.void')}</button>}</td></tr>)}</tbody></table></div></div>}
    {tab === 'batches' && <div className="card"><div className="table-wrap"><table className="t"><thead><tr><th>#</th><th>{t('adm.cd.denom')}</th><th>{t('adm.cd.qty')}</th><th>{t('adm.cd.st.redeemed')}</th><th>{t('adm.cd.st.active')}</th><th>{t('adm.cd.note')}</th><th>{t('adm.cd.expires')}</th><th>{t('adm.cd.creator')}</th><th></th></tr></thead><tbody>
      {(batches || []).map((b) => <tr key={b.id}><td>{b.id}</td><td>${b.denom} <span className="faint small">→ {fmtNum(b.credits)}</span></td><td>{b.qty}</td><td>{b.redeemed}</td><td>{b.active}</td><td className="small">{b.note}</td><td className="small muted">{b.expires_at ? fmtTime(b.expires_at) : t('adm.cd.never')}</td><td className="small">{b.creator}<div className="faint">{fmtTime(b.created_at)}</div></td>
        <td>{b.active > 0 && <button className="btn sm ghost" onClick={async () => { if (confirm(t('adm.cd.voidBatchConfirm', { n: b.active }))) { await post(`/admin/cards/batches/${b.id}/void`); reloadAll(); } }}>{t('adm.cd.voidBatch')}</button>}</td></tr>)}</tbody></table></div></div>}
    {tab === 'attempts' && <div className="card"><div className="table-wrap"><table className="t"><thead><tr><th>{t('common.time')}</th><th>{t('adm.users.user')}</th><th>IP</th><th>{t('adm.cd.hint')}</th><th>{t('common.status')}</th></tr></thead><tbody>
      {(attempts || []).map((a) => <tr key={a.id}><td className="small muted">{fmtTime(a.created_at)}</td><td className="small">{a.email}</td><td className="small mono">{a.ip}</td><td className="mono small">{a.hint ? '····' + a.hint : '—'}</td><td>{a.ok ? <span className="badge ok">{t('adm.cd.okRedeem')}</span> : <span className="badge err">{t('adm.cd.why.' + a.reason)}</span>}</td></tr>)}</tbody></table></div></div>}
    {gen && <Modal title={t('adm.cd.generate')} onClose={() => setGen(null)} footer={<><button className="btn ghost" onClick={() => setGen(null)}>{t('common.cancel')}</button><button className="btn primary" disabled={!(gen.qty >= 1 && gen.qty <= 1000)} onClick={create}>{t('adm.cd.generateN', { n: gen.qty })}</button></>}>
      <Field label={t('adm.cd.denom')}><div className="seg">{DENOMS.map((d) => <button key={d} className={gen.denom === d ? 'on' : ''} onClick={() => setGen({ ...gen, denom: d, credits: '' })}>${d}</button>)}</div></Field>
      <div className="grid g3">
        <Field label={t('adm.cd.qty')} hint="1–1000"><input className="input" type="number" min={1} max={1000} value={gen.qty} onChange={(e) => setGen({ ...gen, qty: Number(e.target.value) })} /></Field>
        <Field label={t('adm.cd.creditsEach')} hint={t('adm.cd.creditsHint', { n: fmtNum(stats.denoms.find((x) => x.denom === gen.denom)?.credits) })}><input className="input" type="number" min={1} placeholder={String(stats.denoms.find((x) => x.denom === gen.denom)?.credits || '')} value={gen.credits} onChange={(e) => setGen({ ...gen, credits: e.target.value })} /></Field>
        <Field label={t('adm.cd.validDays')} hint={t('adm.cd.validHint')}><input className="input" type="number" min={0} value={gen.expires_days} onChange={(e) => setGen({ ...gen, expires_days: Number(e.target.value) })} /></Field></div>
      <Field label={t('adm.cd.note')} hint={t('adm.cd.noteHint')}><input className="input" value={gen.note} onChange={(e) => setGen({ ...gen, note: e.target.value })} /></Field>
      <div className="notice small">{t('adm.cd.secNote')}</div>
    </Modal>}
    {made && <Modal title={t('adm.cd.madeT', { n: made.cards.length })} wide onClose={() => { if (confirm(t('adm.cd.closeWarn'))) setMade(null); }} footer={<><button className="btn" onClick={() => copy(made.cards.map((c) => `${c.serial}\t${c.code}`).join('\n'), t)}>{t('adm.cd.copyAll')}</button><button className="btn primary" onClick={() => csv(made.cards)}>{t('adm.cd.downloadCsv')}</button></>}>
      <div className="notice err small"><b>{t('adm.cd.onceOnly')}</b></div>
      <div className="table-wrap" style={{ maxHeight: 360, overflow: 'auto' }}><table className="t"><thead><tr><th>{t('adm.cd.serial')}</th><th>{t('adm.cd.code')}</th><th>{t('adm.cd.denom')}</th></tr></thead><tbody>
        {made.cards.map((c) => <tr key={c.serial}><td className="mono small">{c.serial}</td><td className="mono"><b>{c.code}</b></td><td>${c.denom} → {fmtNum(c.credits)}</td></tr>)}</tbody></table></div>
    </Modal>}
  </>;
}
