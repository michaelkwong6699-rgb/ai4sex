import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { post, del, useT, useErr, toast, copy, fmtTime, Switch } from '../lib.jsx';
import Stage from '../Stage.jsx';

// Output window presets: [width, height] in pixels of the captured picture
export const OUT_PRESETS = { v1080: [1080, 1920], v720: [720, 1280], h1080: [1920, 1080], h720: [1280, 720], s1080: [1080, 1080], auto: null };
const BGS = ['dark', 'black', 'green', 'blue', 'transparent'];

export function parseOutOpts(search) {
  const q = new URLSearchParams(search);
  const m = /^(\d{3,4})x(\d{3,4})$/.exec(q.get('size') || '');
  const clamp = (n) => Math.max(240, Math.min(3840, Number(n)));
  return {
    size: m ? [clamp(m[1]), clamp(m[2])] : null,
    bg: BGS.includes(q.get('bg')) ? q.get('bg') : 'dark',
    fit: q.get('fit') === 'contain' ? 'contain' : 'cover',
    sub: q.get('sub') !== '0', chat: q.get('chat') === '1', autoplay: q.get('autoplay') === '1',
  };
}
export function outUrl(id, o, autoplay) {
  const q = new URLSearchParams();
  const size = OUT_PRESETS[o.preset];
  if (size) q.set('size', size.join('x'));
  if (o.bg !== 'dark') q.set('bg', o.bg);
  if (o.fit === 'contain') q.set('fit', 'contain');
  if (!o.sub) q.set('sub', '0');
  if (o.chat) q.set('chat', '1');
  if (autoplay) q.set('autoplay', '1');
  const s = q.toString();
  return `${location.origin}/stage/${id}${s ? '?' + s : ''}`;
}

// Recent platform/site comments drawn over the picture (read-only viewer connection)
function ChatOverlay({ roomId }) {
  const { t } = useT();
  const [items, setItems] = useState([]);
  useEffect(() => {
    let ws, closed = false, retry, n = 0;
    const connect = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?room=${encodeURIComponent(roomId)}&role=viewer`);
      ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.type === 'chat') setItems((x) => [...x.slice(-5), { id: ++n, ts: Date.now(), ...m }]); };
      ws.onclose = () => { if (!closed) retry = setTimeout(connect, 2000); };
    };
    connect();
    const iv = setInterval(() => setItems((x) => (x.some((i) => Date.now() - i.ts > 15000) ? x.filter((i) => Date.now() - i.ts <= 15000) : x)), 1000);
    return () => { closed = true; clearTimeout(retry); clearInterval(iv); ws && ws.close(); };
  }, [roomId]);
  return <div className="out-chat" aria-live="polite">{items.map((i) => <div key={i.id} className="m"><b>{i.name}</b>{i.kind === 'enter' ? t('ev.enter') : i.kind === 'gift' ? '🎁 ' + i.text : i.text}</div>)}</div>;
}

// /stage/:id — the standalone live window captured by OBS, platform streaming apps or third-party tools
export function StageOutput() {
  const { id } = useParams();
  const o = useMemo(() => parseOutOpts(location.search), []);
  const [scale, setScale] = useState(1);
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    const h = document.documentElement; h.classList.add('out-page'); h.dataset.bg = o.bg;
    return () => { h.classList.remove('out-page'); delete h.dataset.bg; };
  }, [o.bg]);
  useEffect(() => {
    if (!o.size) return;
    const f = () => setScale(Math.min(window.innerWidth / o.size[0], window.innerHeight / o.size[1]));
    f(); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f);
  }, [o.size]);
  const toggleFs = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())?.catch?.(() => {});
  useEffect(() => {
    let tm; const wake = () => { setIdle(false); clearTimeout(tm); tm = setTimeout(() => setIdle(true), 2500); };
    const key = (e) => { if (e.key === 'f' || e.key === 'F') toggleFs(); };
    wake(); window.addEventListener('mousemove', wake); window.addEventListener('keydown', key);
    return () => { clearTimeout(tm); window.removeEventListener('mousemove', wake); window.removeEventListener('keydown', key); };
  }, []);
  const stage = <Stage roomId={id} role="stage" bare={!o.size} fill={!!o.size} requireTap={!o.autoplay} fit={o.fit} plain={o.bg !== 'dark'} showSub={o.sub} />;
  return <div className={'out-root' + (idle ? ' idle' : '')} onDoubleClick={toggleFs}>
    {o.size ? <div className="out-canvas" style={{ width: o.size[0], height: o.size[1], transform: `translate(-50%, -50%) scale(${scale})` }}>{stage}{o.chat && <ChatOverlay roomId={id} />}</div>
      : <>{stage}{o.chat && <ChatOverlay roomId={id} />}</>}
  </div>;
}

const Seg = ({ value, options, onChange, label }) => <div className="seg wrap">{options.map(([v, l]) => <button key={v} type="button" className={value === v ? 'on' : ''} onClick={() => onChange(v)} aria-label={label ? `${label}: ${l}` : undefined}>{l}</button>)}</div>;

// Studio → Output tab
export function OutputPanel({ id, room }) {
  const { t } = useT();
  const onErr = useErr();
  const store = 'out:' + id;
  const [o, setO] = useState(() => { try { return { preset: 'v1080', bg: 'dark', fit: 'cover', sub: true, chat: false, ...JSON.parse(localStorage.getItem(store) || '{}') }; } catch { return { preset: 'v1080', bg: 'dark', fit: 'cover', sub: true, chat: false }; } });
  const set = (k, v) => { const n = { ...o, [k]: v }; setO(n); try { localStorage.setItem(store, JSON.stringify(n)); } catch {} };
  const [ing, setIng] = useState(room.config.ingest || { key: '', ack_at: 0 });
  const [ack, setAck] = useState(false);
  const size = OUT_PRESETS[o.preset];
  const capUrl = outUrl(id, o, true);
  const watchUrl = `${location.origin}/live/${id}`;
  const ingestUrl = ing.key ? `${location.origin}/api/ingest/${id}/${ing.key}` : '';
  const openWin = () => {
    const [w, h] = size || [720, 1280];
    const s = Math.min(1, (screen.availWidth * 0.85) / w, (screen.availHeight * 0.85) / h);
    const win = window.open(outUrl(id, o, false), 'attune_out_' + id, `popup=yes,width=${Math.round(w * s)},height=${Math.round(h * s)}`);
    if (!win) toast(t('out.win.blocked'), true);
  };
  const enable = async () => { try { setIng(await post(`/rooms/${id}/ingest`, { ack: true })); } catch (e) { onErr(e); } };
  const rotate = async () => { if (!confirm(t('out.tp.rotateQ'))) return; try { setIng(await post(`/rooms/${id}/ingest`, {})); toast(t('common.saved')); } catch (e) { onErr(e); } };
  const disable = async () => { try { await del(`/rooms/${id}/ingest`); setIng({ ...ing, key: '' }); } catch (e) { onErr(e); } };

  return <div className="col gap-lg">
    <div className="card col"><h2>{t('out.site')}</h2><p className="muted small">{t('out.siteHint')}</p>
      <div className="row"><input className="input grow mono" readOnly value={watchUrl} /><button className="btn" onClick={() => copy(watchUrl, t)}>{t('common.copy')}</button></div></div>

    <div className="card col gap-lg out-builder">
      <div><h2>{t('out.win.title')}</h2><p className="muted small" style={{ marginTop: 4 }}>{t('out.win.desc')}</p></div>
      <div className="field"><label>{t('out.win.size')}</label>
        <select className="input" value={o.preset} onChange={(e) => set('preset', e.target.value)}>{Object.keys(OUT_PRESETS).map((k) => <option key={k} value={k}>{t('out.win.p.' + k)}</option>)}</select></div>
      <div className="field"><label>{t('out.win.bg')}</label><Seg value={o.bg} onChange={(v) => set('bg', v)} options={BGS.map((b) => [b, t('out.win.bg.' + b)])} /></div>
      <div className="field"><label>{t('out.win.fit')}</label><Seg value={o.fit} onChange={(v) => set('fit', v)} options={[['cover', t('out.win.fit.cover')], ['contain', t('out.win.fit.contain')]]} /></div>
      <div className="row wrap" style={{ gap: 22 }}>
        <label className="row gap-sm"><Switch on={o.sub} onChange={(v) => set('sub', v)} label={t('out.win.subs')} />{t('out.win.subs')}</label>
        <label className="row gap-sm"><Switch on={o.chat} onChange={(v) => set('chat', v)} label={t('out.win.chat')} />{t('out.win.chat')}</label>
      </div>
      <div className="field"><label>{t('out.win.url')}</label>
        <div className="row"><input className="input grow mono" readOnly value={capUrl} /><button className="btn" onClick={() => copy(capUrl, t)}>{t('common.copy')}</button></div></div>
      <div className="row wrap"><button className="btn primary" onClick={openWin}>{t('out.win.open')}</button><span className="faint small">{t('out.win.tip')}</span></div>
      {o.bg === 'transparent' && <div className="notice small">{t('out.win.transHint')}</div>}
    </div>

    <div className="card col"><h2>{t('out.obs')}</h2><p className="muted small">{t('out.obsHint')}</p>
      <ol className="muted small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
        <li>{size ? t('out.obsSize', { w: size[0], h: size[1] }) : t('out.obsSizeAuto')}</li>
        {[2, 3, 4].map((n) => <li key={n}>{t('out.obsStep' + n)}</li>)}</ol></div>

    <div className="card col gap-lg">
      <h2>{t('out.tp.title')}</h2>
      <p className="disclaimer" role="note" style={{ margin: 0 }}>{t('out.tp.warn')}</p>
      {[1, 2].map((r) => <div key={r} className="col" style={{ gap: 6 }}>
        <h3>{t(`out.tp.r${r}`)}</h3><p className="muted small" style={{ margin: 0 }}>{t(`out.tp.r${r}d`)}</p>
        <ol className="muted small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>{[1, 2, 3, 4].map((n) => t(`out.tp.r${r}s${n}`)).filter((s) => !s.startsWith('out.tp')).map((s, i) => <li key={i}>{s}</li>)}</ol>
      </div>)}
      <div className="col" style={{ gap: 8 }}>
        <h3>{t('out.tp.r3')}</h3><p className="muted small" style={{ margin: 0 }}>{t('out.tp.r3d')}</p>
        {!ing.key ? <>
          {!ing.ack_at && <label className="row gap-sm small" style={{ alignItems: 'flex-start' }}><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} style={{ marginTop: 3 }} /><span>{t('out.tp.ackLabel')}</span></label>}
          <div><button className="btn primary" disabled={!ing.ack_at && !ack} onClick={enable}>{t('out.tp.enable')}</button></div>
        </> : <>
          <div className="field"><label>{t('out.tp.url')}</label>
            <div className="row"><input className="input grow mono" readOnly value={ingestUrl} /><button className="btn" onClick={() => copy(ingestUrl, t)}>{t('common.copy')}</button></div></div>
          <div className="row wrap"><button className="btn sm" onClick={rotate}>{t('out.tp.rotate')}</button><button className="btn sm ghost danger" onClick={disable}>{t('out.tp.disable')}</button></div>
          <p className="muted small" style={{ margin: 0 }}>{t('out.tp.format')}</p>
          <div className="code">{`POST ${ingestUrl}\nContent-Type: application/json\n{"type":"comment","nickname":"Ana","content":"${t('out.tp.sample')}"}\n\nGET ${ingestUrl}?name=Ana&text=${encodeURIComponent(t('out.tp.sample'))}`}</div>
          <p className="faint small" style={{ margin: 0 }}>{t('out.tp.live')}</p>
        </>}
        {ing.ack_at > 0 && <p className="faint small" style={{ margin: 0 }}>{t('out.tp.acked', { time: fmtTime(ing.ack_at) })}</p>}
      </div>
    </div>

    <div className="card col gap-lg"><h2>{t('out.platforms')}</h2>
      <div className="table-wrap"><table className="t"><thead><tr><th>{t('out.platform')}</th><th>{t('out.push')}</th><th>{t('out.comments')}</th></tr></thead><tbody>
        {['douyin', 'tiktok', 'facebook', 'youtube', 'twitch', 'telegram'].map((p) => <tr key={p}><td><b>{t('platform.' + p)}</b></td><td className="small">{t('out.push.' + p)}</td><td className="small">{t('out.cmt.' + p)}</td></tr>)}</tbody></table></div>
      <div className="notice small">{t('out.rules')}</div></div>

    <div className="card col"><h2>{t('out.api')}</h2><p className="muted small">{t('out.apiHint')}</p>
      <div className="code">{`POST ${location.origin}/api/rooms/${id}/events\nAuthorization: Bearer <token>\n{"type":"comment","name":"Ana","text":"Hola!","platform":"facebook"}`}</div></div>
  </div>;
}
