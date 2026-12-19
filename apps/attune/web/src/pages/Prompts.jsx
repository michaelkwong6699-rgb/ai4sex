// 提示词库 — Attune's original prompt library. PromptButton opens a picker anywhere a prompt is written
// (AI studio, director bible / characters / locations / shots, actor & set assistant, LoRA skills);
// selected chips are appended to the text in English or Chinese. AdminPrompts manages the library.
import React, { useEffect, useMemo, useState } from 'react';
import { api, post, put, del, useT, useErr, toast, Field, Modal, Switch, fmtNum } from '../lib.jsx';

export const L = (o, lang) => (o ? o[lang] || o.en || o.zh || Object.values(o)[0] || '' : '');
const PageHead = ({ title, sub, children }) => <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="row">{children}</div></div>;

let cache = null; // one fetch per page load
export function usePromptLib() {
  const [lib, setLib] = useState(null);
  useEffect(() => {
    let live = true;
    (cache ||= api('/prompts').catch((e) => { cache = null; throw e; })).then((d) => live && setLib(d)).catch(() => {});
    return () => { live = false; };
  }, []);
  return lib;
}
const getStore = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const setStore = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

// join prompt fragments onto existing text with the right separator
export function appendPrompt(text, frags, zh) {
  const add = frags.filter(Boolean).join(zh ? '，' : ', ');
  if (!add) return text || '';
  const base = String(text || '').replace(/[\s,，、;；]+$/, '');
  return base ? base + (zh ? '，' : ', ') + add : add;
}

function Picker({ scope, onClose, onInsert }) {
  const { t, lang } = useT();
  const lib = usePromptLib();
  const cats = useMemo(() => (lib?.categories || []).filter((c) => !scope || c.scopes.includes(scope)), [lib, scope]);
  const [cat, setCat] = useState(null);
  const [grp, setGrp] = useState('');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState([]);
  const [plang, setPlang] = useState(getStore('pl_lang', lang === 'zh' ? 'zh' : 'en'));
  useEffect(() => { if (cats.length && !cats.find((c) => c.id === cat)) setCat(cats[0].id); }, [cats, cat]);
  useEffect(() => {
    // Escape closes only this picker, not a dialog underneath it
    const k = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  const groups = (lib?.groups || []).filter((g) => g.cat === cat);
  const needle = q.trim().toLowerCase();
  const items = (lib?.items || []).filter((it) => (needle
    ? (cats.some((c) => c.id === it.cat)) && [L(it.name, lang), it.name.en, it.name.zh, it.en, it.zh].some((s) => String(s || '').toLowerCase().includes(needle))
    : it.cat === cat && (!grp || it.grp === grp)));
  const byId = new Map((lib?.items || []).map((it) => [it.id, it]));
  const toggle = (id) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const frags = sel.map((id) => byId.get(id)).filter(Boolean).map((it) => (plang === 'zh' ? it.zh || it.en : it.en || it.zh));
  const insert = () => { onInsert(frags, plang === 'zh'); toast(t('pl.inserted')); onClose(); };
  return <Modal wide title={t('pl.title')} onClose={onClose}
    footer={<><button className="btn ghost" disabled={!sel.length} onClick={() => setSel([])}>{t('pl.clear')}</button>
      <button className="btn primary" disabled={!sel.length} onClick={insert}>{t('pl.insert', { n: sel.length })}</button></>}>
    {!lib ? <p className="muted">{t('common.loading')}</p> : <>
      <div className="row between wrap" style={{ gap: 8 }}>
        <input className="input" style={{ maxWidth: 260 }} value={q} placeholder={t('pl.search')} onChange={(e) => setQ(e.target.value)} />
        <div className="row" style={{ gap: 6 }}><span className="small muted">{t('pl.lang')}</span>
          <div className="seg">{[['en', 'English'], ['zh', '中文']].map(([k, label]) => <button key={k} className={plang === k ? 'on' : ''} onClick={() => { setPlang(k); setStore('pl_lang', k); }}>{label}</button>)}</div></div>
      </div>
      {!needle && <div className="seg wrap">{cats.map((c) => <button key={c.id} className={cat === c.id ? 'on' : ''} onClick={() => { setCat(c.id); setGrp(''); }}>{L(c.name, lang)}</button>)}</div>}
      {!needle && <div className="chips"><button className={'chip' + (!grp ? ' on' : '')} onClick={() => setGrp('')}>{t('pl.all')}</button>
        {groups.map((g) => <button key={g.id} className={'chip' + (grp === g.id ? ' on' : '')} onClick={() => setGrp(g.id)}>{L(g.name, lang)}</button>)}</div>}
      {cat === 'people' && !needle && <p className="small muted" role="note">{t('pl.respect')}</p>}
      {items.length ? <div className="chips pl-items">{items.map((it) => <button key={it.id} className={'chip' + (sel.includes(it.id) ? ' on' : '')} title={plang === 'zh' ? it.zh : it.en} aria-pressed={sel.includes(it.id)} onClick={() => toggle(it.id)}>{L(it.name, lang)}</button>)}</div>
        : <p className="muted">{t('pl.empty')}</p>}
      {sel.length > 0 && <div className="notice" style={{ display: 'block' }}><div className="small"><b>{t('pl.preview')}</b> {frags.join(plang === 'zh' ? '，' : ', ')}</div></div>}
      <p className="faint small">{t('pl.tip')}</p>
    </>}
  </Modal>;
}

// button that opens the picker; onInsert(frags, zh) — or pass value + onChange to append straight into a text field
export function PromptButton({ scope, value, onChange, onInsert, className = 'btn sm', disabled }) {
  const { t } = useT(); const [o, setO] = useState(false);
  const ins = onInsert || ((frags, zh) => onChange(appendPrompt(value, frags, zh)));
  return <>
    <button type="button" className={className} disabled={disabled} onClick={() => setO(true)}>✦ {t('pl.btn')}</button>
    {o && <Picker scope={scope} onClose={() => setO(false)} onInsert={ins} />}
  </>;
}

// heritage choices for the director's casting setting
export function CastSelect({ value, onChange }) {
  const { t, lang } = useT(); const lib = usePromptLib();
  const her = (lib?.items || []).filter((it) => it.cat === 'people' && it.grp === 'heritage');
  return <select className="input" value={value || 'auto'} onChange={(e) => onChange(e.target.value)}>
    <option value="auto">{t('dr.cast.auto')}</option><option value="mixed">{t('dr.cast.mixed')}</option>
    {her.map((it) => <option key={it.id} value={it.id}>{L(it.name, lang)}</option>)}
  </select>;
}

// ---------- admin ----------
const LANGS4 = ['zh', 'en', 'ja', 'ko'];
export function AdminPrompts() {
  const { t, lang } = useT(); const onErr = useErr();
  const [d, setD] = useState(null);
  const [cat, setCat] = useState('people');
  const [grp, setGrp] = useState('');
  const [q, setQ] = useState('');
  const [ed, setEd] = useState(null);
  const load = () => api('/admin/prompts').then(setD).catch(onErr);
  useEffect(() => { load(); }, []);
  if (!d) return <p className="muted">{t('common.loading')}</p>;
  const groups = d.groups.filter((g) => g.cat === cat);
  const needle = q.trim().toLowerCase();
  const items = d.items.filter((it) => (needle ? [it.name.zh, it.name.en, it.en, it.zh, it.id].some((s) => String(s || '').toLowerCase().includes(needle)) : it.cat === cat && (!grp || it.grp === grp)));
  const total = d.items.length; const on = d.items.filter((x) => x.enabled).length;
  const patch = async (it, body) => { try { const r = await put('/admin/prompts/' + it.id, body); setD({ ...d, items: d.items.map((x) => (x.id === it.id ? r : x)) }); } catch (e) { onErr(e); } };
  const bulk = async (enabled) => { if (!confirm(t('adm.pl.bulkQ'))) return; try { const r = await post('/admin/prompts/bulk', { cat, grp, enabled }); toast(t('adm.pl.changed', { n: r.changed })); load(); } catch (e) { onErr(e); } };
  const reset = async (it) => { if (!confirm(t('adm.pl.resetQ'))) return; try { await post(`/admin/prompts/${it.id}/reset`); load(); } catch (e) { onErr(e); } };
  const remove = async (it) => { if (!confirm(t('adm.pl.delQ'))) return; try { await del('/admin/prompts/' + it.id); load(); } catch (e) { onErr(e); } };
  const save = async () => {
    const body = { cat: ed.cat, grp: ed.grp, name: ed.name, en: ed.en, zh: ed.zh };
    try { if (ed.id) await put('/admin/prompts/' + ed.id, body); else await post('/admin/prompts', body); setEd(null); toast(t('common.saved')); load(); } catch (e) { onErr(e); }
  };
  return <div className="col gap-lg">
    <PageHead title={t('adm.nav.prompts')} sub={t('adm.pl.sub')}>
      <button className="btn primary" onClick={() => setEd({ cat, grp: grp || groups[0]?.id, name: {}, en: '', zh: '' })}>+ {t('adm.pl.add')}</button>
    </PageHead>
    <div className="notice" style={{ display: 'block' }}><div className="small">{t('adm.pl.stats', { n: fmtNum(total), on: fmtNum(on), v: d.version })}</div></div>
    <div className="card col gap">
      <div className="row between wrap" style={{ gap: 8 }}>
        <div className="seg wrap">{d.categories.map((c) => <button key={c.id} className={cat === c.id && !needle ? 'on' : ''} onClick={() => { setCat(c.id); setGrp(''); setQ(''); }}>{L(c.name, lang)}</button>)}</div>
        <input className="input" style={{ maxWidth: 240 }} value={q} placeholder={t('pl.search')} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!needle && <div className="row between wrap" style={{ gap: 8 }}>
        <div className="chips"><button className={'chip' + (!grp ? ' on' : '')} onClick={() => setGrp('')}>{t('pl.all')}</button>
          {groups.map((g) => <button key={g.id} className={'chip' + (grp === g.id ? ' on' : '')} onClick={() => setGrp(g.id)}>{L(g.name, lang)}</button>)}</div>
        <div className="row" style={{ gap: 6 }}><button className="btn sm" onClick={() => bulk(true)}>{t('adm.pl.showAll')}</button><button className="btn sm" onClick={() => bulk(false)}>{t('adm.pl.hideAll')}</button></div>
      </div>}
      <div className="table-wrap"><table className="t">
        <thead><tr><th>{t('adm.pl.name')}</th><th>{t('adm.pl.prompt')}</th><th>{t('adm.pl.state')}</th><th /></tr></thead>
        <tbody>{items.map((it) => <tr key={it.id}>
          <td><b>{L(it.name, lang)}</b><div className="faint small">{it.builtin ? (it.edited ? t('adm.pl.edited') : t('adm.pl.builtin')) : t('adm.pl.custom')}</div></td>
          <td className="small" style={{ maxWidth: 420 }}><div>{it.en}</div><div className="muted">{it.zh}</div></td>
          <td><Switch on={it.enabled} onChange={(v) => patch(it, { enabled: v })} label={t('adm.pl.state')} /></td>
          <td className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
            <button className="btn sm" onClick={() => setEd({ ...it, name: { ...it.name } })}>{t('common.edit')}</button>
            {it.builtin && it.edited && <button className="btn sm ghost" onClick={() => reset(it)}>{t('adm.pl.reset')}</button>}
            {!it.builtin && <button className="btn sm ghost" onClick={() => remove(it)}>{t('common.delete')}</button>}
          </td></tr>)}</tbody></table></div>
      {!items.length && <p className="muted">{t('pl.empty')}</p>}
    </div>
    {ed && <Modal wide title={ed.id ? t('adm.pl.edit') : t('adm.pl.add')} onClose={() => setEd(null)}
      footer={<><button className="btn ghost" onClick={() => setEd(null)}>{t('common.cancel')}</button><button className="btn primary" onClick={save}>{t('common.save')}</button></>}>
      <div className="grid g2">
        <Field label={t('adm.pl.cat')}><select className="input" value={ed.cat} onChange={(e) => setEd({ ...ed, cat: e.target.value, grp: d.groups.find((g) => g.cat === e.target.value)?.id })}>{d.categories.map((c) => <option key={c.id} value={c.id}>{L(c.name, lang)}</option>)}</select></Field>
        <Field label={t('adm.pl.grp')}><select className="input" value={ed.grp} onChange={(e) => setEd({ ...ed, grp: e.target.value })}>{d.groups.filter((g) => g.cat === ed.cat).map((g) => <option key={g.id} value={g.id}>{L(g.name, lang)}</option>)}</select></Field>
      </div>
      <div className="grid g2">{LANGS4.map((l) => <Field key={l} label={t('adm.pl.nameL', { l: l.toUpperCase() })}><input className="input" maxLength={60} value={ed.name[l] || ''} onChange={(e) => setEd({ ...ed, name: { ...ed.name, [l]: e.target.value } })} /></Field>)}</div>
      <Field label={t('adm.pl.promptEn')} hint={t('adm.pl.promptEnHint')}><textarea className="input" rows={3} maxLength={600} value={ed.en || ''} onChange={(e) => setEd({ ...ed, en: e.target.value })} /></Field>
      <Field label={t('adm.pl.promptZh')}><textarea className="input" rows={3} maxLength={400} value={ed.zh || ''} onChange={(e) => setEd({ ...ed, zh: e.target.value })} /></Field>
    </Modal>}
  </div>;
}
