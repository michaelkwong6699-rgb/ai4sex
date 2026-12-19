// LoRA 技能 — customer panel (inside AI 创作) and admin page.
import { PromptButton } from './Prompts.jsx';
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, post, put, del, useT, useSession, useLoad, useErr, toast, Field, Modal, Icon, Switch, fmtNum } from '../lib.jsx';
import { L, RefPickButton } from './RefLib.jsx';

const PageHead = ({ title, sub, children }) => <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="row">{children}</div></div>;

export function LoraPanel({ onSubmitted }) {
  const { t, lang } = useT(); const onErr = useErr();
  const { refresh } = useSession();
  const [cat, setCat] = useState('all');
  const [grp, setGrp] = useState('');
  const [sel, setSel] = useState(null);
  const [base, setBase] = useState('');
  const [mine, setMine] = useState(false);
  const [d2, reload] = useLoad(() => api('/lora/skills'), [mine]);
  const D = d2;
  if (!D) return <p className="muted">{t('common.loading')}</p>;
  const inCat = D.skills.filter((s) => (cat === 'all' || s.category === cat) && (!base || s.base === base));
  const groups = [...new Map(inCat.map((s) => [L(s.group, 'en'), s.group])).values()];
  const list = inCat.filter((s) => !grp || L(s.group, 'en') === grp);
  const bases = (D.bases || []).filter((b) => cat === 'all' || b.category === cat);
  return <div className="col gap-lg">
    {!D.available && <div className="notice warn">{t('lora.noUp')}</div>}
    <p className="muted">{t('lora.sub')}</p>
    <div className="row wrap" style={{ gap: 10 }}>
      <div className="seg">{['all', 'image', 'video'].map((c) => <button key={c} className={cat === c ? 'on' : ''} onClick={() => { setCat(c); setGrp(''); setBase(''); }}>{t('lora.cat.' + c)}</button>)}</div>
      <select className="input" style={{ width: 'auto' }} aria-label={t('lora.base')} value={base} onChange={(e) => { setBase(e.target.value); setGrp(''); }}>
        <option value="">{t('lora.anyBase')}</option>{bases.map((b) => <option key={b.id} value={b.id}>{L(b.label, lang)}</option>)}</select>
      <button className="btn sm" onClick={() => setMine(true)}>＋ {t('ul.btn')}</button>
      <div className="chips">{groups.map((g) => <button key={L(g, 'en')} className={'chip' + (grp === L(g, 'en') ? ' on' : '')} onClick={() => setGrp(grp === L(g, 'en') ? '' : L(g, 'en'))}>{L(g, lang)}</button>)}</div>
    </div>
    {!list.length ? <div className="empty"><p>{t('lora.empty')}</p></div> :
      <div className="lora-grid">{list.map((s) => <button key={s.id} className="lora-card" onClick={() => setSel(s)}>
        <div className="row between" style={{ gap: 6 }}><b>{L(s.name, lang)}</b>{s.rank ? <span className="badge gold">#{s.rank}</span> : <span className="badge">{s.user_lora ? t(s.mine ? 'ul.btn' : 'ul.public') : t('lora.custom')}</span>}</div>
        <span className="small muted">{L(s.desc, lang)}</span>
        <span className="row between small" style={{ marginTop: 'auto' }}><span className="faint">{t('lora.cat.' + s.category)} · {L(s.group, lang)}</span><span>{s.price ? `${(s.durations || []).length > 1 ? t('lora.from') : ''}${fmtNum(s.price)} ${t('common.credits')}` : t('lora.free')}</span></span>
      </button>)}</div>}
    <p className="faint small">{t('lora.rankNote')}</p>
    {mine && <MyLoras onClose={() => { setMine(false); reload(); }} />}
    {sel && <LoraRun skill={sel} labels={D.option_labels} available={D.available} onClose={() => setSel(null)} onDone={() => { setSel(null); refresh(); onSubmitted && onSubmitted(); }} />}
  </div>;
}

// 我的 LoRA — add a LoRA from Hugging Face or Civitai.com; the server checks licence, content and base model
function MyLoras({ onClose }) {
  const { t, lang } = useT(); const onErr = useErr();
  const [d, reload] = useLoad(() => api('/lora/mine'), []);
  const [url, setUrl] = useState('');
  const [chk, setChk] = useState(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ name: '', base: '', file: '', scale: 1 });
  if (!d) return <Modal wide title={t('ul.title')} onClose={onClose}><p className="muted">{t('common.loading')}</p></Modal>;
  const baseLabel = (id) => L((d.bases.find((b) => b.id === id) || {}).label, lang) || id;
  const check = async () => {
    setBusy(true); setChk(null);
    try { const r = await post('/lora/mine/check', { url }); setChk(r); setF({ name: r.info.name, base: r.info.bases[0] || '', file: r.info.files.length === 1 ? r.info.files[0] : '', scale: 1 }); } catch (e) { onErr(e); } finally { setBusy(false); }
  };
  const add = async () => {
    setBusy(true);
    try { const r = await post('/lora/mine', { url, ...f }); toast(r.status === 'approved' ? t('ul.added') : t('ul.addedReview')); setUrl(''); setChk(null); reload(); }
    catch (e) { if (e.data?.problems) setChk({ info: e.data.info, problems: e.data.problems }); else onErr(e); } finally { setBusy(false); }
  };
  const remove = async (x) => { if (!window.confirm(t('ul.delQ'))) return; try { await del('/lora/mine/' + x.id); reload(); } catch (e) { onErr(e); } };
  const stCls = { approved: 'ok', pending: 'gold', rejected: 'err', disabled: '' };
  return <Modal wide title={t('ul.title')} onClose={onClose}>
    {!d.enabled ? <div className="notice warn">{t('ul.off')}</div> : <>
      <p className="muted small">{t('ul.sub')}</p>
      <p className="faint small">{d.video_pricing === 'cost' ? t('ul.priceCost', { image: d.prices.image, m: d.multiplier }) : t('ul.price', { image: d.prices.image, video: d.prices.video })}{d.review ? ' ' + t('ul.reviewNote') : ''} {t('ul.limit', { n: d.max })}</p>
      <div className="row" style={{ gap: 8 }}><input className="input grow mono" value={url} placeholder={t('ul.urlPh')} aria-label={t('ul.url')} onChange={(e) => { setUrl(e.target.value); setChk(null); }} />
        <button className="btn" disabled={!/^https:\/\//.test(url.trim()) || busy} onClick={check}>{busy && !chk ? t('ul.checking') : t('ul.check')}</button></div>
      {chk && <div className={'notice ' + (chk.problems.length ? 'err' : '')} style={{ display: 'block' }}>
        <div><b>{chk.info.name}</b> · <a href={chk.info.page} target="_blank" rel="noopener noreferrer">{t('ul.open')}</a></div>
        <div className="small">{t('ul.info', { author: chk.info.author || '—', license: chk.info.license, base: chk.info.base_names.join(', ') })}</div>
        {chk.info.trigger && <div className="small">{t('ul.trigger')}: <span className="mono">{chk.info.trigger}</span></div>}
        {chk.problems.length ? <div className="small" style={{ marginTop: 6 }}><b>{t('ul.problems')}</b><ul style={{ margin: '4px 0 0 18px' }}>{chk.problems.map((p) => <li key={p}>{t('ul.p.' + p)}</li>)}</ul></div>
          : <div className="col gap" style={{ marginTop: 10 }}><b className="small">{t('ul.ok')}</b>
            <div className="grid g2">
              <Field label={t('ul.name')}><input className="input" maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
              <Field label={t('ul.baseSel')}><select className="input" value={f.base} onChange={(e) => setF({ ...f, base: e.target.value })}>{chk.info.bases.map((b) => <option key={b} value={b}>{baseLabel(b)}</option>)}</select></Field>
              {chk.info.files.length > 1 && <Field label={t('ul.file')}><select className="input mono" value={f.file} onChange={(e) => setF({ ...f, file: e.target.value })}><option value="">—</option>{chk.info.files.map((x) => <option key={x} value={x}>{x}</option>)}</select></Field>}
              <Field label={t('ul.scale')}><input className="input" type="number" min={0.1} max={2} step={0.05} value={f.scale} onChange={(e) => setF({ ...f, scale: e.target.value })} /></Field>
            </div>
            <div><button className="btn primary" disabled={busy || (chk.info.files.length > 1 && !f.file)} onClick={add}>{t('ul.add')}</button></div></div>}
      </div>}
      <h3 style={{ margin: '6px 0 0' }}>{t('ul.list')}</h3>
      {!d.items.length ? <p className="muted small">{t('ul.none')}</p> : <div className="table-wrap"><table className="t"><tbody>{d.items.map((x) => <tr key={x.id}>
        <td><b>{x.name}</b><div className="faint small">{baseLabel(x.base)} · {x.license} · <a href={x.source_url} target="_blank" rel="noopener noreferrer">{t('ul.open')}</a></div>{x.reason && <div className="small muted">{t('ul.reason', { r: x.reason })}</div>}</td>
        <td><span className={'badge ' + (stCls[x.status] || '')}>{t('ul.st.' + x.status)}</span></td>
        <td className="small">{fmtNum(x.price)} {t('common.credits')}</td>
        <td style={{ textAlign: 'right' }}><button className="btn sm ghost danger" onClick={() => remove(x)}>{t('ul.del')}</button></td></tr>)}</tbody></table></div>}
    </>}
  </Modal>;
}

function LoraRun({ skill, labels, available, onClose, onDone }) {
  const { t, lang } = useT(); const onErr = useErr();
  const [imgs, setImgs] = useState(skill.inputs.map(() => null));
  const [text, setText] = useState('');
  const [opts, setOpts] = useState(Object.fromEntries(Object.entries(skill.options || {}).map(([k, v]) => [k, v[0]])));
  const [busy, setBusy] = useState(false);
  const [secs, setSecs] = useState((skill.durations || [])[0] || 0);
  const price = skill.prices ? skill.prices[secs] ?? skill.price : skill.price;
  const previews = useMemo(() => imgs.map((f) => (f ? URL.createObjectURL(f) : '')), [imgs]);
  useEffect(() => () => previews.forEach((u) => u && URL.revokeObjectURL(u)), [previews]);
  const setImg = (i, f) => { if (f && !/^image\/(jpeg|png|webp)$/.test(f.type)) return toast(t('as.onlyImages'), true); setImgs(imgs.map((x, k) => (k === i ? f : x))); };
  const ok = imgs.every(Boolean) && (!skill.text_required || text.trim());
  const submit = async () => {
    setBusy(true);
    try {
      const fd = new FormData(); fd.append('skill_id', skill.id); fd.append('text', text); fd.append('options', JSON.stringify(opts)); if (secs) fd.append('seconds', String(secs));
      imgs.forEach((f) => fd.append('images', f));
      const j = await api('/lora/run', { method: 'POST', form: fd });
      if (j.status === 'failed') { toast(j.error || t('err.generic'), true); return; }
      toast(t('create.submitted')); onDone();
    } catch (e) { onErr(e); } finally { setBusy(false); }
  };
  return <Modal wide title={L(skill.name, lang)} onClose={onClose} footer={<button className="btn gold" disabled={!ok || busy || !available} onClick={submit}>{busy ? t('common.working') : t('lora.go')}{price ? ` · ${fmtNum(price)}` : ''}</button>}>
    <p className="muted">{L(skill.desc, lang)}</p>
    {(skill.durations || []).length > 1 && <Field label={t('lora.length')}><div className="seg">{skill.durations.map((d) => <button key={d} className={secs === d ? 'on' : ''} onClick={() => setSecs(d)}>{t('lora.seconds', { n: d })} · {fmtNum(skill.prices[d])}</button>)}</div></Field>}
    {skill.pricing === 'cost' && <div className="notice" style={{ display: 'block' }}><div className="small">{t('lora.costLine', { usd: (skill.cost_usd?.[secs] ?? 0).toFixed(2), m: skill.multiplier, n: fmtNum(price) })}</div></div>}
    {skill.inputs.length > 0 && <div className="grid g2">{skill.inputs.map((inp, i) => <Field key={i} label={L(inp.label, lang)}>
      <div className="col gap">
        {imgs[i] ? <div className="lora-prev"><img src={previews[i]} alt="" /><button className="btn sm" onClick={() => setImg(i, null)} aria-label={t('common.delete')}>✕</button></div>
          : <label className="drop-sm">{t('create.choose')}<input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { setImg(i, e.target.files[0] || null); e.target.value = ''; }} /></label>}
        <div><RefPickButton startKind={inp.role === 'reference' && skill.id === 'anypose' ? 'pose' : undefined} onFiles={(fs) => setImg(i, fs[0])} /></div>
      </div>
    </Field>)}</div>}
    {skill.inputs.length === 0 && <p className="small muted">{t('lora.textOnly')}</p>}
    {Object.entries(skill.options || {}).length > 0 && <div className="grid g3">{Object.entries(skill.options).map(([k, vals]) => <Field key={k} label={L(labels[k], lang) || k}>
      <select className="input" value={opts[k]} onChange={(e) => setOpts({ ...opts, [k]: e.target.value })}>{vals.map((v) => <option key={v} value={v}>{L(labels[v], lang) || v}</option>)}</select></Field>)}</div>}
    {(skill.text_hint || skill.text_required) && <Field label={t('lora.text')} hint={t('lora.textHint')}><textarea className="input" rows={3} value={text} placeholder={L(skill.text_hint, lang)} onChange={(e) => setText(e.target.value)} /><div><PromptButton scope={skill.category === 'video' ? 'video' : 'image'} value={text} onChange={setText} /></div></Field>}
    <p className="faint small">{t('lora.meta', { model: skill.model, license: skill.license || '—' })}{skill.attribution ? ` · ${skill.attribution}` : ''}{skill.repo_url && <> · <a href={skill.repo_url} target="_blank" rel="noopener noreferrer">LoRA</a></>}</p>
    <p className="disclaimer" role="note">{t('common.disclaimer')}</p>
  </Modal>;
}

// admin: user-added LoRAs — settings and review queue
function AdminUserLoras() {
  const { t, lang } = useT(); const onErr = useErr();
  const [st, reloadSt] = useLoad(() => api('/admin/lora/user/settings'), []);
  const [filter, setFilter] = useState('pending');
  const [d, reload] = useLoad(() => api('/admin/lora/user' + (filter ? '?status=' + filter : '')), [filter]);
  const [tok, setTok] = useState('');
  const saveSt = async (patch) => { try { await put('/admin/lora/user/settings', patch); reloadSt(); toast(t('common.saved')); } catch (e) { onErr(e); } };
  const upd = async (x, body) => { try { await put('/admin/lora/user/' + x.id, body); reload(); } catch (e) { onErr(e); } };
  const reject = (x) => { const r = window.prompt(t('adm.ul.rejectQ'), ''); if (r !== null) upd(x, { status: 'rejected', reason: r }); };
  if (!st) return null;
  const n = (s) => (d?.counts || []).find((c) => c.status === s)?.n || 0;
  return <div className="card col gap" style={{ marginTop: 20 }}>
    <h2>{t('adm.ul.title')}</h2>
    <p className="muted small">{t('adm.ul.sub')}</p>
    <div className="grid g3">
      <Field label={t('adm.ul.enabled')}><Switch on={st.lora_user_enabled === '1'} onChange={(v) => saveSt({ lora_user_enabled: v })} label={t('adm.ul.enabled')} /></Field>
      <Field label={t('adm.ul.review')} hint={t('adm.ul.reviewHint')}><Switch on={st.lora_user_review === '1'} onChange={(v) => saveSt({ lora_user_review: v })} label={t('adm.ul.review')} /></Field>
      <Field label={t('adm.ul.max')}><input className="input" type="number" min={0} defaultValue={st.lora_user_max} onBlur={(e) => e.target.value !== st.lora_user_max && saveSt({ lora_user_max: e.target.value })} /></Field>
      <Field label={t('adm.ul.priceImage')}><input className="input" type="number" min={0} defaultValue={st.lora_user_image_credits} onBlur={(e) => e.target.value !== st.lora_user_image_credits && saveSt({ lora_user_image_credits: e.target.value })} /></Field>
      <Field label={t('adm.ul.priceVideo')} hint={t('adm.ul.priceVideoHint')}><input className="input" type="number" min={0} defaultValue={st.lora_user_video_credits} onBlur={(e) => e.target.value !== st.lora_user_video_credits && saveSt({ lora_user_video_credits: e.target.value })} /></Field>
      <Field label={t('adm.ul.token')} hint={t('adm.ul.tokenHint')}><div className="row" style={{ gap: 6 }}><input className="input mono" type="password" value={tok} placeholder={st.civitai_token_set ? '••••••' : ''} onChange={(e) => setTok(e.target.value)} />
        <button className="btn sm" disabled={!tok} onClick={() => { saveSt({ civitai_token: tok }); setTok(''); }}>{t('common.save')}</button></div></Field>
    </div>
    <h3 style={{ margin: '8px 0 0' }}>{t('adm.vp.title')}</h3>
    <p className="muted small">{t('adm.vp.sub', { cpu: st.credits_per_usd })}</p>
    <div className="grid g3">
      <Field label={t('adm.vp.mode')}><select className="input" value={st.lora_video_price_mode === 'fixed' ? 'fixed' : 'cost'} onChange={(e) => saveSt({ lora_video_price_mode: e.target.value })}>
        <option value="cost">{t('adm.vp.mode.cost')}</option><option value="fixed">{t('adm.vp.mode.fixed')}</option></select></Field>
      <Field label={t('adm.vp.mult')} hint={t('adm.vp.multHint')}><input className="input" type="number" min={0.1} step={0.1} defaultValue={st.lora_cost_multiplier} onBlur={(e) => e.target.value !== st.lora_cost_multiplier && saveSt({ lora_cost_multiplier: e.target.value })} /></Field>
      <Field label={t('adm.vp.builtin')} hint={t('adm.vp.builtinHint')}><Switch on={st.lora_cost_builtin === '1'} onChange={(v) => saveSt({ lora_cost_builtin: v })} label={t('adm.vp.builtin')} /></Field>
      {[['wan', 'Wan 2.2'], ['h3_768P', 'MiniMax H3 768P'], ['h3_480P', 'MiniMax H3 480P']].map(([k, label]) => <Field key={k} label={t('adm.vp.falPrice', { m: label })} hint={t('adm.vp.falDefault', { v: st.fal_defaults[k] })}>
        <input className="input" type="number" min={0} step={0.0025} defaultValue={st.fal_prices[k]} onBlur={(e) => Number(e.target.value) !== Number(st.fal_prices[k]) && saveSt({ fal_prices: { [k]: e.target.value } })} /></Field>)}
    </div>
    <div className="table-wrap"><table className="t"><thead><tr><th>{t('adm.lora.model')}</th><th>{t('lora.length')}</th><th>{t('adm.vp.cost')}</th><th>{t('adm.lora.price')}</th></tr></thead>
      <tbody>{st.examples.flatMap((x) => x.durations.map((dd, i) => <tr key={x.model + dd}><td className="small">{x.model}</td><td>{t('lora.seconds', { n: dd })}</td><td>${x.cost_usd[i].toFixed(3)}</td><td>{fmtNum(x.credits[i])} {t('common.credits')}</td></tr>))}</tbody></table></div>
    <p className="faint small">{t('adm.vp.note')}</p>
    <div className="seg wrap">{['pending', 'approved', 'rejected', 'disabled', ''].map((s) => <button key={s || 'all'} className={filter === s ? 'on' : ''} onClick={() => setFilter(s)}>{s ? `${t('ul.st.' + s)} (${n(s)})` : t('pl.all')}</button>)}</div>
    {!d ? null : !d.items.length ? <p className="muted small">{t('ul.none')}</p> : <div className="table-wrap"><table className="t">
      <thead><tr><th>{t('adm.lora.name')}</th><th>{t('adm.ul.user')}</th><th>{t('adm.lora.model')}</th><th>{t('common.status')}</th><th>{t('ul.public')}</th><th></th></tr></thead>
      <tbody>{d.items.map((x) => <tr key={x.id}>
        <td><b>{x.name}</b><div className="faint small">{x.source === 'hf' ? 'Hugging Face' : 'Civitai.com'} · {x.author} · {x.license} · <a href={x.source_url} target="_blank" rel="noopener noreferrer">{t('ul.open')}</a></div>{x.trigger && <div className="faint small mono">{x.trigger}</div>}{x.reason && <div className="small muted">{t('ul.reason', { r: x.reason })}</div>}</td>
        <td className="small">{x.email || x.user_id}</td>
        <td className="small">{x.model}</td>
        <td><span className="badge">{t('ul.st.' + x.status)}</span></td>
        <td><Switch on={x.public} onChange={(v) => upd(x, { public: v })} label={t('ul.public')} /></td>
        <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
          {x.status !== 'approved' && <button className="btn sm primary" onClick={() => upd(x, { status: 'approved' })}>{t('adm.ul.approve')}</button>}{' '}
          {x.status === 'pending' && <button className="btn sm" onClick={() => reject(x)}>{t('adm.ul.reject')}</button>}{' '}
          {x.status === 'approved' && <button className="btn sm" onClick={() => upd(x, { status: 'disabled' })}>{t('adm.ul.disable')}</button>}{' '}
          <button className="btn sm ghost danger" onClick={async () => { if (window.confirm(t('common.confirmDelete'))) { await del('/admin/lora/user/' + x.id); reload(); } }}>✕</button></td>
      </tr>)}</tbody></table></div>}
  </div>;
}

// ---------------- admin /admin/lora ----------------
const EMPTY = { name_zh: '', name_en: '', desc_zh: '', desc_en: '', endpoint: 'fal-ai/qwen-image-edit-2511/lora', url: '', scale: 1, url2: '', n_inputs: 1, prompt_template: '{text}', hint_zh: '', hint_en: '', text_required: false, credits: '', license: '', repo_url: '' };
export function AdminLora() {
  const { t, lang } = useT(); const onErr = useErr();
  const [d, reload] = useLoad(() => api('/admin/lora'), []);
  const [ed, setEd] = useState(null);
  const [credit, setCredit] = useState({});
  if (!d) return null;
  const upd = async (id, body) => { try { await put('/admin/lora/' + id, body); reload(); } catch (e) { onErr(e); } };
  const ep = (x) => d.endpoints[x] || {};
  const save = async () => {
    const e = ed; const two = ep(e.endpoint).transformer;
    const body = { name: { zh: e.name_zh, en: e.name_en }, desc: { zh: e.desc_zh, en: e.desc_en }, endpoint: e.endpoint, prompt_template: e.prompt_template, text_hint: { zh: e.hint_zh, en: e.hint_en }, text_required: e.text_required,
      n_inputs: Number(e.n_inputs) || 0, license: e.license, repo_url: e.repo_url, credits: e.credits,
      loras: two ? [{ path: e.url, scale: e.scale, transformer: 'high' }, ...(e.url2 ? [{ path: e.url2, scale: e.scale, transformer: 'low' }] : [])] : [{ path: e.url, scale: e.scale }] };
    try { if (e.id) await put('/admin/lora/' + e.id, { def: body, credits: e.credits }); else await post('/admin/lora', body); setEd(null); reload(); toast(t('common.saved')); } catch (er) { onErr(er); }
  };
  const openEdit = (s) => { const x = s.def; setEd({ id: s.id, name_zh: x.name?.zh || '', name_en: x.name?.en || '', desc_zh: x.desc?.zh || '', desc_en: x.desc?.en || '', endpoint: x.endpoint, url: x.loras?.[0]?.path || '', scale: x.loras?.[0]?.scale ?? 1, url2: x.loras?.[1]?.path || '',
    n_inputs: (x.inputs || []).length, prompt_template: x.prompt_template || '{text}', hint_zh: x.text_hint?.zh || '', hint_en: x.text_hint?.en || '', text_required: !!x.text_required, credits: s.credits ?? '', license: x.license || '', repo_url: x.repo_url || '' }); };
  return <>
    <PageHead title={t('adm.nav.lora')} sub={t('adm.lora.sub')}><button className="btn primary" onClick={() => setEd({ ...EMPTY })}><Icon name="plus" size={16} />{t('adm.lora.add')}</button></PageHead>
    {!d.upstream ? <div className="notice warn" style={{ marginBottom: 16 }}>{t('adm.lora.noUp')} <Link to="/admin/upstreams" style={{ fontWeight: 600 }}>{t('adm.nav.upstreams')} →</Link></div>
      : <div className="notice gold" style={{ marginBottom: 16 }}>{t('adm.lora.up', { name: d.upstream.name })}</div>}
    <p className="muted small">{t('adm.lora.defaults', { image: d.defaults.image, video: d.defaults.video })} <Link to="/admin/pricing" style={{ color: 'var(--gold)', fontWeight: 600 }}>{t('adm.nav.pricing')} →</Link></p>
    <div className="card" style={{ padding: 0 }}><div className="table-wrap"><table className="t">
      <thead><tr><th>#</th><th>{t('adm.lora.name')}</th><th>{t('adm.lora.model')}</th><th>{t('adm.lora.downloads')}</th><th>{t('adm.lora.price')}</th><th>{t('adm.lora.sort')}</th><th>{t('common.status')}</th><th></th></tr></thead>
      <tbody>{d.skills.map((s) => <tr key={s.id}>
        <td className="faint">{s.rank || '—'}</td>
        <td><b>{L(s.name, lang)}</b><div className="faint small">{L(s.group, lang)} · {t('lora.cat.' + s.category)} · {s.license || '—'}</div></td>
        <td className="small">{s.model}{s.repo_url && <div><a className="small" href={s.repo_url} target="_blank" rel="noopener noreferrer">Hugging Face</a></div>}</td>
        <td className="small">{s.downloads_30d ? fmtNum(s.downloads_30d) : '—'}</td>
        <td><input className="input" style={{ width: 90 }} type="number" min={0} placeholder={String(s.category === 'video' ? d.defaults.video : d.defaults.image)} value={credit[s.id] ?? (s.credits ?? '')}
          onChange={(e) => setCredit({ ...credit, [s.id]: e.target.value })} onBlur={() => credit[s.id] !== undefined && upd(s.id, { credits: credit[s.id] === '' ? null : credit[s.id] })} /></td>
        <td><input className="input" style={{ width: 70 }} type="number" defaultValue={s.sort} onBlur={(e) => Number(e.target.value) !== s.sort && upd(s.id, { sort: Number(e.target.value) })} /></td>
        <td><Switch on={s.enabled} onChange={(x) => upd(s.id, { enabled: x })} label={s.id} /></td>
        <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
          {s.custom ? <><button className="btn sm" onClick={() => openEdit(s)}>{t('common.edit')}</button>{' '}<button className="btn sm ghost danger" onClick={async () => { if (window.confirm(t('common.confirmDelete'))) { await del('/admin/lora/' + s.id); reload(); } }}>✕</button></>
            : <button className="btn sm ghost" title={t('adm.lora.reset')} onClick={async () => { if (window.confirm(t('adm.lora.resetQ'))) { await post('/admin/lora/' + s.id + '/reset'); reload(); } }}>↺</button>}
        </td>
      </tr>)}</tbody></table></div></div>
    <p className="faint small" style={{ marginTop: 10 }}>{t('adm.lora.rankNote', { date: d.snapshot })}</p>
    <AdminUserLoras />
    {ed && <Modal wide title={ed.id ? t('common.edit') : t('adm.lora.add')} onClose={() => setEd(null)} footer={<button className="btn primary" disabled={!/^https:\/\//.test(ed.url) || !(ed.name_zh || ed.name_en)} onClick={save}>{t('common.save')}</button>}>
      <div className="grid g2">
        <Field label={t('adm.rl.nameZh')}><input className="input" value={ed.name_zh} onChange={(e) => setEd({ ...ed, name_zh: e.target.value })} /></Field>
        <Field label={t('adm.rl.nameEn')}><input className="input" value={ed.name_en} onChange={(e) => setEd({ ...ed, name_en: e.target.value })} /></Field>
        <Field label={t('adm.lora.descZh')}><input className="input" value={ed.desc_zh} onChange={(e) => setEd({ ...ed, desc_zh: e.target.value })} /></Field>
        <Field label={t('adm.lora.descEn')}><input className="input" value={ed.desc_en} onChange={(e) => setEd({ ...ed, desc_en: e.target.value })} /></Field>
      </div>
      <Field label={t('adm.lora.endpoint')} hint={t('adm.lora.endpointHint')}><select className="input" value={ed.endpoint} onChange={(e) => setEd({ ...ed, endpoint: e.target.value, n_inputs: ep(e.target.value).kind === 'video' ? 0 : Math.max(1, ed.n_inputs) })}>
        {Object.entries(d.endpoints).map(([k, v]) => <option key={k} value={k}>{v.label} ({t('lora.cat.' + v.kind)})</option>)}</select></Field>
      <div className="grid g3">
        <Field label={ep(ed.endpoint).transformer ? t('adm.lora.urlHigh') : t('adm.lora.url')} hint={t('adm.lora.urlHint')}><input className="input mono" value={ed.url} onChange={(e) => setEd({ ...ed, url: e.target.value })} /></Field>
        {ep(ed.endpoint).transformer && <Field label={t('adm.lora.urlLow')}><input className="input mono" value={ed.url2} onChange={(e) => setEd({ ...ed, url2: e.target.value })} /></Field>}
        <Field label={t('adm.lora.scale')}><input className="input" type="number" step="0.05" min={0} max={4} value={ed.scale} onChange={(e) => setEd({ ...ed, scale: e.target.value })} /></Field>
        <Field label={t('adm.lora.nInputs')} hint={t('adm.lora.nInputsHint')}><input className="input" type="number" min={0} max={ep(ed.endpoint).max_images || 3} value={ed.n_inputs} onChange={(e) => setEd({ ...ed, n_inputs: e.target.value })} /></Field>
        <Field label={t('adm.lora.price')} hint={t('adm.lora.priceHint')}><input className="input" type="number" min={0} value={ed.credits} onChange={(e) => setEd({ ...ed, credits: e.target.value })} /></Field>
      </div>
      <Field label={t('adm.lora.template')} hint={t('adm.lora.templateHint')}><textarea className="input mono" rows={3} value={ed.prompt_template} onChange={(e) => setEd({ ...ed, prompt_template: e.target.value })} /></Field>
      <div className="grid g2">
        <Field label={t('adm.lora.hintZh')}><input className="input" value={ed.hint_zh} onChange={(e) => setEd({ ...ed, hint_zh: e.target.value })} /></Field>
        <Field label={t('adm.lora.hintEn')}><input className="input" value={ed.hint_en} onChange={(e) => setEd({ ...ed, hint_en: e.target.value })} /></Field>
        <Field label={t('adm.rl.license')} hint={t('adm.lora.licenseHint')}><input className="input" value={ed.license} onChange={(e) => setEd({ ...ed, license: e.target.value })} /></Field>
        <Field label={t('adm.lora.repo')}><input className="input mono" value={ed.repo_url} onChange={(e) => setEd({ ...ed, repo_url: e.target.value })} /></Field>
      </div>
      <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={ed.text_required} onChange={(e) => setEd({ ...ed, text_required: e.target.checked })} />{t('adm.lora.textRequired')}</label>
    </Modal>}
  </>;
}
