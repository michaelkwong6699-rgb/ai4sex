import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, post, put, del, useT, useLoad, useErr, toast, Switch, Field, Modal, Drawer, Icon, fmtTime, fmtNum } from '../lib.jsx';
import { LANGS } from '../i18n/langs.js';
import { PRESETS } from '../presets.js';

const PageHead = ({ title, sub, children }) => <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="row">{children}</div></div>;
const Bars = ({ rows, fmt = (n) => fmtNum(n), gold }) => {
  const max = Math.max(1, ...rows.map((r) => r.n ?? r.v ?? 0));
  return <div className="bars">{rows.map((r) => <div className="bar" key={r.k}><span title={r.k} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label || r.k}</span>
    <div className="track"><div className={'fill' + (gold ? ' gold' : '')} style={{ width: `${((r.n ?? r.v ?? 0) / max) * 100}%` }} /></div><span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmt(r.n ?? r.v)}</span></div>)}</div>;
};
const usd = (n) => '$' + fmtNum(n, 2);
const langLabel = (c) => LANGS.find((l) => l.code === c)?.label || c;

// ============================== Overview ==============================
export function AdminHome() {
  const { t } = useT();
  const [s] = useLoad(() => api('/admin/stats'), []);
  if (!s) return <p className="muted">{t('common.loading')}</p>;
  const maxDay = Math.max(1, ...s.days.map((d) => d.v));
  return <>
    <PageHead title={t('adm.nav.overview')} sub={t('adm.home.sub')} />
    <div className="grid g4" style={{ marginBottom: 18 }}>
      <div className="card kpi"><div className="label">{t('adm.k.users')}</div><div className="value">{fmtNum(s.users)}</div><div className="muted small">+{s.new_users_7d} · 7d</div></div>
      <div className="card kpi"><div className="label">{t('adm.k.active')}</div><div className="value">{fmtNum(s.active_7d)}</div></div>
      <div className="card kpi"><div className="label">{t('adm.k.live')}</div><div className="value">{s.live_rooms}<span className="muted" style={{ fontSize: 15 }}> / {s.rooms}</span></div></div>
      <div className="card kpi"><div className="label">{t('adm.k.pending')}</div><div className="value" style={{ color: s.pending_orders ? 'var(--warn)' : undefined }}>{s.pending_orders}</div></div>
    </div>
    <div className="grid g3" style={{ marginBottom: 18 }}>
      <div className="card kpi"><div className="label">{t('adm.k.revenue')}</div><div className="value">{usd(s.revenue_30d)}</div></div>
      <div className="card kpi"><div className="label">{t('adm.k.cost')}</div><div className="value">{usd(s.upstream_cost_30d)}</div></div>
      <div className="card kpi"><div className="label">{t('adm.k.margin')}</div><div className="value" style={{ color: s.margin_30d >= 0 ? 'var(--ok)' : 'var(--err)' }}>{usd(s.margin_30d)}</div></div>
    </div>
    <div className="card" style={{ marginBottom: 18 }}><div className="card-head"><h2>{t('adm.home.revenueDays')}</h2></div>
      {s.days.length ? <><div className="spark">{s.days.map((d) => <div key={d.d} title={`${d.d}: ${usd(d.v)}`} style={{ height: `${(d.v / maxDay) * 100}%` }} />)}</div><div className="row between faint small" style={{ marginTop: 6 }}><span>{s.days[0].d}</span><span>{s.days.at(-1).d}</span></div></> : <p className="muted">{t('common.noData')}</p>}</div>
    <div className="grid g3">
      <div className="card"><div className="card-head"><h2>{t('adm.home.byLang')}</h2></div><Bars rows={s.by_lang.map((r) => ({ ...r, label: langLabel(r.k) }))} /></div>
      <div className="card"><div className="card-head"><h2>{t('adm.home.byRegion')}</h2></div><Bars rows={s.by_region} /></div>
      <div className="card"><div className="card-head"><h2>{t('adm.home.spend')}</h2></div><Bars gold rows={s.spend_by_reason.map((r) => ({ ...r, label: t('reason.' + r.k) }))} /></div>
    </div>
  </>;
}

// ============================== Upstreams ==============================
const CAP_DEFAULTS = {
  image: { adapter: 'template_async', base_url: '', model: '', unit: 'call', extra: { submit_path: '/images/generations', body_template: '{"model":"{{model}}","prompt":"{{prompt}}","image":"{{image_url}}","size":"{{size}}","response_format":"url","watermark":false}', image_url_path: 'data.0.url', b64_path: 'data.0.b64_json', task_id_path: 'id', poll_path: '/images/{{id}}', status_path: 'status' } },
  llm: { adapter: 'openai_compat', base_url: 'https://api.openai.com/v1', model: '', unit: 'k_chars', extra: {} },
  music: { adapter: 'openai_compat', base_url: '', model: '', unit: 'call', extra: { path: '/music', body_template: '{"prompt":"{{prompt}}","music_length_ms":{{length_ms}},"model_id":"{{model}}","force_instrumental":true}' } },
  tts: { adapter: 'openai_compat', base_url: 'https://api.openai.com/v1', model: '', unit: 'k_chars', extra: { voice: 'alloy' } },
  talking: { adapter: 'template_async', base_url: '', model: '', unit: 'call', extra: { submit_path: '/talking', body_template: '{"model":"{{model}}","image_url":"{{image_url}}","audio_url":"{{audio_url}}"}', task_id_path: 'id', poll_path: '/talking/{{id}}', status_path: 'status', video_url_path: 'video_url' } },
  lora: { adapter: 'fal_queue', base_url: 'https://queue.fal.run', model: '', unit: 'call', extra: { auth_scheme: 'Key' } },
  video: { adapter: 'template_async', base_url: '', model: '', unit: 'call', extra: { submit_path: '/videos', body_template: '{"model":"{{model}}","prompt":"{{prompt}}","image_url":"{{image_url}}","last_frame_url":"{{last_frame_url}}","reference_images":{{image_urls}},"aspect_ratio":"{{aspect_ratio}}","resolution":"{{resolution}}","seed":{{seed}},"duration":{{duration}}}', task_id_path: 'id', poll_path: '/videos/{{id}}', status_path: 'status', video_url_path: 'video_url' } },
};
export function Upstreams() {
  const { t, lang } = useT();
  const onErr = useErr();
  const [list, reload] = useLoad(() => api('/admin/upstreams'), []);
  const [f, setF] = useState(null);
  const [testing, setTesting] = useState({});
  const save = async () => {
    try {
      const body = { ...f, extra: typeof f.extraText === 'string' ? JSON.parse(f.extraText || '{}') : f.extra };
      delete body.extraText; delete body.stats;
      if (f.id) await put('/admin/upstreams/' + f.id, body); else await post('/admin/upstreams', body);
      setF(null); reload(); toast(t('common.saved'));
    } catch (e) { e instanceof SyntaxError ? toast(t('adm.up.badJson'), true) : onErr(e); }
  };
  const test = async (u) => { setTesting({ ...testing, [u.id]: '…' }); const r = await post(`/admin/upstreams/${u.id}/test`); setTesting((x) => ({ ...x, [u.id]: r })); reload(); };
  const open = (u) => setF(u ? { ...u, api_key: '', extraText: JSON.stringify(u.extra, null, 2) } : { capability: 'llm', name: '', priority: 10, enabled: true, unit_cost: 0, api_key: '', ...CAP_DEFAULTS.llm, extraText: '{}' });
  const caps = ['llm', 'tts', 'video', 'talking', 'image', 'music', 'lora'];
  return <>
    <PageHead title={t('adm.nav.upstreams')} sub={t('adm.up.sub')}><button className="btn primary" onClick={() => open(null)}><Icon name="plus" size={16} />{t('adm.up.add')}</button></PageHead>
    {list && caps.map((cap) => { const rows = list.filter((u) => u.capability === cap); return <div className="card" key={cap} style={{ marginBottom: 18 }}>
      <div className="card-head"><div><h2>{t('cap.' + cap)}</h2><p className="muted small" style={{ marginTop: 4 }}>{t('cap.' + cap + '.d')}</p></div>{!rows.length && <span className="badge warn">{t('adm.up.none')}</span>}</div>
      {rows.length > 0 && <div className="table-wrap"><table className="t"><thead><tr><th>{t('adm.up.name')}</th><th>{t('adm.up.route')}</th><th>{t('adm.up.model')}</th><th>{t('adm.up.key')}</th><th>{t('adm.up.cost')}</th><th>{t('adm.up.week')}</th><th>{t('adm.up.health')}</th><th></th></tr></thead><tbody>
        {rows.map((u, i) => <tr key={u.id}>
          <td><b>{u.name}</b><div className="faint small mono">{u.base_url}</div></td>
          <td>{u.enabled ? <span className={'badge ' + (i === 0 ? 'gold' : '')}>{i === 0 ? t('adm.up.primary') : t('adm.up.fallback')} · P{u.priority}</span> : <span className="badge">{t('common.disabled')}</span>}</td>
          <td className="small">{u.model || '—'}</td><td className="mono">{u.has_key ? '••••' + u.last4 : '—'}</td>
          <td className="small">${u.unit_cost} / {t('unit.' + u.unit)}</td>
          <td className="small">{fmtNum(u.stats.calls)} · ${fmtNum(u.stats.cost, 2)}{u.stats.latency ? ` · ${Math.round(u.stats.latency)}ms` : ''}</td>
          <td>{testing[u.id] && typeof testing[u.id] === 'object' ? <span className={'badge ' + (testing[u.id].ok ? 'ok' : 'err')} title={testing[u.id].error || testing[u.id].sample}>{testing[u.id].ok ? `OK ${testing[u.id].ms}ms` : t('common.error')}</span>
            : <span className="row gap-sm small"><span className={'dot ' + (u.health === 'ok' ? 'ok' : u.health === 'error' ? 'err' : '')} />{t('health.' + u.health)}</span>}</td>
          <td style={{ whiteSpace: 'nowrap' }}><button className="btn sm" onClick={() => test(u)}>{testing[u.id] === '…' ? '…' : t('adm.up.test')}</button> <button className="btn sm ghost" onClick={() => open(u)}>{t('common.edit')}</button></td>
        </tr>)}</tbody></table></div>}
      {Object.values(testing).some((x) => x && x.error) && rows.some((u) => testing[u.id]?.error) && <div className="notice err small" style={{ marginTop: 10 }}>{rows.map((u) => testing[u.id]?.error && <div key={u.id}><b>{u.name}:</b> {testing[u.id].error}</div>)}</div>}
    </div>; })}
    <div className="notice small">{t('adm.up.note')}</div>
    {f && <Modal wide title={f.id ? t('common.edit') + ' · ' + f.name : t('adm.up.add')} onClose={() => setF(null)} footer={<>{f.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={async () => { if (confirm(t('common.confirmDelete'))) { await del('/admin/upstreams/' + f.id); setF(null); reload(); } }}>{t('common.delete')}</button>}
      <button className="btn" onClick={() => setF(null)}>{t('common.cancel')}</button><button className="btn primary" onClick={save}>{t('common.save')}</button></>}>
      {!f.id && <Field label={t('adm.up.cap')}><div className="seg">{caps.map((c) => <button key={c} className={f.capability === c ? 'on' : ''} onClick={() => setF({ ...f, capability: c, ...CAP_DEFAULTS[c], extraText: JSON.stringify(CAP_DEFAULTS[c].extra, null, 2) })}>{t('cap.' + c)}</button>)}</div></Field>}
      {!f.id && (PRESETS[f.capability] || []).length > 0 && <Field label={t('adm.up.preset')} hint={t('adm.up.presetHint')}>
        <div className="row wrap" style={{ gap: 8 }}>{PRESETS[f.capability].map((p) => <button key={p.id} type="button" className={'btn sm' + (f.preset === p.id ? ' primary' : '')}
          onClick={() => setF({ ...f, preset: p.id, name: p.name, base_url: p.base_url, model: p.model, unit: p.unit, unit_cost: p.unit_cost, adapter: CAP_DEFAULTS[f.capability].adapter, extraText: JSON.stringify(p.extra, null, 2) })}>{p.label}</button>)}</div>
        {f.preset && <div className="notice gold small" style={{ marginTop: 8 }}>{(PRESETS[f.capability].find((p) => p.id === f.preset)?.note || {})[lang === 'zh' ? 'zh' : 'en']}</div>}
      </Field>}
      <div className="grid g2">
        <Field label={t('adm.up.name')}><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. DeepSeek / MiniMax / Qwen" /></Field>
        <Field label={t('adm.up.model')}><input className="input" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} /></Field>
      </div>
      <Field label={t('adm.up.baseUrl')} hint={f.capability === 'video' ? t('adm.up.baseHintVideo') : t('adm.up.baseHint')}><input className="input mono" value={f.base_url} onChange={(e) => setF({ ...f, base_url: e.target.value })} /></Field>
      <Field label={t('adm.up.key')} hint={f.id ? t('adm.up.keyKeep') : t('adm.up.keyHint')}><input className="input mono" type="password" autoComplete="off" value={f.api_key} onChange={(e) => setF({ ...f, api_key: e.target.value })} placeholder={f.has_key ? '••••' + f.last4 : ''} /></Field>
      <div className="grid g3">
        <Field label={t('adm.up.priority')} hint={t('adm.up.priorityHint')}><input className="input" type="number" value={f.priority} onChange={(e) => setF({ ...f, priority: Number(e.target.value) })} /></Field>
        <Field label={t('adm.up.unitCost', { u: t('unit.' + f.unit) })}><input className="input" type="number" step="0.0001" value={f.unit_cost} onChange={(e) => setF({ ...f, unit_cost: e.target.value })} /></Field>
        <Field label={t('common.enabled')}><Switch on={!!f.enabled} onChange={(v) => setF({ ...f, enabled: v })} /></Field>
      </div>
      <Field label={t('adm.up.extra')} hint={t('adm.up.extraHint.' + f.capability)}><textarea className="input mono" rows={f.capability === 'video' ? 9 : 4} value={f.extraText} onChange={(e) => setF({ ...f, extraText: e.target.value })} /></Field>
    </Modal>}
  </>;
}

// ============================== Users / CRM ==============================
export function Users() {
  const { t } = useT();
  const onErr = useErr();
  const [q, setQ] = useState('');
  const [seg, setSeg] = useState('');
  const [list, reload] = useLoad(() => api('/admin/users?q=' + encodeURIComponent(q)), [q]);
  const [open, setOpen] = useState(null);
  const rows = (list || []).filter((u) => !seg || u.segment === seg || (seg === 'admin' && u.role === 'admin'));
  const segs = ['new', 'active', 'vip', 'at_risk', 'dormant'];
  const count = (s) => (list || []).filter((u) => u.segment === s).length;
  return <>
    <PageHead title={t('adm.nav.users')} sub={t('adm.users.sub')}><input className="input" style={{ width: 260 }} placeholder={t('adm.users.search')} value={q} onChange={(e) => setQ(e.target.value)} /></PageHead>
    <div className="seg" style={{ marginBottom: 16 }}><button className={!seg ? 'on' : ''} onClick={() => setSeg('')}>{t('common.all')} · {list?.length || 0}</button>
      {segs.map((s) => <button key={s} className={seg === s ? 'on' : ''} onClick={() => setSeg(s)}>{t('seg.' + s)} · {count(s)}</button>)}</div>
    <div className="card" style={{ padding: 0 }}><div className="table-wrap"><table className="t"><thead><tr><th>{t('adm.users.user')}</th><th>{t('adm.users.segment')}</th><th>{t('auth.lang')}</th><th>{t('adm.users.region')}</th><th>{t('adm.users.plan')}</th><th style={{ textAlign: 'right' }}>{t('home.balance')}</th><th style={{ textAlign: 'right' }}>{t('adm.users.paid')}</th><th>{t('adm.users.lastSeen')}</th><th>{t('common.status')}</th></tr></thead><tbody>
      {rows.map((u) => <tr key={u.id} className="click" onClick={() => setOpen(u.id)}>
        <td><b>{u.name}</b>{u.role === 'admin' && <span className="badge gold" style={{ marginLeft: 6 }}>admin</span>}<div className="faint small">{u.email}</div></td>
        <td><span className={'badge ' + ({ vip: 'gold', at_risk: 'warn', dormant: '', new: 'ok' }[u.segment] || '')}>{t('seg.' + u.segment)}</span></td>
        <td className="small">{langLabel(u.lang)}</td><td className="small">{u.region || '—'}</td><td className="small">{u.plan}</td>
        <td style={{ textAlign: 'right' }}>{fmtNum(u.balance)}</td><td style={{ textAlign: 'right' }}>{usd(u.paid)}</td>
        <td className="small muted">{fmtTime(u.last_seen)}</td><td><span className={'badge ' + (u.status === 'active' ? 'ok' : 'err')}>{t('ustatus.' + u.status)}</span></td></tr>)}
    </tbody></table></div></div>
    {open && <UserDrawer id={open} onClose={() => { setOpen(null); reload(); }} onErr={onErr} />}
  </>;
}
function UserDrawer({ id, onClose, onErr }) {
  const { t } = useT();
  const [u, reload, setU] = useLoad(() => api('/admin/users/' + id), [id]);
  const [adj, setAdj] = useState({ delta: '', reason: '' });
  const [note, setNote] = useState('');
  const [tag, setTag] = useState('');
  if (!u) return null;
  const save = async (patch) => { try { await put('/admin/users/' + id, patch); toast(t('common.saved')); reload(); } catch (e) { onErr(e); } };
  return <Drawer title={u.name} onClose={onClose}>
    <div className="col gap-lg">
      <div className="muted small">{u.email} · {t('adm.users.joined')} {fmtTime(u.created_at)} · {t('adm.users.source')}: {u.source || '—'}</div>
      <div className="grid g3"><div className="card flat kpi"><div className="label">{t('home.balance')}</div><div className="value" style={{ fontSize: 20 }}>{fmtNum(u.balance)}</div></div>
        <div className="card flat kpi"><div className="label">{t('nav.rooms')}</div><div className="value" style={{ fontSize: 20 }}>{u.rooms.length}</div></div>
        <div className="card flat kpi"><div className="label">{t('nav.characters')}</div><div className="value" style={{ fontSize: 20 }}>{u.characters}</div></div></div>
      <div className="grid g3">
        <Field label={t('common.status')}><select className="input" value={u.status} onChange={(e) => { if (e.target.value === 'active' || confirm(t('adm.users.banConfirm'))) save({ status: e.target.value }); }}>{['active', 'frozen', 'banned'].map((s) => <option key={s} value={s}>{t('ustatus.' + s)}</option>)}</select></Field>
        <Field label={t('adm.users.role')}><select className="input" value={u.role} onChange={(e) => save({ role: e.target.value })}><option value="customer">customer</option><option value="admin">admin</option></select></Field>
        <Field label={t('adm.users.plan')}><input className="input" defaultValue={u.plan} onBlur={(e) => e.target.value !== u.plan && save({ plan: e.target.value })} /></Field>
      </div>
      <Field label={t('adm.users.region')}><input className="input" defaultValue={u.region} onBlur={(e) => e.target.value !== u.region && save({ region: e.target.value })} /></Field>
      <Field label={t('adm.users.tags')}><div className="chips">{u.tags.map((x) => <span key={x} className="chip">{x}<button onClick={() => save({ tags: u.tags.filter((y) => y !== x) })}>✕</button></span>)}
        <input className="input" style={{ width: 140, height: 30 }} value={tag} placeholder="+ tag" onChange={(e) => setTag(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && tag) { save({ tags: [...u.tags, tag] }); setTag(''); } }} /></div></Field>
      <hr className="sep" />
      <h3>{t('adm.users.adjust')}</h3>
      <div className="row"><input className="input" style={{ width: 120 }} type="number" placeholder="+100 / -50" value={adj.delta} onChange={(e) => setAdj({ ...adj, delta: e.target.value })} />
        <input className="input grow" placeholder={t('adm.users.reasonReq')} value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} />
        <button className="btn primary" disabled={!adj.delta || !adj.reason} onClick={async () => { try { await post(`/admin/users/${id}/credits`, adj); setAdj({ delta: '', reason: '' }); reload(); toast(t('common.saved')); } catch (e) { onErr(e); } }}>{t('common.apply')}</button></div>
      <hr className="sep" />
      <h3>{t('adm.users.notes')}</h3>
      <div className="row"><input className="input grow" value={note} placeholder={t('adm.users.notePh')} onChange={(e) => setNote(e.target.value)} />
        <button className="btn" disabled={!note} onClick={async () => { await post(`/admin/users/${id}/notes`, { content: note }); setNote(''); reload(); }}>{t('common.add')}</button></div>
      {u.notes.map((n) => <div key={n.id} className="card flat" style={{ padding: 12 }}><div className="small">{n.content}</div><div className="faint small" style={{ marginTop: 4 }}>{n.author} · {fmtTime(n.created_at)}</div></div>)}
      <hr className="sep" />
      <h3>{t('billing.orders')}</h3>
      {u.orders.length ? <table className="t"><tbody>{u.orders.map((o) => <tr key={o.id}><td>#{o.id}</td><td>{usd(o.amount)}</td><td>{o.chain}</td><td><span className="badge">{t('order.' + o.status)}</span></td><td className="faint small">{fmtTime(o.created_at)}</td></tr>)}</tbody></table> : <p className="muted small">{t('billing.noOrders')}</p>}
      <h3>{t('billing.ledger')}</h3>
      <table className="t"><tbody>{u.ledger.slice(0, 20).map((l) => <tr key={l.id}><td className="small">{t('reason.' + l.reason)}</td><td className="faint small">{l.ref}</td><td style={{ textAlign: 'right' }}>{l.delta > 0 ? '+' : ''}{l.delta}</td><td className="faint small">{fmtTime(l.created_at)}</td></tr>)}</tbody></table>
      <hr className="sep" />
      <Field label={t('adm.users.resetPw')}><div className="row"><input className="input grow" type="password" id="npw" autoComplete="new-password" /><button className="btn" onClick={() => { const v = document.getElementById('npw').value; if (v.length >= 8) save({ password: v }); else toast(t('auth.pwHint'), true); }}>{t('common.apply')}</button></div></Field>
    </div>
  </Drawer>;
}

// ============================== Finance ==============================
export function Finance() {
  const { t } = useT();
  const onErr = useErr();
  const [tab, setTab] = useState('queue');
  const [orders, reload] = useLoad(() => api('/admin/orders'), []);
  const [rep] = useLoad(() => api('/admin/finance/report'), []);
  const [ledger] = useLoad(() => (tab === 'ledger' ? api('/admin/ledger') : Promise.resolve(null)), [tab]);
  const [conf, setConf] = useState(null);
  const queue = (orders || []).filter((o) => ['pending', 'submitted'].includes(o.status));
  const OrderTable = ({ rows, actions }) => <div className="table-wrap"><table className="t"><thead><tr><th>#</th><th>{t('adm.users.user')}</th><th>{t('billing.amount')}</th><th>{t('billing.chain')}</th><th>{t('billing.txHash')}</th><th>{t('common.status')}</th><th>{t('common.time')}</th>{actions && <th></th>}</tr></thead><tbody>
    {rows.map((o) => <tr key={o.id}><td>{o.id}</td><td><b>{o.name}</b><div className="faint small">{o.email}</div></td><td>{usd(o.amount)}<div className="faint small">{fmtNum(o.credits)} cr</div></td><td>{o.chain}</td>
      <td className="mono" style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis' }} title={o.tx_hash}>{o.tx_hash || '—'}</td>
      <td><span className={'badge ' + ({ confirmed: 'ok', rejected: 'err', submitted: 'warn' }[o.status] || '')}>{t('order.' + o.status)}</span></td><td className="faint small">{fmtTime(o.created_at)}</td>
      {actions && <td style={{ whiteSpace: 'nowrap' }}><button className="btn sm primary" onClick={() => setConf({ ...o, received: o.amount, note: '' })}>{t('adm.fin.confirm')}</button> <button className="btn sm ghost danger" onClick={async () => { const note = prompt(t('adm.fin.rejectReason')); if (note !== null) { await post(`/admin/orders/${o.id}/reject`, { note }); reload(); } }}>{t('adm.fin.reject')}</button></td>}</tr>)}
  </tbody></table></div>;
  return <>
    <PageHead title={t('adm.nav.finance')} sub={t('adm.fin.sub')}><a className="btn" href="/api/admin/finance/export.csv">{t('adm.fin.export')}</a></PageHead>
    {rep && <div className="grid g4" style={{ marginBottom: 18 }}>
      <div className="card kpi"><div className="label">{t('adm.k.revenue')}</div><div className="value">{usd(rep.revenue.v)}</div><div className="muted small">{rep.revenue.n} {t('adm.fin.orders')}</div></div>
      <div className="card kpi"><div className="label">{t('adm.k.cost')}</div><div className="value">{usd(rep.cost_by_upstream.reduce((a, r) => a + (r.v || 0), 0))}</div></div>
      <div className="card kpi"><div className="label">{t('adm.fin.sold')}</div><div className="value">{fmtNum(rep.credits_sold)}</div></div>
      <div className="card kpi"><div className="label">{t('adm.fin.used')}</div><div className="value">{fmtNum(rep.credits_used)}</div></div>
    </div>}
    <div className="tabs">{['queue', 'orders', 'ledger', 'report'].map((k) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t('adm.fin.tab.' + k)}{k === 'queue' && queue.length ? ` · ${queue.length}` : ''}</button>)}</div>
    {tab === 'queue' && <div className="card" style={{ padding: 0 }}>{queue.length ? <OrderTable rows={queue} actions /> : <div className="empty" style={{ margin: 16 }}>{t('adm.fin.noQueue')}</div>}</div>}
    {tab === 'orders' && <div className="card" style={{ padding: 0 }}><OrderTable rows={orders || []} /></div>}
    {tab === 'ledger' && <div className="card" style={{ padding: 0 }}><div className="table-wrap"><table className="t"><thead><tr><th>{t('common.time')}</th><th>{t('adm.users.user')}</th><th>{t('billing.reasonT')}</th><th>Ref</th><th style={{ textAlign: 'right' }}>{t('billing.change')}</th></tr></thead><tbody>
      {(ledger || []).map((l) => <tr key={l.id}><td className="faint small">{fmtTime(l.created_at)}</td><td className="small">{l.email}</td><td className="small">{t('reason.' + l.reason)}</td><td className="faint small">{l.ref}</td><td style={{ textAlign: 'right' }}>{l.delta > 0 ? '+' : ''}{fmtNum(l.delta)}</td></tr>)}</tbody></table></div></div>}
    {tab === 'report' && rep && <div className="grid g3">
      <div className="card"><div className="card-head"><h2>{t('adm.fin.byChain')}</h2></div><Bars rows={rep.by_chain} fmt={usd} gold /></div>
      <div className="card"><div className="card-head"><h2>{t('adm.fin.costByUp')}</h2></div><Bars rows={rep.cost_by_upstream.map((r) => ({ ...r, label: `${r.k} (${r.cap})` }))} fmt={usd} /></div>
      <div className="card"><div className="card-head"><h2>{t('adm.fin.top')}</h2></div><Bars rows={rep.top_customers} fmt={usd} gold /></div>
    </div>}
    {conf && <Modal title={t('adm.fin.confirmT', { id: conf.id })} onClose={() => setConf(null)} footer={<button className="btn primary" onClick={async () => { try { await post(`/admin/orders/${conf.id}/confirm`, { received: Number(conf.received), note: conf.note }); setConf(null); reload(); toast(t('common.saved')); } catch (e) { onErr(e); } }}>{t('adm.fin.confirmCredit')}</button>}>
      <div className="notice gold small">{t('adm.fin.verify', { chain: conf.chain })}</div>
      <div className="code">{conf.tx_hash || t('adm.fin.noTx')}</div>
      <Field label={t('adm.fin.received')} hint={t('adm.fin.receivedHint', { a: conf.amount })}><input className="input" type="number" step="0.01" value={conf.received} onChange={(e) => setConf({ ...conf, received: e.target.value })} /></Field>
      <Field label={t('adm.fin.note')}><input className="input" value={conf.note} onChange={(e) => setConf({ ...conf, note: e.target.value })} /></Field>
    </Modal>}
  </>;
}

// ============================== Announcements ==============================
export function Announcements() {
  const { t } = useT();
  const onErr = useErr();
  const [list, reload] = useLoad(() => api('/admin/announcements'), []);
  const [f, setF] = useState(null);
  const [l, setL] = useState('zh');
  const types = ['notice', 'maintenance', 'feature', 'pricing', 'policy'];
  const toInput = (ts) => (ts ? new Date(ts - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
  const fromInput = (s) => (s ? new Date(s).getTime() : null);
  const save = async () => { try { if (f.id) await put('/admin/announcements/' + f.id, f); else await post('/admin/announcements', f); setF(null); reload(); toast(t('common.saved')); } catch (e) { onErr(e); } };
  const title = (a) => { const i = a.i18n; return (i.zh || i.en || Object.values(i)[0] || {}).title || '—'; };
  return <>
    <PageHead title={t('adm.nav.announcements')} sub={t('adm.ann.sub')}><button className="btn primary" onClick={() => setF({ type: 'notice', i18n: {}, target: {}, pinned: false, publish_at: Date.now(), expire_at: null })}><Icon name="plus" size={16} />{t('adm.ann.new')}</button></PageHead>
    <div className="card" style={{ padding: 0 }}>{list && list.length ? <table className="t"><thead><tr><th>{t('adm.ann.title')}</th><th>{t('adm.ann.type')}</th><th>{t('adm.ann.langs')}</th><th>{t('adm.ann.target')}</th><th>{t('adm.ann.window')}</th><th>{t('adm.ann.reads')}</th></tr></thead><tbody>
      {list.map((a) => <tr key={a.id} className="click" onClick={() => setF(a)}><td><b>{title(a)}</b>{a.pinned ? <span className="badge gold" style={{ marginLeft: 6 }}>{t('adm.ann.pinned')}</span> : null}</td><td><span className="badge">{t('ann.' + a.type)}</span></td>
        <td className="small">{Object.keys(a.i18n).filter((k) => a.i18n[k]?.title).join(' · ')}</td><td className="small">{a.target.lang ? langLabel(a.target.lang) : t('common.all')}{a.target.plan ? ' · ' + a.target.plan : ''}</td>
        <td className="faint small">{fmtTime(a.publish_at)}{a.expire_at ? ' → ' + fmtTime(a.expire_at) : ''}</td><td>{a.reads}</td></tr>)}</tbody></table> : <div className="empty" style={{ margin: 16 }}>{t('adm.ann.empty')}</div>}</div>
    {f && <Modal wide title={f.id ? t('common.edit') : t('adm.ann.new')} onClose={() => setF(null)} footer={<>{f.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={async () => { await del('/admin/announcements/' + f.id); setF(null); reload(); }}>{t('common.delete')}</button>}<button className="btn" onClick={() => setF(null)}>{t('common.cancel')}</button><button className="btn primary" onClick={save}>{t('adm.ann.publish')}</button></>}>
      <div className="grid g3">
        <Field label={t('adm.ann.type')}><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{types.map((x) => <option key={x} value={x}>{t('ann.' + x)}</option>)}</select></Field>
        <Field label={t('adm.ann.targetLang')}><select className="input" value={f.target.lang || ''} onChange={(e) => setF({ ...f, target: { ...f.target, lang: e.target.value || undefined } })}><option value="">{t('common.all')}</option>{LANGS.map((x) => <option key={x.code} value={x.code}>{x.label}</option>)}</select></Field>
        <Field label={t('adm.ann.targetPlan')}><input className="input" value={f.target.plan || ''} placeholder={t('common.all')} onChange={(e) => setF({ ...f, target: { ...f.target, plan: e.target.value || undefined } })} /></Field>
      </div>
      <div className="grid g3">
        <Field label={t('adm.ann.publishAt')}><input className="input" type="datetime-local" value={toInput(f.publish_at)} onChange={(e) => setF({ ...f, publish_at: fromInput(e.target.value) })} /></Field>
        <Field label={t('adm.ann.expireAt')}><input className="input" type="datetime-local" value={toInput(f.expire_at)} onChange={(e) => setF({ ...f, expire_at: fromInput(e.target.value) })} /></Field>
        <Field label={t('adm.ann.pin')}><Switch on={!!f.pinned} onChange={(v) => setF({ ...f, pinned: v })} /></Field>
      </div>
      <div className="seg">{LANGS.map((x) => <button key={x.code} className={l === x.code ? 'on' : ''} onClick={() => setL(x.code)}>{x.label}{f.i18n[x.code]?.title ? ' ✓' : ''}</button>)}</div>
      <Field label={t('adm.ann.title')}><input className="input" value={f.i18n[l]?.title || ''} onChange={(e) => setF({ ...f, i18n: { ...f.i18n, [l]: { ...f.i18n[l], title: e.target.value } } })} /></Field>
      <Field label={t('adm.ann.body')} hint={t('adm.ann.fallback')}><textarea className="input" rows={5} value={f.i18n[l]?.body || ''} onChange={(e) => setF({ ...f, i18n: { ...f.i18n, [l]: { ...f.i18n[l], body: e.target.value } } })} /></Field>
    </Modal>}
  </>;
}

// ============================== Gifts ==============================
export function Gifts() {
  const { t } = useT();
  const [list, reload] = useLoad(() => api('/admin/gifts'), []);
  const [f, setF] = useState(null);
  return <>
    <PageHead title={t('adm.nav.gifts')} sub={t('adm.gifts.sub')}><button className="btn primary" onClick={() => setF({ name: '', emoji: '🎁', credits: 10, sort: 0 })}><Icon name="plus" size={16} />{t('common.add')}</button></PageHead>
    <div className="grid g4">{(list || []).map((g) => <button key={g.id} className="card" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => setF(g)}>
      <div style={{ fontSize: 34 }}>{g.emoji}</div><b>{g.name}</b><div className="muted small">{g.credits} {t('common.credits')}</div></button>)}</div>
    {f && <Modal title={f.id ? t('common.edit') : t('common.add')} onClose={() => setF(null)} footer={<>{f.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={async () => { await del('/admin/gifts/' + f.id); setF(null); reload(); }}>{t('common.delete')}</button>}
      <button className="btn primary" onClick={async () => { f.id ? await put('/admin/gifts/' + f.id, f) : await post('/admin/gifts', f); setF(null); reload(); }}>{t('common.save')}</button></>}>
      <div className="grid g2"><Field label={t('adm.gifts.name')}><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={t('adm.gifts.icon')}><input className="input" value={f.emoji} onChange={(e) => setF({ ...f, emoji: e.target.value })} /></Field></div>
      <div className="grid g2"><Field label={t('common.credits')}><input className="input" type="number" min={1} value={f.credits} onChange={(e) => setF({ ...f, credits: e.target.value })} /></Field>
        <Field label={t('adm.gifts.sort')}><input className="input" type="number" value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value })} /></Field></div>
    </Modal>}
  </>;
}

// ============================== Settings ==============================
export function SiteSettings() {
  const { t } = useT();
  const [s, , setS] = useLoad(() => api('/admin/settings'), []);
  if (!s) return null;
  const wallets = JSON.parse(s.wallets || '{}');
  const save = async () => { await put('/admin/settings', s); toast(t('common.saved')); };
  return <>
    <PageHead title={t('adm.nav.settings')} sub={t('adm.set.sub')}><button className="btn primary" onClick={save}>{t('common.save')}</button></PageHead>
    <div className="grid g2" style={{ alignItems: 'start' }}>
      <div className="card col gap-lg"><h2>{t('adm.set.general')}</h2>
        <Field label={t('adm.set.siteName')} hint={t('adm.set.siteNameHint')}><input className="input" value={s.site_name} placeholder={t('brand.full')} onChange={(e) => setS({ ...s, site_name: e.target.value })} /></Field>
        <Field label={t('adm.set.publicUrl')} hint={t('adm.set.publicUrlHint')}><input className="input mono" value={s.public_url} placeholder="https://live.example.com" onChange={(e) => setS({ ...s, public_url: e.target.value })} /></Field>
        <Field label={t('adm.set.banned')} hint={t('adm.set.bannedHint')}><textarea className="input" rows={5} value={s.banned_words} onChange={(e) => setS({ ...s, banned_words: e.target.value })} /></Field>
      </div>
      <div className="card col gap-lg"><div className="notice gold small">{t('adm.set.pricingMoved')} <Link to="/admin/pricing" style={{ fontWeight: 600 }}>{t('adm.nav.pricing')} →</Link></div>
        <Field label={t('adm.set.support')} hint={t('adm.set.supportHint')}><input className="input" value={s.support_contact || ''} placeholder="https://t.me/your_support" onChange={(e) => setS({ ...s, support_contact: e.target.value })} /></Field>
        <h2>{t('adm.set.wallets')}</h2><p className="muted small">{t('adm.set.walletsHint')}</p>
        {Object.keys(wallets).map((k) => <Field key={k} label={k}><input className="input mono" value={wallets[k]} onChange={(e) => setS({ ...s, wallets: JSON.stringify({ ...wallets, [k]: e.target.value }) })} /></Field>)}
      </div>
    </div>
  </>;
}

// ============================== Audit ==============================
export function Audit() {
  const { t } = useT();
  const [list] = useLoad(() => api('/admin/audit'), []);
  return <>
    <PageHead title={t('adm.nav.audit')} sub={t('adm.audit.sub')} />
    <div className="card" style={{ padding: 0 }}><div className="table-wrap"><table className="t"><thead><tr><th>{t('common.time')}</th><th>{t('adm.audit.actor')}</th><th>{t('adm.audit.action')}</th><th>{t('adm.audit.target')}</th><th>{t('adm.audit.detail')}</th><th>IP</th></tr></thead><tbody>
      {(list || []).map((a) => <tr key={a.id}><td className="faint small">{fmtTime(a.created_at)}</td><td className="small">{a.actor}</td><td><span className="badge">{a.action}</span></td><td className="small">{a.target}</td>
        <td className="mono" style={{ maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={a.detail}>{a.detail}</td><td className="faint small">{a.ip}</td></tr>)}</tbody></table></div></div>
  </>;
}
