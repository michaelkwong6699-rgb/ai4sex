import React, { useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api, post, useT, useSession, LangSelect } from '../lib.jsx';
import Stage from '../Stage.jsx';

// Viewer page on the customer's own site: stage + chat + gifts
export function Watch() {
  const { t } = useT();
  const { id } = useParams();
  const { me } = useSession();
  const wsRef = useRef(null);
  const [msgs, setMsgs] = useState([]);
  const [name, setName] = useState(() => localStorage.getItem('nick') || '');
  const [joined, setJoined] = useState(false);
  const [text, setText] = useState('');
  const [gifts, setGifts] = useState([]);
  const [bal, setBal] = useState(null);
  const chatRef = useRef(null);
  useEffect(() => { api('/gifts').then(setGifts).catch(() => {}); }, []);
  useEffect(() => { if (me) { setBal(me.balance); if (!name) setName(me.user.name); } }, [me]); // eslint-disable-line
  useEffect(() => { chatRef.current && (chatRef.current.scrollTop = chatRef.current.scrollHeight); }, [msgs]);
  const onEvent = (m) => {
    if (m.type === 'chat') setMsgs((x) => [...x.slice(-150), m.kind === 'enter' ? { sys: true, text: t('watch.joined', { name: m.name }) } : m.kind === 'gift' ? { sys: true, text: `🎁 ${m.name} · ${m.text}` } : { name: m.name, text: m.text }]);
    if (m.type === 'say' && m.first !== undefined) setMsgs((x) => [...x.slice(-150), { host: true, name: '🎙', text: m.text }]);
  };
  const join = () => { if (!name.trim()) return; localStorage.setItem('nick', name.trim()); wsRef.current?.send(JSON.stringify({ type: 'hello', name: name.trim() })); setJoined(true); };
  const send = () => { if (!text.trim()) return; wsRef.current?.send(JSON.stringify({ type: 'comment', text })); setText(''); };
  const gift = async (g) => {
    if (!me) return setMsgs((x) => [...x, { sys: true, text: t('watch.loginToGift') }]);
    try { const r = await post(`/public/rooms/${id}/gift`, { gift_id: g.id }); setBal(r.balance); } catch (e) { setMsgs((x) => [...x, { sys: true, text: t('err.' + (e.code || 'generic')) }]); }
  };
  return <div className="watch">
    <div className="stage-wrap"><Stage roomId={id} role="viewer" onEvent={onEvent} wsRef={wsRef} /></div>
    <aside>
      <div className="row between" style={{ padding: '14px 16px', borderBottom: '1px solid #222228' }}><b>{t('watch.chat')}</b><LangSelect className="lang-select" /></div>
      <div className="chat" ref={chatRef}>
        <div className="m sys">{t('watch.rules')}</div>
        {msgs.map((m, i) => <div key={i} className={'m' + (m.sys ? ' sys' : '') + (m.host ? ' host' : '')}>{m.name && <b>{m.name}</b>}{m.text}</div>)}
      </div>
      <div className="bar-in">
        {!joined ? <div className="row"><input className="input grow" placeholder={t('watch.nick')} value={name} maxLength={30} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && join()} />
          <button className="btn gold" onClick={join}>{t('watch.join')}</button></div>
          : <div className="row"><input className="input grow" placeholder={t('watch.say')} value={text} maxLength={200} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} />
            <button className="btn gold" onClick={send}>{t('watch.send')}</button></div>}
        {gifts.length > 0 && <div className="gifts">{gifts.map((g) => <button key={g.id} onClick={() => gift(g)} title={g.name}>{g.emoji}<div style={{ opacity: .6 }}>{g.credits}</div></button>)}</div>}
        <div className="row between small" style={{ color: 'rgba(255,255,255,.45)' }}>{me ? <span>{t('watch.balance', { n: bal ?? me.balance })}{me.bridge && <> · <a href={me.bridge.wallet} style={{ color: '#d9bf8f' }}>{t('ai4sex.wallet')}</a></>}</span> : <Link to={'/login?next=' + encodeURIComponent('/live/' + id)} style={{ color: '#d9bf8f' }}>{t('watch.loginToGift')}</Link>}<span>{t('stage.aiLabel')}</span></div>
      </div>
    </aside>
  </div>;
}

// Customer-service chat (opened inside the embeddable widget iframe)
export function CsChat() {
  const { t, lang } = useT();
  const { id } = useParams();
  const [w, setW] = useState(null);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState(false);
  const bodyRef = useRef(null);
  const visitor = useRef(localStorage.getItem('cs_visitor') || (() => { const v = Math.random().toString(36).slice(2); localStorage.setItem('cs_visitor', v); return v; })());
  useEffect(() => { api('/public/widgets/' + id).then((x) => { setW(x); setMsgs([{ bot: true, text: t('cs.hello', { name: x.character }) }]); }).catch(() => setW(false)); }, [id]); // eslint-disable-line
  useEffect(() => { bodyRef.current && (bodyRef.current.scrollTop = bodyRef.current.scrollHeight); }, [msgs, busy]);
  const speak = (s) => { try { const u = new SpeechSynthesisUtterance(s.text); u.lang = ({ zh: 'zh-CN', en: 'en-US', ms: 'ms-MY', id: 'id-ID', vi: 'vi-VN', th: 'th-TH', ja: 'ja-JP', ko: 'ko-KR', es: 'es-ES', fr: 'fr-FR' })[s.lang] || 'zh-CN'; speechSynthesis.speak(u); } catch {} };
  const send = async () => {
    const q = text.trim(); if (!q || busy) return;
    setText(''); setMsgs((m) => [...m, { me: true, text: q }]); setBusy(true);
    try {
      const r = await post(`/public/widgets/${id}/message`, { text: q, visitor: visitor.current, lang: 'auto', voice });
      setMsgs((m) => [...m, { bot: true, text: r.sentences.map((s) => s.text).join(/[\u3040-\u9fff\uac00-\ud7af]/.test(r.sentences[0]?.text || '') ? '' : ' '), cite: r.sentences.map((s) => s.cite).find(Boolean) }]);
      if (voice) for (const s of r.sentences) { if (s.audio) await new Promise((res) => { const a = new Audio(s.audio); a.onended = res; a.onerror = res; a.play().catch(res); }); else speak({ ...s, lang: r.lang }); }
    } catch (e) { setMsgs((m) => [...m, { bot: true, text: t('err.' + (e.code || 'generic')) }]); } finally { setBusy(false); }
  };
  if (w === false) return <div className="cs"><div className="cs-body"><p className="muted">{t('cs.notFound')}</p></div></div>;
  if (!w) return null;
  return <div className="cs">
    <div className="cs-head">
      <div className="avatar">{w.image ? <img src={w.image} alt="" /> : (w.character || '?').slice(0, 1)}</div>
      <div className="grow"><b>{w.character}</b><div className="small muted"><span className="dot ok" /> {t('cs.online')} · {t('stage.aiLabel')}</div></div>
      <button className={'btn sm' + (voice ? ' primary' : '')} onClick={() => setVoice(!voice)} title={t('cs.voice')}>🔊</button>
    </div>
    <div className="cs-body" ref={bodyRef}>
      {msgs.map((m, i) => <div key={i} className={'msg ' + (m.me ? 'me' : 'bot')}>{m.text}{m.cite && <span className="cite">{t('stage.source')}: {m.cite}</span>}</div>)}
      {busy && <div className="msg bot typing"><span /><span /><span /></div>}
    </div>
    <div className="cs-foot"><input className="input grow" value={text} placeholder={t('cs.placeholder')} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} />
      <button className="btn primary" disabled={busy || !text.trim()} onClick={send}>{t('watch.send')}</button></div>
  </div>;
}
