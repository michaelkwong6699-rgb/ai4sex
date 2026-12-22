import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { LANGS } from './i18n/langs.js';
import { hasLang, dictOf, loadLang } from './i18n/load.js';

// ---------- API ----------
// Upload limit (admin setting, from /me): one upload — and one reference set — must stay under it
let uploadLimitMB = 60;
export const setUploadLimit = (mb) => { if (Number(mb) > 0) uploadLimitMB = Number(mb); };
export const getUploadLimitMB = () => uploadLimitMB;
export const MB = 1024 * 1024;
export const fmtMB = (bytes) => { const n = bytes / MB; return !n ? '0' : n > 0 && n < 0.1 ? '0.1' : n.toFixed(n >= 100 ? 0 : 1); };
export const isVideoFile = (f) => /^video\//.test(f?.type || '') || /\.(mp4|mov|m4v|webm)$/i.test(f?.name || f?.file || f?.url || '');
export const REF_ACCEPT = 'image/*,video/mp4,video/quicktime,video/webm';
export const MAX_REFS = 9;
const tooLargeErr = () => { const e = new Error('upload_too_large'); e.code = 'upload_too_large'; e.data = { limit_mb: uploadLimitMB }; return e; };
// check a reference-set upload before sending: count and total size (files already in the set count too)
export function checkRefs(files, have = [], max = MAX_REFS) {
  const list = [...files];
  if (have.length + list.length > max) { const e = new Error('refs_limit'); e.code = 'refs_limit'; e.data = { max }; return e; }
  const used = have.reduce((n, x) => n + (x.size || 0), 0) + list.reduce((n, f) => n + f.size, 0);
  return used > uploadLimitMB * MB ? tooLargeErr() : null;
}

export async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin' };
  if (opts.form && !opts.skipLimit) { let n = 0; for (const [, v] of opts.form.entries()) if (v instanceof Blob) n += v.size; if (n > uploadLimitMB * MB) throw tooLargeErr(); }
  if (opts.form) init.body = opts.form;
  else if (opts.body !== undefined || init.method !== 'GET') { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body || {}); }
  const res = await fetch('/api' + path, init);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) { const e = new Error((data && data.error) || 'HTTP ' + res.status); e.status = res.status; e.code = data && data.error; e.data = typeof data === 'object' ? data : null; throw e; }
  return data;
}
export const post = (p, body) => api(p, { method: 'POST', body });
export const put = (p, body) => api(p, { method: 'PUT', body });
export const del = (p) => api(p, { method: 'DELETE' });

// ---------- i18n ----------
const I18n = createContext(null);
export const detectLang = () => {
  const saved = localStorage.getItem('lang');
  if (saved && hasLang(saved)) return saved;
  const n = (navigator.language || 'zh').toLowerCase();
  if (n.startsWith('zh')) return 'zh';
  const two = n.slice(0, 2);
  return hasLang(two) ? two : n.startsWith('in') ? 'id' : 'en';
};
export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(detectLang);
  const setLang = useCallback((l) => { localStorage.setItem('lang', l); loadLang(l).then(() => setLangState(l)).catch(() => toast('Network error', true)); api('/me', { method: 'PUT', body: { lang: l } }).catch(() => {}); }, []);
  useEffect(() => {
    document.documentElement.lang = lang; document.title = dictOf(lang)['brand.full'] || '知音 Attune';
    // installed-app name follows the UI language (知音 / Attune / アチューン / 어튠)
    const m = document.querySelector('link[rel="manifest"]'); if (m) m.href = '/manifest.webmanifest?lang=' + lang;
    const a = document.querySelector('meta[name="apple-mobile-web-app-title"]'); if (a) a.content = dictOf(lang)['brand.name'] || '知音';
  }, [lang]);
  const t = useCallback((key, vars) => {
    let s = dictOf(lang)[key] ?? key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
    return s;
  }, [lang]);
  return <I18n.Provider value={{ lang, setLang, t }}>{children}</I18n.Provider>;
}
export const useT = () => useContext(I18n);
export function LangSelect({ className = 'lang-select' }) {
  const { lang, setLang } = useT();
  return <select className={className} value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language">
    {LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
  </select>;
}

// ---------- session ----------
const Session = createContext(null);
export function SessionProvider({ children }) {
  const [me, setMe] = useState(undefined);
  // a network failure (offline, server restarting) is not a logout: keep the current state and retry when back online
  // the last good /me is kept so the installed app still opens its shell offline
  const refresh = useCallback(() => api('/me').then((m) => { setMe(m); setUploadLimit(m.upload_max_mb); try { localStorage.setItem('me_cache', JSON.stringify(m)); } catch {} })
    .catch((e) => {
      if (e.status) { localStorage.removeItem('me_cache'); return setMe(null); }
      setMe((cur) => { if (cur !== undefined) return cur; try { return JSON.parse(localStorage.getItem('me_cache')) || undefined; } catch { return undefined; } });
    }), []);
  useEffect(() => { refresh(); window.addEventListener('online', refresh); return () => window.removeEventListener('online', refresh); }, [refresh]);
  return <Session.Provider value={{ me, refresh, setMe }}>{children}</Session.Provider>;
}
export const useSession = () => useContext(Session);

// ---------- toast ----------
let pending = null; // a toast raised before <Toaster> mounted (e.g. on the first render after a redirect)
let pushToast = (x) => { pending = x; };
export const toast = (msg, err) => pushToast({ msg, err, id: Math.random() });
export function Toaster() {
  const [t, setT] = useState(null);
  useEffect(() => { pushToast = (x) => { setT(x); setTimeout(() => setT((c) => (c && c.id === x.id ? null : c)), x.err ? 4000 : 2600); }; if (pending) { pushToast(pending); pending = null; } }, []);
  return t ? <div className={'toast' + (t.err ? ' err' : '')} role="status">{t.msg}</div> : null;
}
export function useErr() {
  const { t } = useT();
  return (e) => { const k = 'err.' + (e.code || 'generic'); const vars = { max: MAX_REFS, limit_mb: uploadLimitMB, ...(e.data || {}) }; toast(t(k, vars) !== k ? t(k, vars) : (e.message || t('err.generic')), true); };
}

// ---------- hooks ----------
export function useLoad(fn, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const reload = useCallback(() => fn().then((d) => { setData(d); setError(null); }).catch(setError), deps); // eslint-disable-line
  useEffect(() => { reload(); }, [reload]);
  return [data, reload, setData, error];
}

// ---------- UI atoms ----------
export const Switch = ({ on, onChange, label }) => <button type="button" role="switch" aria-checked={!!on} aria-label={label} className={'switch' + (on ? ' on' : '')} onClick={() => onChange(!on)} />;
export const Field = ({ label, hint, children }) => <div className="field">{label && <label>{label}</label>}{children}{hint && <div className="hint">{hint}</div>}</div>;
export function Modal({ title, onClose, children, wide, footer }) {
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-modal="true">
      <div className="card-head"><h2>{title}</h2><button className="btn ghost sm" onClick={onClose} aria-label="close">✕</button></div>
      <div className="col gap-lg">{children}</div>
      {footer && <div className="row end" style={{ marginTop: 22 }}>{footer}</div>}
    </div>
  </div>;
}
export function Drawer({ title, onClose, children }) {
  return <><div className="drawer-bg" onClick={onClose} /><div className="drawer" role="dialog"><div className="card-head"><h2>{title}</h2><button className="btn ghost sm" onClick={onClose} aria-label="close">✕</button></div>{children}</div></>;
}
export const fmtTime = (ts) => (ts ? new Date(ts).toLocaleString() : '—');
export const fmtNum = (n, d = 0) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
export const copy = (text, t) => { navigator.clipboard?.writeText(text); toast(t ? t('common.copied') : 'Copied'); };

const P = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  user: 'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm-8 9c.8-4 4-6.5 8-6.5s7.2 2.5 8 6.5',
  book: 'M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5zm0 15A1.5 1.5 0 0 0 5.5 21H20v-3',
  live: 'M12 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM8.5 8.5a5 5 0 0 0 0 7m7-7a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8m12.8-12.8a9 9 0 0 1 0 12.8',
  chat: 'M4 5h16v11H8l-4 4z',
  wallet: 'M3 7h18v13H3zM3 7l3-4h12l3 4m-5 7h2',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm8.5-3a8.5 8.5 0 0 0-.1-1.3l2-1.6-2-3.4-2.4 1a8.5 8.5 0 0 0-2.2-1.3L15.4 3h-3.8l-.4 2.4A8.5 8.5 0 0 0 9 6.7l-2.4-1-2 3.4 2 1.6a8.5 8.5 0 0 0 0 2.6l-2 1.6 2 3.4 2.4-1a8.5 8.5 0 0 0 2.2 1.3l.4 2.4h3.8l.4-2.4a8.5 8.5 0 0 0 2.2-1.3l2.4 1 2-3.4-2-1.6c.1-.4.1-.9.1-1.3z',
  chart: 'M4 20V10m6 10V4m6 16v-7m4 7H2',
  disk: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  plug: 'M9 2v6m6-6v6M6 8h12v4a6 6 0 0 1-12 0zm6 10v4',
  users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 10c.6-3.8 3.4-6 7-6s6.4 2.2 7 6m1-10a3.5 3.5 0 0 0 0-7m2.5 17c-.3-2.4-1.5-4.2-3.3-5.2',
  money: 'M3 6h18v12H3zm9 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l2 2H4zm4 4h4',
  gift: 'M3 9h18v4H3zm2 4h14v8H5zm7-4v12M7.5 9a2.5 2.5 0 1 1 4.5-1.5V9m0 0V7.5A2.5 2.5 0 1 1 16.5 9',
  shield: 'M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4m-4-4h11',
  plus: 'M12 5v14M5 12h14', actor: 'M4 5h16v14H4zM9 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm-3 5c.6-1.8 1.8-3 3-3s2.4 1.2 3 3M14 9h4M14 12h4M14 15h3', set: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5', grid: 'M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z', film: 'M4 4h16v16H4zM8 4v16m8-16v16M4 8h4m-4 4h4m-4 4h4m8-8h4m-4 4h4m-4 4h4', card: 'M3 6h18v12H3zm0 4h18M7 15h4', tag: 'M3 12V3h9l9 9-9 9zM7.5 7.5h.01', spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z', music: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm11-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0z', play: 'M7 4v16l13-8z', stop: 'M6 6h12v12H6z', ext: 'M14 4h6v6m0-6L10 14M18 14v6H4V6h6',
};
export const Icon = ({ name, size = 18 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[name]} /></svg>;

// ---------- PWA (install to home screen / desktop) ----------
let deferredPrompt = null;
const pwaListeners = new Set();
const pwaEmit = () => pwaListeners.forEach((f) => f());
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; pwaEmit(); });
  window.addEventListener('appinstalled', () => { deferredPrompt = null; localStorage.setItem('pwa_installed', '1'); pwaEmit(); });
}
export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export function usePwa() {
  const [, force] = useState(0);
  useEffect(() => { const f = () => force((n) => n + 1); pwaListeners.add(f); return () => pwaListeners.delete(f); }, []);
  const standalone = isStandalone();
  return {
    standalone, ios: isIOS(), canPrompt: !!deferredPrompt && !standalone,
    installed: standalone || localStorage.getItem('pwa_installed') === '1',
    prompt: async () => { if (!deferredPrompt) return false; deferredPrompt.prompt(); const r = await deferredPrompt.userChoice.catch(() => null); deferredPrompt = null; pwaEmit(); return r?.outcome === 'accepted'; },
  };
}
export function useOnline() {
  const [on, setOn] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => { const u = () => setOn(true), d = () => setOn(false); window.addEventListener('online', u); window.addEventListener('offline', d); return () => { window.removeEventListener('online', u); window.removeEventListener('offline', d); }; }, []);
  return on;
}

// Compact line under a reference picker: "Images, GIFs or videos · 3/9 · 12.4 / 60 MB" (red when over)
export function RefQuota({ items = [], max = MAX_REFS, note }) {
  const { t } = useT();
  const used = items.reduce((n, x) => n + (x.size || 0), 0), over = used > uploadLimitMB * MB || items.length > max;
  return <p className={'ref-quota small' + (over ? ' over' : '')}>{t('up.types')} · {t('up.quota', { count: items.length, max, used: fmtMB(used), limit: uploadLimitMB })}{note && <><br />{note}</>}</p>;
}
// a reference file preview: <video> for clips, <img> for images / GIFs
export const RefMedia = ({ src, video }) => (video ? <video src={src} muted loop autoPlay playsInline preload="metadata" /> : <img src={src} alt="" />);

// Liability notice shown wherever users upload material or generate content (red, bold, in the UI language)
export function Disclaimer() { const { t } = useT(); return <p className="disclaimer" role="note">{t('common.disclaimer')}</p>; }
