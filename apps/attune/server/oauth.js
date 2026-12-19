// Sign-up / sign-in extras:
//  · human check (人机验证) on register and on login: built-in proof-of-work checkbox (no account needed, works offline)
//    or Cloudflare Turnstile (free; recommended in production)
//  · Google / Apple / Discord sign-in (OAuth 2.0 / OpenID Connect, authorization-code flow, state + PKCE where supported)
// Admin settings: /api/admin/auth. Public options: /api/auth/options.
const express = require('express');
const crypto = require('crypto');
const { all, get, run, now, setting, J } = require('./db');
const { requireUser, requireAdmin, audit, encrypt, decrypt, createUser, newSession, setSession, userFromReq, hasPass } = require('./auth');

run(`CREATE TABLE IF NOT EXISTS user_identities (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, provider TEXT NOT NULL, subject TEXT NOT NULL,
  email TEXT DEFAULT '', name TEXT DEFAULT '', created_at INTEGER, last_login INTEGER, UNIQUE(provider, subject))`);
run('CREATE INDEX IF NOT EXISTS idx_identities_user ON user_identities(user_id)');
run('CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, provider TEXT, verifier TEXT, nonce TEXT, browser TEXT, next TEXT, link_user INTEGER, lang TEXT, created_at INTEGER)');
const DEFAULTS = { captcha_mode: 'builtin', captcha_login: 'fail', turnstile_site_key: '', turnstile_secret: '', register_open: '1',
  oauth_google_enabled: '0', oauth_google_client_id: '', oauth_google_secret: '',
  oauth_discord_enabled: '0', oauth_discord_client_id: '', oauth_discord_secret: '',
  oauth_apple_enabled: '0', oauth_apple_client_id: '', oauth_apple_team_id: '', oauth_apple_key_id: '', oauth_apple_private_key: '' };
for (const [k, v] of Object.entries(DEFAULTS)) run('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)', k, v);
const setS = (k, v) => run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', k, String(v));
const secret = (k) => { try { return decrypt(setting(k) || ''); } catch { return ''; } };

// =====================================================================================================
// Human check
// =====================================================================================================
const HMAC_KEY = crypto.createHash('sha256').update('human-check:' + (secret('turnstile_secret') || '') + ':' + crypto.randomBytes(16).toString('hex')).digest();
const POW_MAX = Number(process.env.POW_MAX) || 60000; // ~0.2–1 s in a browser
const used = new Map(); // solved challenges (single use) → expiry
setInterval(() => { const t = Date.now(); for (const [k, e] of used) if (e < t) used.delete(k); }, 60000).unref();
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function challenge() {
  const exp = Date.now() + 10 * 60000;
  const salt = crypto.randomBytes(12).toString('hex') + '?e=' + exp;
  const n = crypto.randomInt(0, POW_MAX);
  const ch = sha(salt + n);
  return { algorithm: 'SHA-256', salt, challenge: ch, maxnumber: POW_MAX, signature: crypto.createHmac('sha256', HMAC_KEY).update(ch).digest('hex') };
}
function verifyPow(p) {
  if (!p || typeof p !== 'object') return false;
  const { salt, challenge: ch, number, signature } = p;
  if (typeof salt !== 'string' || typeof ch !== 'string' || typeof signature !== 'string' || !Number.isInteger(number) || number < 0 || number > POW_MAX) return false;
  const exp = Number((salt.match(/\?e=(\d+)$/) || [])[1]);
  if (!exp || exp < Date.now() || used.has(ch)) return false;
  const want = crypto.createHmac('sha256', HMAC_KEY).update(ch).digest('hex');
  if (signature.length !== want.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(want))) return false;
  if (sha(salt + number) !== ch) return false;
  used.set(ch, exp); return true;
}
const TS_VERIFY = process.env.TURNSTILE_VERIFY_URL || 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
async function verifyTurnstile(token, ip) {
  if (!token || typeof token !== 'string' || token.length > 4096) return false;
  try {
    const r = await fetch(TS_VERIFY, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ secret: secret('turnstile_secret'), response: token, remoteip: ip || '' }), signal: AbortSignal.timeout(8000) });
    const j = await r.json(); return j.success === true;
  } catch { return false; }
}
const captchaMode = () => { const m = setting('captcha_mode'); return m === 'turnstile' && setting('turnstile_site_key') && secret('turnstile_secret') ? 'turnstile' : m === 'off' ? 'off' : 'builtin'; };
// true when the request carries a valid human check (or the check is switched off)
async function humanOk(req) {
  const mode = captchaMode(); if (mode === 'off') return true;
  const h = (req.body || {}).human; if (!h) return false;
  if (String((req.body || {}).website || '')) return false; // honeypot field bots fill in
  return mode === 'turnstile' ? verifyTurnstile(h.token, req.ip) : verifyPow(h.payload && typeof h.payload === 'object' ? h.payload : J(h.payload, null));
}

// =====================================================================================================
// OAuth providers
// =====================================================================================================
const B = (name, dflt) => process.env['OAUTH_' + name] || dflt; // endpoint overrides for tests
const P = {
  google: { auth: B('GOOGLE_AUTH', 'https://accounts.google.com/o/oauth2/v2/auth'), token: B('GOOGLE_TOKEN', 'https://oauth2.googleapis.com/token'),
    info: B('GOOGLE_USERINFO', 'https://openidconnect.googleapis.com/v1/userinfo'), scope: 'openid email profile', pkce: true },
  discord: { auth: B('DISCORD_AUTH', 'https://discord.com/oauth2/authorize'), token: B('DISCORD_TOKEN', 'https://discord.com/api/oauth2/token'),
    info: B('DISCORD_USER', 'https://discord.com/api/users/@me'), scope: 'identify email', pkce: true },
  apple: { auth: B('APPLE_AUTH', 'https://appleid.apple.com/auth/authorize'), token: B('APPLE_TOKEN', 'https://appleid.apple.com/auth/token'), issuer: 'https://appleid.apple.com', scope: 'name email' },
};
const enabled = (p) => {
  if (setting(`oauth_${p}_enabled`) !== '1' || !setting(`oauth_${p}_client_id`)) return false;
  if (p === 'apple') return !!(setting('oauth_apple_team_id') && setting('oauth_apple_key_id') && secret('oauth_apple_private_key'));
  return !!secret(`oauth_${p}_secret`);
};
const providers = () => Object.keys(P).filter(enabled);
const base = (req) => String(setting('public_url') || '').replace(/\/$/, '') || `${req.protocol}://${req.get('host')}`;
const redirectUri = (req, p) => `${base(req)}/api/auth/oauth/${p}/callback`;
const b64u = (b) => Buffer.from(b).toString('base64url');
// only same-site paths may be used as the "next" page (no open redirect)
const safeNext = (n) => (typeof n === 'string' && /^\/(?![\\/])[\w\-./?=&%#]*$/.test(n) && !/%5c|%2f%2f|\/\//i.test(n) && n.length < 300 ? n : '');

// Apple's client secret is a short-lived ES256 JWT signed with the .p8 key from the Apple developer account
function appleSecret() {
  const h = b64u(JSON.stringify({ alg: 'ES256', kid: setting('oauth_apple_key_id') }));
  const t = Math.floor(Date.now() / 1000);
  const c = b64u(JSON.stringify({ iss: setting('oauth_apple_team_id'), iat: t, exp: t + 3000, aud: 'https://appleid.apple.com', sub: setting('oauth_apple_client_id') }));
  const sig = crypto.sign('sha256', Buffer.from(`${h}.${c}`), { key: secret('oauth_apple_private_key'), dsaEncoding: 'ieee-p1363' });
  return `${h}.${c}.${b64u(sig)}`;
}
const jwtBody = (t) => { try { return JSON.parse(Buffer.from(String(t).split('.')[1], 'base64url').toString('utf8')); } catch { return null; } };

async function postForm(url, body, headers = {}) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', ...headers }, body: new URLSearchParams(body), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) { const e = new Error('token_exchange_failed'); e.detail = j.error || r.status; throw e; }
  return j;
}
async function getJson(url, token) {
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('profile_failed');
  return r.json();
}
// → { subject, email, email_verified, name }
async function exchange(p, req, st) {
  const code = String((req.method === 'POST' ? req.body : req.query).code || '');
  if (!code || code.length > 2048) throw new Error('missing_code');
  const rd = redirectUri(req, p);
  if (p === 'google') {
    const t = await postForm(P.google.token, { grant_type: 'authorization_code', code, redirect_uri: rd, client_id: setting('oauth_google_client_id'), client_secret: secret('oauth_google_secret'), code_verifier: st.verifier });
    const u = await getJson(P.google.info, t.access_token);
    return { subject: String(u.sub || ''), email: String(u.email || ''), email_verified: u.email_verified === true || u.email_verified === 'true', name: String(u.name || '') };
  }
  if (p === 'discord') {
    const t = await postForm(P.discord.token, { grant_type: 'authorization_code', code, redirect_uri: rd, client_id: setting('oauth_discord_client_id'), client_secret: secret('oauth_discord_secret'), code_verifier: st.verifier });
    const u = await getJson(P.discord.info, t.access_token);
    return { subject: String(u.id || ''), email: String(u.email || ''), email_verified: u.verified === true, name: String(u.global_name || u.username || '') };
  }
  // apple: the id_token comes straight from Apple's token endpoint over TLS, so its claims are trusted after checking iss / aud / exp / nonce
  const t = await postForm(P.apple.token, { grant_type: 'authorization_code', code, redirect_uri: rd, client_id: setting('oauth_apple_client_id'), client_secret: appleSecret() });
  const c = jwtBody(t.id_token);
  if (!c || c.iss !== P.apple.issuer || c.aud !== setting('oauth_apple_client_id') || !(Number(c.exp) * 1000 > Date.now()) || c.nonce !== st.nonce) throw new Error('bad_id_token');
  const u = J(req.body?.user, {}); // Apple sends the name only on the very first sign-in
  const name = [u?.name?.firstName, u?.name?.lastName].filter(Boolean).join(' ');
  return { subject: String(c.sub || ''), email: String(c.email || ''), email_verified: c.email_verified === true || c.email_verified === 'true', name };
}

const r = express.Router();
const fail = (res, code, link) => res.redirect(302, (link ? '/app/account' : '/login') + '?oauth_error=' + encodeURIComponent(code));
r.get('/options', (req, res) => res.json({ captcha: { mode: captchaMode(), site_key: captchaMode() === 'turnstile' ? setting('turnstile_site_key') : '', login: setting('captcha_login') || 'fail' },
  providers: providers(), register_open: setting('register_open') !== '0' }));
r.get('/challenge', (req, res) => res.set('Cache-Control', 'no-store').json(challenge()));
r.get('/oauth/:p/start', (req, res) => {
  const p = req.params.p;
  if (!P[p] || !enabled(p)) return fail(res, 'provider_off');
  const linkUser = req.query.link ? userFromReq(req) : null;
  if (req.query.link && !linkUser) return fail(res, 'login_required');
  const state = crypto.randomBytes(24).toString('base64url'); const browser = crypto.randomBytes(24).toString('base64url');
  const verifier = P[p].pkce ? crypto.randomBytes(32).toString('base64url') : ''; const nonce = crypto.randomBytes(16).toString('base64url');
  run('DELETE FROM oauth_states WHERE created_at<?', now() - 15 * 60000);
  run('INSERT INTO oauth_states(state,provider,verifier,nonce,browser,next,link_user,lang,created_at) VALUES(?,?,?,?,?,?,?,?,?)', state, p, verifier, nonce,
    crypto.createHash('sha256').update(browser).digest('hex'), safeNext(req.query.next), linkUser ? linkUser.id : null, String(req.query.lang || '').slice(0, 5), now());
  // ties the callback to this browser (stops login-CSRF); Apple posts the result cross-site, so its cookie must be SameSite=None
  res.cookie('oas', browser, { httpOnly: true, secure: !!req.secure, sameSite: p === 'apple' && req.secure ? 'none' : 'lax', maxAge: 15 * 60000, path: '/api/auth/oauth' });
  const q = { client_id: setting(`oauth_${p}_client_id`), redirect_uri: redirectUri(req, p), response_type: 'code', scope: P[p].scope, state };
  if (P[p].pkce) Object.assign(q, { code_challenge: b64u(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256' });
  if (p === 'google') Object.assign(q, { prompt: 'select_account', nonce });
  if (p === 'discord') q.prompt = 'consent';
  if (p === 'apple') Object.assign(q, { response_mode: 'form_post', nonce });
  res.redirect(302, P[p].auth + '?' + new URLSearchParams(q));
});
const callback = async (req, res) => {
  const p = req.params.p; const src = req.method === 'POST' ? req.body || {} : req.query;
  const st = get('SELECT * FROM oauth_states WHERE state=? AND provider=?', String(src.state || ''), p);
  if (st) run('DELETE FROM oauth_states WHERE state=?', st.state); // single use
  const link = !!st?.link_user;
  if (!P[p] || !enabled(p)) return fail(res, 'provider_off');
  if (!st || now() - st.created_at > 15 * 60000) return fail(res, 'state_invalid');
  const cookie = ((req.headers.cookie || '').match(/(?:^|;\s*)oas=([\w-]+)/) || [])[1] || '';
  if (!cookie || crypto.createHash('sha256').update(cookie).digest('hex') !== st.browser) return fail(res, 'state_invalid', link);
  res.clearCookie('oas', { path: '/api/auth/oauth' });
  if (src.error) return fail(res, src.error === 'access_denied' || src.error === 'user_cancelled_authorize' ? 'cancelled' : 'provider_error', link);
  let prof;
  try { prof = await exchange(p, req, st); } catch (e) { console.error('[oauth]', p, e.message, e.detail || ''); return fail(res, 'provider_error', link); }
  if (!prof.subject) return fail(res, 'provider_error', link);
  const email = prof.email_verified && /^\S+@\S+\.\S+$/.test(prof.email) ? prof.email.toLowerCase().trim() : '';
  const idn = get('SELECT * FROM user_identities WHERE provider=? AND subject=?', p, prof.subject);
  // ---- link to the signed-in account ----
  if (link) {
    const u = get('SELECT * FROM users WHERE id=?', st.link_user);
    if (!u || u.status !== 'active') return fail(res, 'login_required', true);
    if (idn && idn.user_id !== u.id) return fail(res, 'identity_in_use', true);
    if (!idn) run('INSERT INTO user_identities(user_id,provider,subject,email,name,created_at,last_login) VALUES(?,?,?,?,?,?,?)', u.id, p, prof.subject, email, prof.name.slice(0, 80), now(), now());
    audit({ user: u, ip: req.ip }, 'oauth.link', p, { email });
    return res.redirect(302, '/app/account?linked=' + p);
  }
  // ---- sign in / sign up ----
  let uid = idn?.user_id;
  if (!uid) {
    // an existing password account is never taken over by e-mail alone: the owner signs in and links it under Account
    if (email && get('SELECT id FROM users WHERE email=?', email)) return fail(res, 'email_exists');
    if (setting('register_open') === '0') return fail(res, 'register_closed');
    const em = email || `${p}-${prof.subject.replace(/[^\w.-]/g, '').slice(0, 60)}@users.invalid`;
    if (get('SELECT id FROM users WHERE email=?', em)) return fail(res, 'email_exists');
    uid = createUser({ email: em, password: null, name: prof.name || (email ? email.split('@')[0] : p + ' user'), lang: st.lang || 'zh', source: p });
    run('INSERT INTO user_identities(user_id,provider,subject,email,name,created_at,last_login) VALUES(?,?,?,?,?,?,?)', uid, p, prof.subject, email, prof.name.slice(0, 80), now(), now());
  }
  const u = get('SELECT * FROM users WHERE id=?', uid);
  if (!u) return fail(res, 'provider_error');
  if (u.status !== 'active') return fail(res, 'account_' + u.status);
  run('UPDATE user_identities SET last_login=? WHERE provider=? AND subject=?', now(), p, prof.subject);
  setSession(req, res, newSession(u.id));
  res.redirect(302, st.next || (u.role === 'admin' ? '/admin' : '/app'));
};
r.get('/oauth/:p/callback', callback);
r.post('/oauth/:p/callback', express.urlencoded({ extended: false }), callback); // Apple: response_mode=form_post

// ---- the signed-in user's linked accounts ----
const me = express.Router();
me.use(requireUser);
me.get('/', (req, res) => {
  const u = get('SELECT pass FROM users WHERE id=?', req.user.id);
  res.json({ has_password: hasPass(u.pass), available: providers(),
    identities: all('SELECT provider,email,name,created_at,last_login FROM user_identities WHERE user_id=? ORDER BY id', req.user.id) });
});
me.delete('/:p', (req, res) => {
  const u = get('SELECT pass FROM users WHERE id=?', req.user.id);
  const mine = all('SELECT provider FROM user_identities WHERE user_id=?', req.user.id);
  if (!mine.some((x) => x.provider === req.params.p)) return res.status(404).json({ error: 'not_found' });
  if (!hasPass(u.pass) && mine.length <= 1) return res.status(400).json({ error: 'last_sign_in_method' }); // would lock the user out
  run('DELETE FROM user_identities WHERE user_id=? AND provider=?', req.user.id, req.params.p);
  audit(req, 'oauth.unlink', req.params.p);
  res.json({ ok: true });
});

// ---- admin ----
const admin = express.Router();
admin.use(requireAdmin);
const SECRETS = ['turnstile_secret', 'oauth_google_secret', 'oauth_discord_secret', 'oauth_apple_private_key'];
const PLAIN = ['captcha_mode', 'captcha_login', 'turnstile_site_key', 'register_open', 'oauth_google_enabled', 'oauth_google_client_id', 'oauth_discord_enabled', 'oauth_discord_client_id',
  'oauth_apple_enabled', 'oauth_apple_client_id', 'oauth_apple_team_id', 'oauth_apple_key_id'];
const adminView = (req) => ({ ...Object.fromEntries(PLAIN.map((k) => [k, setting(k) || ''])), ...Object.fromEntries(SECRETS.map((k) => [k + '_set', !!secret(k)])),
  redirect: Object.fromEntries(Object.keys(P).map((p) => [p, redirectUri(req, p)])), active: providers(), captcha_active: captchaMode(),
  stats: Object.fromEntries(Object.keys(P).map((p) => [p, get('SELECT COUNT(*) n FROM user_identities WHERE provider=?', p).n])) });
admin.get('/', (req, res) => res.json(adminView(req)));
admin.put('/', (req, res) => {
  const b = req.body || {};
  const ok = { captcha_mode: ['builtin', 'turnstile', 'off'], captcha_login: ['fail', 'always', 'never'] };
  for (const k of PLAIN) if (b[k] !== undefined) {
    let v = String(b[k]).trim().slice(0, 300);
    if (ok[k] && !ok[k].includes(v)) continue;
    if (/_enabled$|^register_open$/.test(k)) v = b[k] === true || v === '1' || v === 'true' ? '1' : '0';
    setS(k, v);
  }
  for (const k of SECRETS) if (typeof b[k] === 'string' && b[k].trim()) {
    const v = b[k].trim().slice(0, 8000);
    if (k === 'oauth_apple_private_key') { try { crypto.createPrivateKey(v); } catch { return res.status(400).json({ error: 'invalid_private_key' }); } }
    setS(k, encrypt(v));
  } else if (b[k] === null) setS(k, '');
  audit(req, 'auth.settings', '', Object.fromEntries(Object.entries(b).filter(([k]) => !SECRETS.includes(k))));
  res.json(adminView(req));
});

module.exports = { auth: r, me, admin, humanOk, captchaMode, providers };
