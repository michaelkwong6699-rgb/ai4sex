// Ai4Sex 桥接:把知音作为 Ai4Sex 的「知音」板块运行。
// 只在设置了 AI4SEX_BRIDGE_URL 时生效;不设置时知音照常独立运行。
// 做的事:
//  1. 单点登录:Ai4Sex 签发一次性令牌 → /api/bridge/sso 建立知音会话(会员 / 管理员)
//  2. 按 Ai4Sex 会员等级开放功能(直播、AI 创作、导演台、输出窗口与弹幕回传、网站客服),主播数量上限
//  3. 关闭知音自带的注册登录(含 Google / Apple / Discord)、第三方账号绑定、充值、充值卡、改密码(都由 Ai4Sex 负责)
//  4. 打赏按 Ai4Sex 规则结算(只能用购买积分、平台抽成、主播得 coin)
//  5. 价格与 Ai4Sex 同步(积分/美元、开播单价、注册赠送)
//  6. 给 Ai4Sex 提供"正在直播"列表
const crypto = require('crypto');
const { get, all, run, now, setting } = require('./db');
const { createUser, newSession, dropSession, userFromReq, readToken, SESSION_COOKIE } = require('./auth');
const credits = require('./bridge-credits');

const WEB = (process.env.AI4SEX_WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
const enabled = credits.enabled;
const FEATURES = ['live', 'create', 'director', 'output', 'widget'];

// 路径 → 需要的功能(满足其一即可)。管理员不受限制。
const RULES = [
  [/^\/api\/director(\/|$)/, ['director']],
  [/^\/api\/assets(\/|$)/, ['director', 'create']], // 演员助手 / 片场助手、平台素材库(知音 v0.7)
  [/^\/api\/(lora|reflib|prompts)(\/|$)/, ['create', 'director']], // 知音 v0.8:LoRA 一键效果(收费)、参考库、提示词库
  [/^\/api\/(jobs|poses|prompt)(\/|$)/, ['create']],
  [/^\/api\/characters\/[^/]+\/clips\/generate$/, ['create', 'live']],
  [/^\/api\/widgets(\/|$)/, ['widget']],
  [/^\/api\/rooms\/[^/]+\/ingest$/, ['output']],
  [/^\/api\/(rooms|songs|culture-presets)(\/|$)/, ['live']],
  [/^\/api\/(characters|clips|kbs|kb-docs|kb-gaps)(\/|$)/, ['live', 'widget', 'create', 'director']],
];
// 嵌入模式下由 Ai4Sex 负责的功能
const MANAGED = [
  ['POST', /^\/api\/auth\/(register|login)$/, 'use_ai4sex_login'],
  ['*', /^\/api\/auth\/oauth(\/|$)/, 'use_ai4sex_login'], // 知音 v0.8 起自带 Google / Apple / Discord 登录:嵌入时统一走 Ai4Sex 登录
  ['*', /^\/api\/me\/identities(\/|$)/, 'managed_by_ai4sex'], // 第三方账号绑定由 Ai4Sex 管
  ['POST', /^\/api\/me\/password$/, 'managed_by_ai4sex'],
  ['*', /^\/api\/orders(\/|$)/, 'managed_by_ai4sex'],
  ['*', /^\/api\/cards(\/|$)/, 'managed_by_ai4sex'],
  ['*', /^\/api\/admin\/(cards|orders)(\/|$)/, 'managed_by_ai4sex'],
  ['POST', /^\/api\/admin\/users\/[^/]+\/credits$/, 'managed_by_ai4sex'],
];

// 会员权限缓存 30 秒(升级会员后最多 30 秒生效)
const cache = new Map();
function access(attuneUser) {
  const row = get('SELECT role, source FROM users WHERE id=?', attuneUser.id);
  const m = /^ai4sex:([0-9a-f-]{36})$/.exec(row?.source || '');
  if (!m) return null;
  const hit = cache.get(m[1]);
  if (hit && Date.now() - hit.at < 30000) return hit.v;
  const r = credits.call('GET', '/internal/attune/user/' + m[1]);
  if (r.status !== 200) { console.error('[ai4sex-bridge] access failed', r.status, r.error || r.data); return { status: 'unknown', features: {}, limits: { hosts: 0 }, error: true }; }
  cache.set(m[1], { at: Date.now(), v: r.data });
  return r.data;
}
const isAdmin = (u) => u && u.role === 'admin';

function gate(req, res, next) {
  for (const [method, re, code] of MANAGED) {
    if ((method === '*' || method === req.method) && re.test(req.path)) {
      if (code === 'use_ai4sex_login' && process.env.ATTUNE_ALLOW_LOCAL_LOGIN === '1') continue; // 紧急情况下的本地管理员登录
      return res.status(403).json({ error: code, url: WEB + '/login' });
    }
  }
  const rule = RULES.find(([re]) => re.test(req.path));
  if (!rule) return next();
  const u = userFromReq(req);
  if (!u || isAdmin(u)) return next(); // 没登录交给原来的 requireUser 处理
  const a = access(u);
  if (!a || a.status !== 'active') return res.status(403).json({ error: a?.error ? 'billing_unavailable' : 'account_inactive' });
  if (!rule[1].some((f) => a.features?.[f])) return res.status(403).json({ error: 'feature_locked', feature: rule[1][0], tier: a.tier, required: a.required?.[rule[1][0]], upgrade: WEB + '/wallet' });
  // 主播(数字人 / 直播间)数量上限
  if (req.method === 'POST' && (req.path === '/api/characters' || req.path === '/api/rooms')) {
    const table = req.path === '/api/characters' ? 'characters' : 'rooms';
    const n = get(`SELECT COUNT(*) n FROM ${table} WHERE user_id=?`, u.id).n;
    const max = Number(a.limits?.hosts ?? 0);
    if (n >= max) return res.status(403).json({ error: 'host_limit', max });
  }
  next();
}

const usedNonces = new Map();
function verifyToken(t) {
  const [body, sig] = String(t || '').split('.');
  if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', credits.SECRET).update(body).digest('hex');
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  let p; try { p = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
  if (!(p.exp > Date.now()) || usedNonces.has(p.n)) return null;
  usedNonces.set(p.n, p.exp);
  for (const [k, exp] of usedNonces) if (exp < Date.now()) usedNonces.delete(k);
  return p;
}
const safeTo = (to, dflt) => { const s = String(to || ''); return s.startsWith('/') && !s.startsWith('//') ? s.slice(0, 300) : dflt; };

function syncSettings() {
  const r = credits.call('GET', '/internal/attune/settings');
  if (r.status !== 200) return false;
  const set = (k, v) => run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, String(v));
  set('credits_per_usd', r.data.perUsd);
  set('credits_per_live_minute', r.data.liveUnitCredits); // 开播前和每分钟检查:余额至少够一个计费单位
  set('signup_bonus', 0); // 注册赠送由 Ai4Sex 发
  // 嵌入 Ai4Sex 时,知音以子品牌 Ai4Live 出现(后台改过站点名称的不动)
  run("INSERT INTO settings(key,value) VALUES('site_name','Ai4Live') ON CONFLICT(key) DO UPDATE SET value='Ai4Live' WHERE value='' OR value IS NULL");
  return true;
}

function mount(app) {
  if (!enabled) return;
  console.log(`[ai4sex-bridge] on → ${process.env.AI4SEX_BRIDGE_URL} (web ${WEB})`);
  setTimeout(() => { try { syncSettings(); } catch {} }, 3000).unref();
  setInterval(() => { try { syncSettings(); } catch {} }, 60000).unref();

  // ---- 子品牌 Ai4Live:图标、标签页标题(只在嵌入模式下生效)----
  const fs = require('fs'), path = require('path');
  const BRAND = path.join(__dirname, 'ai4live');
  const brandFile = (f, type) => (req, res) => res.type(type).set('Cache-Control', 'public, max-age=3600').sendFile(path.join(BRAND, f));
  app.get('/favicon.svg', brandFile('icon.svg', 'image/svg+xml'));
  app.get('/ai4live/logo.svg', brandFile('logo.svg', 'image/svg+xml'));
  // 子品牌标记用外部脚本(同源),因为 Content-Security-Policy 不允许页面里的内联脚本
  app.get('/ai4live/flag.js', (req, res) => res.type('application/javascript').set('Cache-Control', 'public, max-age=3600').send('window.__AI4LIVE__=true;'));
  app.get(['/brand/attune-app-icon-192.png', '/brand/attune-maskable-192.png'], brandFile('icon-192.png', 'image/png'));
  app.get(['/brand/attune-app-icon-512.png', '/brand/attune-maskable-512.png'], brandFile('icon-512.png', 'image/png'));
  const indexFile = path.join(__dirname, '..', 'web', 'dist', 'index.html');
  let page = { mtime: 0, html: '' };
  app.get(/^\/(?!api|media|ws)[^.]*$/, (req, res, next) => {
    try {
      const st = fs.statSync(indexFile);
      if (st.mtimeMs !== page.mtime) {
        const raw = fs.readFileSync(indexFile, 'utf8');
        page = { mtime: st.mtimeMs, html: raw.replace(/<title>[^<]*<\/title>/, '<title>Ai4Live · Ai4Sex</title>').replace('</head>', '<script src="/ai4live/flag.js"></script></head>') };
      }
      res.type('html').set('Cache-Control', 'no-cache').send(page.html);
    } catch { next(); }
  });

  // 公开:前端用来判断是否嵌入模式
  app.get('/api/bridge/info', (req, res) => res.json({ enabled: true, web: WEB, login: WEB + '/login', wallet: WEB + '/wallet' }));

  // 单点登录
  app.get('/api/bridge/sso', (req, res) => {
    const p = verifyToken(req.query.t);
    if (!p) return res.status(401).type('html').send(`<meta charset="utf-8"><p>Link expired. <a href="${WEB}/live">Back</a></p>`);
    const admin = p.role === 'admin';
    const source = admin ? 'ai4sex-admin:' + p.aid : 'ai4sex:' + p.uid;
    const email = `${admin ? 'admin' : 'm'}-${String(admin ? p.aid : p.uid).toLowerCase()}@ai4sex.local`;
    // 按 source 找;找不到再按固定邮箱找(知音 v0.8 起 createUser 会把 source 截到 30 字,这里顺手修好旧数据)
    let u = get('SELECT id, status FROM users WHERE source=?', source) || get('SELECT id, status FROM users WHERE email=?', email);
    const name = String(p.name || 'member').slice(0, 60);
    const lang = ['zh', 'en', 'ms', 'id', 'vi', 'th', 'ja', 'ko', 'es', 'fr'].includes(p.lang) ? p.lang : 'en';
    if (!u) {
      const id = createUser({ email, password: crypto.randomBytes(24).toString('hex'), name, role: admin ? 'admin' : 'customer', lang, source });
      u = { id, status: 'active' };
    }
    // source 存完整的 Ai4Sex 用户 ID(会员权限、积分、直播归属都靠它)
    run('UPDATE users SET source=? WHERE id=? AND source<>?', source, u.id, source);
    run('UPDATE users SET name=?, lang=?, last_seen=? WHERE id=?', name, lang, now(), u.id);
    if (u.status !== 'active') return res.status(403).type('html').send('<meta charset="utf-8"><p>Account disabled.</p>');
    cache.delete(p.uid);
    const token = newSession(u.id);
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', maxAge: 30 * 864e5, secure: req.secure });
    const to = safeTo(req.query.to, admin ? '/admin' : '/app');
    // 界面语言跟随 Ai4Sex,然后进入目标页面。
    // 全站的 Content-Security-Policy 不允许内联脚本,这一页单独放行:只认这一次随机生成的 nonce。
    const nonce = crypto.randomBytes(16).toString('base64');
    res.removeHeader('Content-Security-Policy-Report-Only');
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    res.type('html').send(`<!doctype html><meta charset="utf-8"><script nonce="${nonce}">try{localStorage.setItem('lang',${JSON.stringify(lang)});localStorage.removeItem('me_cache')}catch(e){}location.replace(${JSON.stringify(to)})</script>`);
  });

  // 退出:清掉知音自己的会话,回到 Ai4Sex
  app.post('/api/auth/logout', (req, res) => {
    const t = readToken(req); if (t) dropSession(t); // 会话表里存的是口令的哈希,不能直接拿口令去删
    res.clearCookie(SESSION_COOKIE).json({ ok: true, redirect: WEB });
  });

  // 给 Ai4Sex 的"正在直播"列表(内部接口,只认共享密钥)
  app.get('/api/bridge/live-rooms', (req, res) => {
    const k = String(req.headers['x-attune-bridge'] || '');
    if (k.length !== credits.SECRET.length || !crypto.timingSafeEqual(Buffer.from(k), Buffer.from(credits.SECRET))) return res.status(403).json({ error: 'forbidden' });
    const { getRoom } = require('./engine/room');
    const rooms = all("SELECT r.id, r.user_id, r.name, r.started_at, u.role, u.source FROM rooms r JOIN users u ON u.id=r.user_id WHERE r.status='live' ORDER BY r.started_at DESC LIMIT 200").map((r) => {
      const room = getRoom(r.id);
      const info = room ? room.stageInfo() : {};
      const viewers = room ? [...room.clients].filter((c) => c.role === 'viewer').length : 0;
      const m = /^ai4sex:(.+)$/.exec(r.source || '');
      return { id: r.id, name: r.name, character: info.character || '', image: info.primary || '', lang: info.lang || '', viewers, startedAt: r.started_at, official: r.role === 'admin', ownerUid: m ? m[1] : null, watchPath: '/live/' + r.id };
    });
    res.json({ rooms, siteName: setting('site_name') || '' });
  });

  // /me 带上嵌入信息(余额、可用功能、Ai4Sex 地址)
  app.get('/api/me', (req, res, next) => {
    const json = res.json.bind(res);
    res.json = (body) => {
      if (body && body.user) {
        const a = isAdmin(body.user) ? null : access(body.user);
        body.bridge = { enabled: true, web: WEB, wallet: WEB + '/wallet', live: WEB + '/live', tier: a?.tier || null, features: isAdmin(body.user) ? Object.fromEntries(FEATURES.map((f) => [f, true])) : (a?.features || {}), required: a?.required || {}, limits: a?.limits || {} };
      }
      return json(body);
    };
    next();
  });

  // 打赏:按 Ai4Sex 规则结算
  app.post('/api/public/rooms/:id/gift', (req, res) => {
    const u = userFromReq(req); if (!u) return res.status(401).json({ error: 'login_required', login: WEB + '/login' });
    const { getRoom } = require('./engine/room');
    const room = getRoom(req.params.id); const g = get('SELECT * FROM gifts WHERE id=?', req.body?.gift_id);
    if (!room || !g || !room.live) return res.status(400).json({ error: 'invalid' });
    const me = get('SELECT source FROM users WHERE id=?', u.id);
    const fm = /^ai4sex:(.+)$/.exec(me?.source || '');
    if (!fm) return res.status(403).json({ error: 'members_only' });
    const ow = get('SELECT source FROM users WHERE id=?', room.row.user_id);
    const om = /^ai4sex:(.+)$/.exec(ow?.source || '');
    const r = credits.call('POST', '/internal/attune/gift', { fromUserId: fm[1], toUserId: om ? om[1] : null, credits: g.credits, giftName: `${g.emoji} ${g.name}`, roomId: room.id, idem: crypto.randomUUID() });
    if (r.status !== 200) {
      const code = (r.data && r.data.error) || 'gift_failed';
      const map = { INSUFFICIENT_CREDITS: 'insufficient_credits', INSUFFICIENT_PURCHASED_CREDITS: 'insufficient_purchased_credits', SELF_GIFT_NOT_ALLOWED: 'self_gift_not_allowed' };
      return res.status(r.status || 503).json({ error: map[code] || String(code).toLowerCase(), wallet: WEB + '/wallet' });
    }
    room.push({ type: 'gift', name: u.name, gift: `${g.emoji} ${g.name}`, value: g.credits, platform: 'site' });
    res.json({ ok: true, balance: r.data.balance });
  });

  app.use(gate);
}

module.exports = { mount, enabled, syncSettings };
