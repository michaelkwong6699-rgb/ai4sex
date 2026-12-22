const path = require('path');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const { DATA_DIR, get } = require('./db');
const { userFromReq } = require('./auth');
const { getRoom } = require('./engine/room');

const app = express();
// only trust X-Forwarded-For from a reverse proxy on this machine / private network (Caddy, cloudflared);
// trusting everyone would let any client fake its IP and slip past the login / sign-up rate limits
app.set('trust proxy', process.env.TRUST_PROXY || 'loopback, linklocal, uniquelocal');
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=()');
  if (!/^\/(cs|live|stage)\//.test(req.path)) res.setHeader('X-Frame-Options', 'SAMEORIGIN'); // no clickjacking; the viewer / widget / output pages stay embeddable
  // Content-Security-Policy: scripts only from this site (+ Cloudflare Turnstile), so an injected <script> or
  // on* attribute cannot run. Images / media stay open (results come from the AI providers' URLs).
  // CSP_REPORT_ONLY=1 switches it to report-only if something in production turns out to need more.
  const embeddable = /^\/(cs|live|stage)\//.test(req.path);
  const host = String(req.headers.host || '').replace(/[^\w.:\-\[\]]/g, '');
  const csp = ["default-src 'self'", "script-src 'self' https://challenges.cloudflare.com", "frame-src https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:", "media-src 'self' data: blob: https:", "font-src 'self' data:",
    `connect-src 'self'${host ? ` ws://${host} wss://${host}` : ''}`, "worker-src 'self' blob:", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'",
    "form-action 'self'", embeddable ? "frame-ancestors *" : "frame-ancestors 'self'"].join('; ');
  res.setHeader(process.env.CSP_REPORT_ONLY === '1' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy', csp);
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  next();
});
// CSRF guard: a write that relies on the sign-in cookie must come from one of our own pages
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || /^Bearer /.test(req.headers.authorization || '') || !/(?:^|;\s*)sid=/.test(req.headers.cookie || '')) return next();
  const o = req.headers.origin || req.headers.referer;
  if (!o || /^\/api\/(ingest|auth\/oauth\/apple\/callback)/.test(req.path)) return next();
  try { if (new URL(o).host === req.headers.host) return next(); } catch { /* bad header */ }
  res.status(403).json({ error: 'cross_site_request' });
});
app.use(express.json({ limit: '2mb' }));
require('./bridge').mount(app); // [Ai4Sex 桥接] 未设置 AI4SEX_BRIDGE_URL 时不做任何事
app.use(express.urlencoded({ extended: false, limit: '2mb' })); // plain HTML forms / API clients that post fields without files
app.use((req, res, next) => { if (req.body === undefined && !req.is('multipart/form-data')) req.body = {}; next(); });
const cards = require('./cards');
const assets = require('./assets');
app.use('/api/assets', assets.customer);
app.use('/api/admin/assets', assets.admin);
app.use('/media/lib', assets.media); // signed, short-lived links for upstream models only
app.use('/api/director', require('./director'));
const reflib = require('./reflib');
app.use('/api/reflib', reflib.customer);
app.use('/api/admin/reflib', reflib.admin);
app.use('/media/reflib', reflib.media); // open (CC0) reference library: thumbnails + full images
const lora = require('./lora');
app.use('/api/lora', lora.customer);
app.use('/api/admin/lora', lora.admin);
const prompts = require('./prompts');
app.use('/api/prompts', prompts.customer);
app.use('/api/admin/prompts', prompts.admin);
app.use('/api/admin/storage', require('./storage').admin); // storage dashboard, retention + safe file cleanup
const oauth = require('./oauth');
app.use('/api/auth', oauth.auth); // human check, Google / Apple / Discord sign-in
app.use('/api/me/identities', oauth.me);
app.use('/api/admin/auth', oauth.admin);
app.use('/api/cards', cards.customer);
app.use('/api/admin/cards', cards.admin);
app.use('/api', require('./routes'));
app.use('/api/admin', require('./admin'));
const noSniff = (res) => res.setHeader('X-Content-Type-Options', 'nosniff');
// documents (knowledge-base sources etc.) are private: nothing links to them, so refuse them even if one is left behind
app.use('/media/uploads', (req, res, next) => (/\.(pdf|docx|txt|md|csv)$/i.test(req.path) ? res.status(404).end() : next()));
app.use('/media/uploads', express.static(path.join(DATA_DIR, 'uploads'), { maxAge: '7d', setHeaders: noSniff }));
app.use('/media/audio', express.static(path.join(DATA_DIR, 'audio'), { maxAge: '1d', setHeaders: noSniff }));

// Embeddable customer-service widget loader: <script src="https://YOUR_HOST/widget.js" data-widget="ID"></script>
app.get('/widget.js', (req, res) => {
  res.type('application/javascript').send(`(function(){var s=document.currentScript,id=s.getAttribute('data-widget'),o=new URL(s.src).origin;
var b=document.createElement('button');b.setAttribute('aria-label','Chat');b.style.cssText='position:fixed;right:24px;bottom:24px;width:60px;height:60px;border-radius:50%;border:0;background:#111;color:#fff;font-size:26px;box-shadow:0 8px 30px rgba(0,0,0,.25);cursor:pointer;z-index:2147483646';b.textContent='💬';
var f=document.createElement('iframe');f.src=o+'/cs/'+id;f.allow='autoplay; microphone';f.style.cssText='position:fixed;right:24px;bottom:96px;width:380px;height:620px;max-width:calc(100vw - 32px);max-height:calc(100vh - 120px);border:0;border-radius:20px;box-shadow:0 20px 60px rgba(0,0,0,.25);display:none;z-index:2147483647;background:#fff';
b.onclick=function(){f.style.display=f.style.display==='none'?'block':'none'};document.body.appendChild(f);document.body.appendChild(b);})();`);
});

// PWA: per-language manifest (site name from admin settings wins) and an uncached service worker
const { setting } = require('./db');
const PWA_TEXT = {
  zh: ['知音 Attune', '知音', 'AI 数字人直播、客服与短剧创作', '直播间', '导演台', 'AI 创作'],
  en: ['Attune', 'Attune', 'AI digital-human live streaming, customer service and short drama', 'Live rooms', 'Director', 'AI studio'],
  ms: ['Attune', 'Attune', 'Siaran langsung, khidmat pelanggan dan drama pendek dengan manusia digital AI', 'Bilik siaran', 'Pengarah', 'Studio AI'],
  id: ['Attune', 'Attune', 'Live streaming, layanan pelanggan, dan drama pendek dengan manusia digital AI', 'Ruang live', 'Sutradara', 'Studio AI'],
  vi: ['Attune', 'Attune', 'Livestream, chăm sóc khách hàng và phim ngắn với người số AI', 'Phòng live', 'Đạo diễn', 'Studio AI'],
  th: ['Attune', 'Attune', 'ไลฟ์สด บริการลูกค้า และละครสั้นด้วยมนุษย์ดิจิทัล AI', 'ห้องไลฟ์', 'ผู้กำกับ', 'สตูดิโอ AI'],
  ja: ['アチューン', 'アチューン', 'AIデジタルヒューマンのライブ配信・接客・ショートドラマ制作', 'ライブルーム', '監督スタジオ', 'AIスタジオ'],
  ko: ['어튠', '어튠', 'AI 디지털 휴먼 라이브 방송, 고객 상담, 숏드라마 제작', '라이브 방', '감독 스튜디오', 'AI 스튜디오'],
  es: ['Attune', 'Attune', 'Directos, atención al cliente y microdramas con humanos digitales IA', 'Salas en directo', 'Director', 'Estudio IA'],
  fr: ['Attune', 'Attune', 'Live, service client et micro-séries avec humains numériques IA', 'Salons en direct', 'Réalisateur', 'Studio IA'],
};
app.get('/manifest.webmanifest', (req, res) => {
  const lang = PWA_TEXT[req.query.lang] ? req.query.lang : 'en';
  const [name, short, desc, s1, s2, s3] = PWA_TEXT[lang];
  const site = String(setting('site_name') || '').trim();
  const icon = (src, size, purpose) => ({ src, sizes: `${size}x${size}`, type: 'image/png', purpose });
  res.type('application/manifest+json').set('Cache-Control', 'no-cache').send(JSON.stringify({
    id: '/', name: site || name, short_name: (site || short).slice(0, 12), description: desc, lang,
    start_url: '/?source=pwa', scope: '/', display: 'standalone', display_override: ['standalone', 'minimal-ui'],
    background_color: '#141416', theme_color: '#141416', orientation: 'any', categories: ['business', 'productivity', 'entertainment'],
    icons: [icon('/brand/attune-app-icon-192.png', 192, 'any'), icon('/brand/attune-app-icon-512.png', 512, 'any'),
      icon('/brand/attune-maskable-192.png', 192, 'maskable'), icon('/brand/attune-maskable-512.png', 512, 'maskable')],
    shortcuts: [['/app/rooms', s1], ['/app/director', s2], ['/app/create', s3]].map(([url, n]) => ({ name: n, url, icons: [icon('/brand/attune-app-icon-192.png', 192)] })),
  }));
});
const dist = path.join(__dirname, '..', 'web', 'dist');
app.get('/sw.js', (req, res) => res.sendFile(path.join(dist, 'sw.js'), { cacheControl: false, headers: { 'Cache-Control': 'no-cache', 'Content-Type': 'text/javascript; charset=utf-8' } }));
app.use(require('./static')(dist));
app.get(/^\/(?!api|media|ws).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
// errors thrown by middleware (e.g. upload type / size limits) -> JSON instead of an HTML stack page
app.use((err, req, res, next) => {
  if (err.code === 'ERR_INVALID_ARG_TYPE' && /SQLite parameter/.test(err.message)) return res.status(400).json({ error: 'invalid_input' }); // an object / list where text was expected
  const multerCount = ['LIMIT_UNEXPECTED_FILE', 'LIMIT_FILE_COUNT'].includes(err.code);
  const st = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : multerCount ? 400 : typeof err.code === 'number' ? err.code : 500);
  if (st >= 500) console.error(err);
  res.status(st).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'file_too_large' : multerCount ? 'refs_limit' : String(err.message || 'error') });
});

const server = http.createServer(app);
// small frames only (chat lines / control messages); the ws default of 100 MB lets one socket exhaust memory
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
const WS_MAX = Number(process.env.WS_MAX_CONNECTIONS) || 5000;
const WS_MAX_PER_IP = Number(process.env.WS_MAX_PER_IP) || 30;
const wsPerIp = new Map();
const wsIp = (req) => { try { return require('proxy-addr')(req, app.get('trust proxy fn')); } catch { return req.socket.remoteAddress || ''; } };
wss.on('connection', (ws, req) => {
  ws.on('error', () => {}); // oversized or broken frame: ws closes this socket itself; without a listener the error would end the whole server
  const ip = wsIp(req);
  if (wss.clients.size > WS_MAX || (wsPerIp.get(ip) || 0) >= WS_MAX_PER_IP) return ws.close(1013, 'busy');
  wsPerIp.set(ip, (wsPerIp.get(ip) || 0) + 1);
  ws.alive = true; ws.on('pong', () => { ws.alive = true; });
  ws.on('close', () => { const n = (wsPerIp.get(ip) || 1) - 1; n > 0 ? wsPerIp.set(ip, n) : wsPerIp.delete(ip); });
  let q; try { q = new URL(req.url, 'http://x').searchParams; } catch { return ws.close(1008, 'bad_request'); }
  const room = getRoom(q.get('room') || '');
  if (!room) return ws.close(4004, 'room_not_found');
  let role = q.get('role') || 'viewer';
  if (role === 'console') {
    const o = req.headers.origin; // the operator console only from our own pages (cross-site WebSocket hijacking)
    try { if (o && new URL(o).host !== req.headers.host) return ws.close(4003, 'forbidden'); } catch { return ws.close(4003, 'forbidden'); }
    const u = userFromReq(req);
    if (!u || (u.id !== room.row.user_id && u.role !== 'admin')) return ws.close(4003, 'forbidden');
  }
  if (!['console', 'stage', 'viewer'].includes(role)) role = 'viewer';
  const client = { ws, role, name: '', last: 0 };
  room.clients.add(client);
  ws.send(JSON.stringify(room.stageInfo()));
  if (role === 'console') ws.send(JSON.stringify({ type: 'state', live: room.live }));
  ws.on('message', (buf) => {
    let m; try { m = JSON.parse(buf); } catch { return; }
    if (!m || typeof m !== 'object') return;
    try { onMessage(m); } catch (e) { console.error('[ws]', e); } // one bad message must never end the server
  });
  const onMessage = (m) => {
    // end of a spoken line: from the output window / console; viewers only count when no output window is open (so a viewer cannot cut the host off)
    if (m.type === 'done' && (role !== 'viewer' || ![...room.clients].some((c) => c.role !== 'viewer'))) room.finish(Number(m.uid));
    if (role === 'viewer' && m.type === 'hello' && m.name && !client.name) { client.name = String(m.name).slice(0, 30); room.push({ type: 'enter', name: client.name, platform: 'site' }); }
    if (role === 'viewer' && m.type === 'comment' && client.name) {
      const t = Date.now(); if (t - client.last < 2000) return; client.last = t;
      room.push({ type: 'comment', name: client.name, text: String(m.text || '').slice(0, 200), platform: 'site' });
    }
    if (role === 'viewer' && m.type === 'like' && client.name && Date.now() - (client.lastLike || 0) > 1000 && (client.lastLike = Date.now())) room.feed({ type: 'event', event: { type: 'like', name: client.name } });
  };
  ws.on('close', () => room.clients.delete(client));
});
// heartbeat: a socket that missed the last pong is gone (phone went to sleep, network dropped); free its slot
setInterval(() => wss.clients.forEach((w) => { if (w.alive === false) return w.terminate(); w.alive = false; try { w.ping(); } catch {} }), 30000).unref();

const PORT = Number(process.env.ATTUNE_PORT || process.env.PORT) || 3000; // [Ai4Sex 桥接] ATTUNE_PORT 优先
server.listen(PORT, () => console.log(`知音 Attune running at http://localhost:${PORT}`));
