// 人机验证 + Google / Apple / Discord sign-in (login & register pages), linked accounts (Account page),
// and the admin page 「登录与注册」 (/admin/auth).
import React, { useEffect, useRef, useState } from 'react';
import { api, put, del, useT, useErr, toast, Field, Switch } from '../lib.jsx';

// ---------- SHA-256 in plain JS (crypto.subtle is missing on plain-http sites) ----------
const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
const W = new Uint32Array(64);
export function sha256hex(str) { // ASCII input
  const n = str.length; const blocks = ((n + 8) >> 6) + 1; const m = new Uint32Array(blocks * 16);
  for (let i = 0; i < n; i++) m[i >> 2] |= (str.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8);
  m[n >> 2] |= 0x80 << (24 - (n % 4) * 8); m[blocks * 16 - 1] = n * 8;
  let a0 = 0x6a09e667, b0 = 0xbb67ae85, c0 = 0x3c6ef372, d0 = 0xa54ff53a, e0 = 0x510e527f, f0 = 0x9b05688c, g0 = 0x1f83d9ab, h0 = 0x5be0cd19;
  for (let o = 0; o < m.length; o += 16) {
    for (let i = 0; i < 16; i++) W[i] = m[o + i];
    for (let i = 16; i < 64; i++) {
      const x = W[i - 15], y = W[i - 2];
      W[i] = (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + W[i - 7] + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)) + W[i - 16];
    }
    let a = a0, b = b0, c = c0, d = d0, e = e0, f = f0, g = g0, h = h0;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
      const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0; e0 = (e0 + e) | 0; f0 = (f0 + f) | 0; g0 = (g0 + g) | 0; h0 = (h0 + h) | 0;
  }
  return [a0, b0, c0, d0, e0, f0, g0, h0].map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
}

let optsCache = null;
export function useAuthOptions() {
  const [o, setO] = useState(optsCache);
  useEffect(() => { if (!optsCache) api('/auth/options').then((x) => { optsCache = x; setO(x); }).catch(() => setO({ captcha: { mode: 'builtin', login: 'fail' }, providers: [], register_open: true })); }, []);
  return o;
}

// ---------- the human check widget; onChange(human | null) ----------
export function HumanCheck({ mode, siteKey, onChange, resetKey }) {
  const { t, lang } = useT();
  const [st, setSt] = useState('idle'); // idle | working | ok | err
  const box = useRef(null);
  useEffect(() => { setSt('idle'); onChange(null); }, [resetKey]); // eslint-disable-line
  useEffect(() => {
    if (mode !== 'turnstile' || !siteKey) return;
    let id = null, gone = false;
    const draw = () => { if (gone || !box.current || !window.turnstile) return; box.current.innerHTML = '';
      id = window.turnstile.render(box.current, { sitekey: siteKey, language: lang === 'zh' ? 'zh-cn' : lang, callback: (tok) => onChange({ kind: 'turnstile', token: tok }), 'expired-callback': () => onChange(null), 'error-callback': () => onChange(null) }); };
    if (window.turnstile) draw();
    else {
      let s = document.getElementById('cf-turnstile');
      if (!s) { s = document.createElement('script'); s.id = 'cf-turnstile'; s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true; document.head.appendChild(s); }
      s.addEventListener('load', draw);
    }
    return () => { gone = true; try { id != null && window.turnstile?.remove(id); } catch { /* gone */ } };
  }, [mode, siteKey, resetKey]); // eslint-disable-line
  if (mode === 'off') return null;
  if (mode === 'turnstile') return <div ref={box} className="hc-ts" />;
  const run = async () => {
    if (st === 'working' || st === 'ok') return;
    setSt('working');
    try {
      const c = await api('/auth/challenge');
      let n = 0; const t0 = Date.now();
      // solve in slices so the page stays responsive
      await new Promise((ok, bad) => { const step = () => { const end = Math.min(c.maxnumber, n + 4000); for (; n <= end; n++) if (sha256hex(c.salt + n) === c.challenge) return ok(); if (n > c.maxnumber) return bad(new Error('pow')); setTimeout(step, 0); }; step(); });
      if (Date.now() - t0 < 600) await new Promise((r) => setTimeout(r, 600 - (Date.now() - t0)));
      onChange({ kind: 'pow', payload: { algorithm: c.algorithm, salt: c.salt, challenge: c.challenge, number: n, signature: c.signature } }); setSt('ok');
    } catch { setSt('err'); onChange(null); }
  };
  return <button type="button" className={'hc ' + st} onClick={run} aria-pressed={st === 'ok'}>
    <span className="hc-box">{st === 'ok' ? '✓' : st === 'working' ? <span className="hc-spin" /> : ''}</span>
    <span>{st === 'ok' ? t('hc.ok') : st === 'working' ? t('hc.checking') : st === 'err' ? t('hc.retry') : t('hc.label')}</span>
  </button>;
}

const PNAME = { google: 'Google', apple: 'Apple', discord: 'Discord' };
export function SocialButtons({ providers, next }) {
  const { t, lang } = useT();
  if (!providers?.length) return null;
  return <div className="col gap" style={{ gap: 8 }}>
    <div className="or-line"><span>{t('auth.or')}</span></div>
    {providers.map((p) => <a key={p} className={'btn lg social ' + p} href={`/api/auth/oauth/${p}/start?lang=${lang}${next ? '&next=' + encodeURIComponent(next) : ''}`}>
      <span className="social-mark" aria-hidden="true">{PNAME[p][0]}</span>{t('auth.with', { p: PNAME[p] })}</a>)}
  </div>;
}
// show the result of a sign-in / linking round trip (?oauth_error= / ?linked=)
export function useOauthNotice() {
  const { t } = useT();
  useEffect(() => {
    const q = new URLSearchParams(location.search); const e = q.get('oauth_error'); const l = q.get('linked');
    if (e) toast(t('oa.err.' + e) !== 'oa.err.' + e ? t('oa.err.' + e) : t('oa.err.provider_error'), true);
    if (l && PNAME[l]) toast(t('oa.linked', { p: PNAME[l] }));
    if (e || l) history.replaceState(null, '', location.pathname);
  }, []); // eslint-disable-line
}

// ---------- Account page: sign-in methods ----------
export function LinkedAccounts({ onPasswordState }) {
  const { t, lang } = useT(); const onErr = useErr();
  const [d, setD] = useState(null);
  const load = () => api('/me/identities').then((x) => { setD(x); onPasswordState?.(x.has_password); }).catch(onErr);
  useEffect(() => { load(); }, []); // eslint-disable-line
  if (!d || (!d.available.length && !d.identities.length)) return null;
  const unlink = async (p) => { if (!confirm(t('oa.unlinkQ', { p: PNAME[p] }))) return; try { await del('/me/identities/' + p); load(); } catch (e) { onErr(e); } };
  const all = [...new Set([...d.available, ...d.identities.map((x) => x.provider)])];
  return <div className="card col gap-lg" style={{ maxWidth: 560, marginTop: 18 }}>
    <div><h2>{t('oa.title')}</h2><p className="muted small" style={{ margin: '4px 0 0' }}>{t('oa.sub')}</p></div>
    {all.map((p) => { const x = d.identities.find((i) => i.provider === p);
      return <div key={p} className="row between wrap" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 10 }}><span className={'social-mark ' + p}>{PNAME[p][0]}</span><div><b>{PNAME[p]}</b><div className="faint small">{x ? (x.email || t('oa.linkedNoEmail')) : t('oa.notLinked')}</div></div></div>
        {x ? <button className="btn sm ghost" onClick={() => unlink(p)}>{t('oa.unlink')}</button>
          : d.available.includes(p) && <a className="btn sm" href={`/api/auth/oauth/${p}/start?link=1&lang=${lang}`}>{t('oa.link')}</a>}
      </div>; })}
  </div>;
}

// ---------- admin: 登录与注册 ----------
const PageHead = ({ title, sub }) => <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div></div>;
export function AdminAuth() {
  const { t } = useT(); const onErr = useErr();
  const [d, setD] = useState(null); const [f, setF] = useState({});
  const load = () => api('/admin/auth').then((x) => { setD(x); setF({}); }).catch(onErr);
  useEffect(() => { load(); }, []); // eslint-disable-line
  if (!d) return <p className="muted">{t('common.loading')}</p>;
  const v = (k) => (f[k] !== undefined ? f[k] : d[k]);
  const set = (k, x) => setF({ ...f, [k]: x });
  const save = async () => { try { const x = await put('/admin/auth', f); setD(x); setF({}); toast(t('common.saved')); } catch (e) { onErr(e); } };
  const txt = (k, ph) => <input className="input" value={v(k) || ''} placeholder={ph} onChange={(e) => set(k, e.target.value)} />;
  const sec = (k, multi) => multi ? <textarea className="input mono" rows={4} value={f[k] || ''} placeholder={d[k + '_set'] ? t('adm.oa.secretSet') : '-----BEGIN PRIVATE KEY-----'} onChange={(e) => set(k, e.target.value)} />
    : <input className="input" type="password" autoComplete="new-password" value={f[k] || ''} placeholder={d[k + '_set'] ? t('adm.oa.secretSet') : ''} onChange={(e) => set(k, e.target.value)} />;
  const copy = (s) => { navigator.clipboard?.writeText(s); toast(t('common.copied') !== 'common.copied' ? t('common.copied') : '✓'); };
  const prov = (p, extra) => <div className="card col gap" key={p}>
    <div className="row between wrap"><div className="row" style={{ gap: 10 }}><span className={'social-mark ' + p}>{PNAME[p][0]}</span><h2 style={{ margin: 0 }}>{PNAME[p]}</h2>
      {d.active.includes(p) ? <span className="badge ok">{t('adm.oa.on')}</span> : <span className="badge">{t('adm.oa.off')}</span>}<span className="faint small">{t('adm.oa.users', { n: d.stats[p] })}</span></div>
      <Switch on={v(`oauth_${p}_enabled`) === '1' || v(`oauth_${p}_enabled`) === true} onChange={(x) => set(`oauth_${p}_enabled`, x ? '1' : '0')} label={PNAME[p]} /></div>
    <Field label={t('adm.oa.redirect')} hint={t('adm.oa.redirectH.' + p)}><div className="row" style={{ gap: 6 }}><input className="input mono" readOnly value={d.redirect[p]} /><button type="button" className="btn sm" onClick={() => copy(d.redirect[p])}>{t('adm.oa.copy')}</button></div></Field>
    {extra}
  </div>;
  return <div className="col gap-lg">
    <PageHead title={t('adm.nav.auth')} sub={t('adm.oa.sub')} />
    <div className="card col gap">
      <div className="card-head"><div><h2>{t('adm.hc.title')}</h2><p className="muted small">{t('adm.hc.sub')}</p></div></div>
      <div className="grid g2">
        <Field label={t('adm.hc.mode')} hint={d.captcha_active !== v('captcha_mode') && v('captcha_mode') === 'turnstile' ? t('adm.hc.tsMissing') : ''}>
          <div className="seg wrap">{['builtin', 'turnstile', 'off'].map((m) => <button key={m} type="button" className={v('captcha_mode') === m ? 'on' : ''} onClick={() => set('captcha_mode', m)}>{t('adm.hc.m.' + m)}</button>)}</div></Field>
        <Field label={t('adm.hc.login')}><div className="seg wrap">{['fail', 'always', 'never'].map((m) => <button key={m} type="button" className={v('captcha_login') === m ? 'on' : ''} onClick={() => set('captcha_login', m)}>{t('adm.hc.l.' + m)}</button>)}</div></Field>
      </div>
      {v('captcha_mode') === 'turnstile' && <div className="grid g2">
        <Field label="Turnstile Site Key">{txt('turnstile_site_key', '0x4AAAAAAA…')}</Field>
        <Field label="Turnstile Secret Key">{sec('turnstile_secret')}</Field></div>}
      <p className="faint small" style={{ margin: 0 }}>{t('adm.hc.note')}</p>
      <Field label={t('adm.oa.register')}><Switch on={v('register_open') === '1' || v('register_open') === true} onChange={(x) => set('register_open', x ? '1' : '0')} label={t('adm.oa.register')} /></Field>
    </div>
    <div className="notice small" style={{ display: 'block' }}>{t('adm.oa.policy')}</div>
    {prov('google', <div className="grid g2"><Field label="Client ID">{txt('oauth_google_client_id', '….apps.googleusercontent.com')}</Field><Field label="Client Secret">{sec('oauth_google_secret')}</Field></div>)}
    {prov('apple', <><div className="grid g2"><Field label={t('adm.oa.appleSid')} hint="com.example.web">{txt('oauth_apple_client_id')}</Field><Field label="Team ID">{txt('oauth_apple_team_id')}</Field>
      <Field label="Key ID">{txt('oauth_apple_key_id')}</Field></div><Field label={t('adm.oa.appleKey')} hint={t('adm.oa.appleKeyH')}>{sec('oauth_apple_private_key', true)}</Field></>)}
    {prov('discord', <div className="grid g2"><Field label="Client ID">{txt('oauth_discord_client_id')}</Field><Field label="Client Secret">{sec('oauth_discord_secret')}</Field></div>)}
    <div className="row end"><button className="btn primary" disabled={!Object.keys(f).length} onClick={save}>{t('common.save')}</button></div>
  </div>;
}
