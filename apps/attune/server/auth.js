const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { get, run, now, DATA_DIR, setting, addCredits } = require('./db');

// ---- secret key for encrypting upstream API keys (AES-256-GCM) ----
const keyFile = path.join(DATA_DIR, 'secret.key');
let MASTER = process.env.APP_SECRET ? crypto.createHash('sha256').update(process.env.APP_SECRET).digest() : null;
if (!MASTER) {
  if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  MASTER = Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'hex');
}
// Keyed hash for recharge-card codes: the database never stores a usable code.
const CARD_KEY = crypto.createHash('sha256').update(Buffer.concat([MASTER, Buffer.from('recharge-card-v1')])).digest();
const cardHash = (code) => crypto.createHmac('sha256', CARD_KEY).update(code).digest('hex');
function encrypt(text) {
  if (!text) return '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', MASTER, iv);
  const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
}
function decrypt(blob) {
  if (!blob) return '';
  const [iv, tag, enc] = blob.split('.').map((s) => Buffer.from(s, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', MASTER, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

// ---- passwords ----
function hashPass(p) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(p, salt, 32).toString('hex');
}
// accounts made with Google / Apple / Discord have no password ("!"); a dummy hash keeps the timing the same
const DUMMY = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:' + '0'.repeat(64);
const hasPass = (stored) => /^[0-9a-f]{32}:[0-9a-f]{64}$/.test(String(stored || ''));
function checkPass(p, stored) {
  const ok = hasPass(stored);
  const [salt, h] = (ok ? String(stored) : DUMMY).split(':');
  const x = crypto.scryptSync(String(p), salt, 32).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(x), Buffer.from(h)) && ok;
}

const LANGS = ['zh', 'en', 'ms', 'id', 'vi', 'th', 'ja', 'ko', 'es', 'fr'];
function createUser({ email, password, name, role = 'customer', lang = 'zh', region = '', source = '' }) {
  const r = run('INSERT INTO users(email,pass,name,role,lang,region,source,created_at,last_seen) VALUES(?,?,?,?,?,?,?,?,?)',
    email.toLowerCase().trim(), password ? hashPass(password) : '!', String(name || email.split('@')[0]).slice(0, 60), role, LANGS.includes(lang) ? lang : 'zh',
    String(region || '').slice(0, 60), String(source || '').slice(0, 30), now(), now());
  const id = Number(r.lastInsertRowid);
  const bonus = Number(setting('signup_bonus')) || 0;
  if (bonus && role === 'customer') addCredits(id, bonus, 'signup_bonus', '', 'signup:' + id);
  return id;
}

// sessions: only a hash of the token is stored (a copied database cannot be used to sign in); 30-day lifetime
const SESSION_MS = 30 * 864e5;
const tokHash = (t) => 'h:' + crypto.createHash('sha256').update(String(t)).digest('hex');
function newSession(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  run('INSERT INTO sessions(token,user_id,created_at) VALUES(?,?,?)', tokHash(token), userId, now());
  return token;
}
const dropSession = (t) => run('DELETE FROM sessions WHERE token IN (?,?)', tokHash(t), String(t));
// sign-in cookie: httpOnly, SameSite=Lax, Secure when the site is served over https
const setSession = (req, res, token) => res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: !!req.secure, maxAge: SESSION_MS, path: '/' });

// [Ai4Sex 桥接] 嵌入模式用 atsid,避免和 Ai4Sex 的 sid 冲突(本机开发时同一个 localhost)
const SESSION_COOKIE = process.env.ATTUNE_SESSION_COOKIE || (process.env.AI4SEX_BRIDGE_URL ? 'atsid' : 'sid');
function readToken(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + SESSION_COOKIE + '=([a-f0-9]+)'));
  return m ? m[1] : null;
}
function userFromReq(req) {
  const t = readToken(req);
  if (!t) return null;
  const s = get('SELECT user_id,created_at FROM sessions WHERE token IN (?,?)', tokHash(t), t);
  if (!s) return null;
  if (now() - Number(s.created_at || 0) > SESSION_MS) { dropSession(t); return null; }
  const u = get('SELECT id,email,name,role,status,lang,plan,last_seen FROM users WHERE id=?', s.user_id);
  if (!u || u.status !== 'active') return null;
  return u;
}
const requireUser = (req, res, next) => {
  const u = userFromReq(req);
  if (!u) return res.status(401).json({ error: 'unauthorized' });
  req.user = u;
  if (now() - Number(u.last_seen || 0) > 60000) run('UPDATE users SET last_seen=? WHERE id=?', now(), u.id); // once a minute is enough
  next();
};
const requireAdmin = (req, res, next) => requireUser(req, res, () => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'forbidden' });
  next();
});

function audit(req, action, target, detail) {
  run('INSERT INTO audit(actor_id,action,target,detail,ip,created_at) VALUES(?,?,?,?,?,?)',
    req.user ? req.user.id : null, action, String(target ?? ''), typeof detail === 'string' ? detail : JSON.stringify(detail ?? {}), req.ip, now());
}

// Seed first admin
if (!get("SELECT id FROM users WHERE role='admin'")) {
  const email = process.env.ADMIN_EMAIL || 'admin@example.com';
  // no fixed default password: a random one is generated and saved (owner-readable only) unless ADMIN_PASSWORD is set
  const given = process.env.ADMIN_PASSWORD;
  if (given && given.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters');
  const pw = given || crypto.randomBytes(9).toString('base64url');
  createUser({ email, password: pw, name: 'Admin', role: 'admin' });
  if (given) console.log(`[setup] Admin account created: ${email} (password from ADMIN_PASSWORD)`);
  else {
    const f = path.join(DATA_DIR, 'admin-login.txt');
    fs.writeFileSync(f, `Admin: ${email}\nPassword: ${pw}\n\nChange it after the first login (账号设置 → 修改密码), then delete this file.\n`, { mode: 0o600 });
    console.log(`[setup] Admin account created: ${email} / ${pw}  (also saved in ${f}; change it after first login)`);
  }
}

// keep the sessions table small
setInterval(() => run('DELETE FROM sessions WHERE created_at<?', now() - SESSION_MS), 6 * 3600000).unref();

module.exports = { SESSION_COOKIE, cardHash, encrypt, decrypt, hashPass, checkPass, hasPass, createUser, newSession, dropSession, setSession, userFromReq, requireUser, requireAdmin, audit, readToken, tokHash, LANGS };
