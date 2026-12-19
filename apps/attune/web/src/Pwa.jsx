import React, { useState } from 'react';
import { useT, usePwa, useOnline, toast } from './lib.jsx';
import { useNavigate } from 'react-router-dom';

export function registerSW() {
  if (!('serviceWorker' in navigator) || window.top !== window.self) return; // not inside the embedded CS widget
  if (location.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(location.hostname)) return;
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

// Account page: install button + per-device instructions
export function InstallCard() {
  const { t } = useT();
  const pwa = usePwa();
  return <div className="card col gap-lg" id="install" style={{ maxWidth: 560, marginTop: 18 }}>
    <div className="row" style={{ gap: 14 }}>
      <img src="/brand/attune-app-icon-192.png" alt="" width={52} height={52} style={{ borderRadius: 12, flex: 'none' }} />
      <div><h2>{t('pwa.title')}</h2><p className="muted small" style={{ marginTop: 4 }}>{t('pwa.desc')}</p></div>
    </div>
    {pwa.standalone ? <div className="notice small">{t('pwa.running')}</div>
      : pwa.canPrompt ? <div><button className="btn primary" onClick={async () => { if (await pwa.prompt()) toast(t('pwa.done')); }}>{t('pwa.btn')}</button></div>
      : pwa.installed ? <div className="notice small">{t('pwa.done')}</div> : null}
    <ul className="muted small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
      <li style={pwa.ios ? { color: 'var(--ink)', fontWeight: 600 } : undefined}>{t('pwa.ios')}</li>
      <li>{t('pwa.android')}</li>
      <li>{t('pwa.desktop')}</li>
    </ul>
    <p className="faint small" style={{ margin: 0 }}>{t('pwa.note')}</p>
  </div>;
}

// Sidebar entry (desktop) — only when the browser can install or on iOS Safari
export function InstallNav() {
  const { t } = useT(); const pwa = usePwa(); const nav = useNavigate();
  if (pwa.standalone || (!pwa.canPrompt && !pwa.ios)) return null;
  return <button className="nav" style={{ border: 0, background: 'none', width: '100%', textAlign: 'left', cursor: 'pointer' }}
    onClick={async () => { if (!(pwa.canPrompt && await pwa.prompt())) nav('/app/account#install'); }}>
    <span aria-hidden="true" style={{ width: 18, textAlign: 'center' }}>⤓</span>{t('pwa.install')}</button>;
}

// Mobile banner shown once until dismissed
export function InstallBanner() {
  const { t } = useT(); const pwa = usePwa(); const nav = useNavigate();
  const [hidden, setHidden] = useState(() => localStorage.getItem('pwa_banner_off') === '1');
  if (hidden || pwa.standalone || pwa.installed || (!pwa.canPrompt && !pwa.ios)) return null;
  const close = () => { localStorage.setItem('pwa_banner_off', '1'); setHidden(true); };
  return <div className="notice small pwa-banner">
    <img src="/brand/attune-app-icon-192.png" alt="" width={32} height={32} style={{ borderRadius: 8, flex: 'none' }} />
    <div className="grow">{pwa.canPrompt ? t('pwa.bannerAndroid') : t('pwa.ios')}</div>
    {pwa.canPrompt && <button className="btn sm primary" onClick={async () => { if (await pwa.prompt()) close(); }}>{t('pwa.btn')}</button>}
    {!pwa.canPrompt && <button className="btn sm" onClick={() => nav('/app/account#install')}>{t('pwa.how')}</button>}
    <button className="btn sm ghost" aria-label="close" onClick={close}>✕</button>
  </div>;
}

export function OfflineBar() {
  const { t } = useT(); const on = useOnline();
  return on ? null : <div className="notice small" role="status" style={{ marginBottom: 16, borderColor: 'var(--err, #c0392b)' }}>{t('pwa.offline')}</div>;
}
