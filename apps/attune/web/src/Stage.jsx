import React, { useEffect, useRef, useState } from 'react';
import { useT } from './lib.jsx';

const SPEECH_LANG = { zh: 'zh-CN', en: 'en-US', ms: 'ms-MY', id: 'id-ID', vi: 'vi-VN', th: 'th-TH', ja: 'ja-JP', ko: 'ko-KR', es: 'es-ES', fr: 'fr-FR' };

// Renders the digital human: idle loop + action clips + voice + subtitles. Shared by studio preview, OBS page and watch page.
// Output-window options: fill (size to parent canvas), fit = cover | contain, plain (no gradient: page background shows), showSub
export default function Stage({ roomId, role = 'stage', bare = false, onEvent, wsRef: outerWs, requireTap = true, showLabel = true, fill = false, fit = 'cover', plain = false, showSub = true }) {
  const { t } = useT();
  const [info, setInfo] = useState(null);
  const [sub, setSub] = useState(null);
  const [speaking, setSpeaking] = useState(false);
  const [unlocked, setUnlocked] = useState(!requireTap);
  const [connected, setConnected] = useState(false);
  const [music, setMusic] = useState(null);
  const idleRef = useRef(null), actRef = useRef(null);
  const st = useRef({ queue: [], playing: false, audio: null, idleIdx: 0, info: null, ws: null, acting: false });
  const onEventRef = useRef(onEvent); onEventRef.current = onEvent;

  useEffect(() => {
    let ws, closed = false, retry;
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/ws?room=${encodeURIComponent(roomId)}&role=${role}`);
      st.current.ws = ws; if (outerWs) outerWs.current = ws;
      ws.onopen = () => setConnected(true);
      ws.onclose = () => { setConnected(false); if (!closed) retry = setTimeout(connect, 2000); };
      ws.onmessage = (m) => {
        const msg = JSON.parse(m.data);
        onEventRef.current && onEventRef.current(msg);
        if (msg.type === 'stage') { st.current.info = msg; setInfo(msg); }
        else if (msg.type === 'say' || msg.type === 'end' || msg.type === 'music') { st.current.queue.push(msg); pump(); }
        else if (msg.type === 'interrupt') interrupt();
        else if (msg.type === 'action' && !st.current.acting) playAction(msg.clip);
      };
    };
    connect();
    return () => { closed = true; clearTimeout(retry); ws && ws.close(); interrupt(); };
  }, [roomId, role]); // eslint-disable-line

  const send = (o) => { try { st.current.ws.send(JSON.stringify(o)); } catch {} };
  function interrupt() {
    const s = st.current; s.queue = [];
    if (s.audio) { s.audio.pause(); s.audio = null; }
    if (s.music) { s.music.pause(); s.music = null; } setMusic(null);
    try { window.speechSynthesis.cancel(); } catch {}
    s.playing = false; setSub(null); setSpeaking(false);
  }
  // clip = url string or { url, audio } — audio=true plays the clip's own soundtrack (原声), e.g. a dance
  function playAction(clip) {
    const v = actRef.current; if (!v || !clip) return;
    const url = typeof clip === 'string' ? clip : clip.url;
    st.current.acting = true;
    v.muted = !(typeof clip === 'object' && clip.audio && unlockedRef.current);
    v.src = url; v.style.opacity = 1; v.currentTime = 0;
    v.play().catch(() => {});
    v.onended = () => { v.style.opacity = 0; st.current.acting = false; };
  }
  function speak(item) {
    return new Promise((resolve) => {
      const s = st.current;
      const est = 1200 + item.text.length * 220;
      const guard = setTimeout(resolve, est + 4000);
      const done = () => { clearTimeout(guard); resolve(); };
      if (!unlockedRef.current) return setTimeout(done, Math.min(est, 6000));
      if (item.audio) {
        const a = new Audio(item.audio); s.audio = a;
        a.onended = done; a.onerror = done; a.play().catch(done);
        return;
      }
      try {
        const u = new SpeechSynthesisUtterance(item.text);
        const lang = SPEECH_LANG[item.lang] || 'zh-CN';
        u.lang = lang; u.rate = Number(s.info?.speed) || 1;
        const voices = window.speechSynthesis.getVoices();
        u.voice = voices.find((v) => s.info?.voice && v.name === s.info.voice) || voices.find((v) => v.lang === lang) || voices.find((v) => v.lang.startsWith(lang.slice(0, 2))) || null;
        u.onend = done; u.onerror = done;
        window.speechSynthesis.speak(u);
      } catch { done(); }
    });
  }
  function playMusic(item) {
    return new Promise((resolve) => {
      if (!unlockedRef.current) return setTimeout(resolve, 3000);
      const a = new Audio(item.url); st.current.music = a;
      a.onended = resolve; a.onerror = resolve; a.play().catch(resolve);
    });
  }
  async function pump() {
    const s = st.current;
    if (s.playing) return;
    s.playing = true;
    while (s.queue.length) {
      const item = s.queue.shift();
      if (item.type === 'end') { send({ type: 'done', uid: item.uid }); continue; }
      if (item.type === 'music') { setSub(null); setSpeaking(false); setMusic(item.name); if (item.clip) playAction(item.clip); await playMusic(item); setMusic(null); if (!s.playing) return; continue; }
      setSub({ text: item.text, cite: item.cite }); setSpeaking(true);
      if (item.clip) playAction(item.clip);
      await speak(item);
      if (!s.playing) return; // interrupted
    }
    s.playing = false; setSpeaking(false);
    setTimeout(() => { if (!st.current.playing) setSub(null); }, 1200);
  }
  const unlockedRef = useRef(unlocked); unlockedRef.current = unlocked;

  // idle loop: cycle through idle clips
  const idle = info?.idle || [];
  const nextIdle = () => { const v = idleRef.current; if (!v || idle.length < 2) return; st.current.idleIdx = (st.current.idleIdx + 1) % idle.length; v.src = idle[st.current.idleIdx]; v.play().catch(() => {}); };

  return (
    <div className={'stage' + (bare ? ' bare' : '') + (fill ? ' fill' : '') + (fit === 'contain' ? ' contain' : '') + (plain ? ' plain' : '') + (speaking ? ' speaking' : '')}>
      {idle.length > 0 ? <video ref={idleRef} className="layer" src={idle[0]} autoPlay muted playsInline loop={idle.length < 2} onEnded={nextIdle} />
        : info?.primary ? <img className="still" src={info.primary} alt="" /> : <div className="placeholder">{info ? t('stage.noImage') : t('common.loading')}</div>}
      <video ref={actRef} className="layer" muted playsInline style={{ opacity: 0 }} />
      {showLabel && <div className="ai-label">{t('stage.aiLabel')}</div>}
      {info?.live && <div className="live-tag"><span className="badge live">LIVE</span></div>}
      {!info?.live && info && !bare && <div className="live-tag"><span className="badge">{t('stage.offline')}</span></div>}
      {music && <div className="music-tag">♪ {music}</div>}
      {showSub && sub && <div className="sub"><span>{sub.text}</span>{sub.cite && <span className="cite">{t('stage.source')}: {sub.cite}</span>}</div>}
      {!unlocked && <div className="tap" onClick={() => { setUnlocked(true); try { window.speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch {} }}>
        <div style={{ textAlign: 'center' }}><div style={{ fontSize: 40 }}>🔊</div><div style={{ marginTop: 8, fontWeight: 600 }}>{t('stage.tapSound')}</div></div></div>}
      {!connected && info && <div className="ai-label" style={{ top: 'auto', bottom: 14 }}>{t('stage.reconnecting')}</div>}
    </div>
  );
}
