// Recharge cards (卡密): $1/$5/$10/$20/$50/$100 denominations, sold by customer service, redeemed by users.
// Security: 80-bit random codes, only an HMAC of each code is stored, plaintext is shown once at creation,
// redemption is atomic (a card can only be used once), failed attempts are rate-limited and logged.
const express = require('express');
const crypto = require('crypto');
const { all, get, run, now, setting, settingNum, addCredits, CARD_DENOMS } = require('./db');
const { requireUser, requireAdmin, cardHash, audit } = require('./auth');

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32: no I, L, O, U
function newCode() {
  const bytes = crypto.randomBytes(16); let s = '';
  for (let i = 0; i < 16; i++) s += ALPHABET[bytes[i] & 31]; // 16 x 5 bits = 80 bits of entropy
  return s.match(/.{4}/g).join('-');
}
// Accept codes typed with spaces, dashes, lowercase, or look-alike letters
const normalize = (c) => String(c || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
const creditsFor = (denom) => settingNum('card_credits_' + denom) || denom * settingNum('credits_per_usd');
const hint = (code) => normalize(code).slice(-4);

// ---------------- customer ----------------
const customer = express.Router();
customer.use(requireUser);
customer.get('/', (req, res) => res.json({
  denoms: CARD_DENOMS.map((d) => ({ denom: d, credits: creditsFor(d) })),
  support_contact: setting('support_contact') || '',
  history: all('SELECT serial, denom, credits, redeemed_at FROM cards WHERE redeemed_by=? ORDER BY redeemed_at DESC LIMIT 50', req.user.id),
}));
customer.post('/redeem', (req, res) => {
  const t = now(); const since = t - 15 * 60000;
  const ip = req.ip;
  const failsUser = get('SELECT COUNT(*) n FROM card_attempts WHERE user_id=? AND ok=0 AND created_at>?', req.user.id, since).n;
  const failsIp = get('SELECT COUNT(*) n FROM card_attempts WHERE ip=? AND ok=0 AND created_at>?', ip, since).n;
  const log = (ok, reason, h) => run('INSERT INTO card_attempts(user_id,ip,hint,ok,reason,created_at) VALUES(?,?,?,?,?,?)', req.user.id, ip, h || '', ok ? 1 : 0, reason, t);
  if (failsUser >= 5 || failsIp >= 20) { log(false, 'rate_limited'); return res.status(429).json({ error: 'too_many_attempts' }); }
  const code = normalize(req.body.code);
  if (!/^[0-9A-Z]{16}$/.test(code)) { log(false, 'malformed', code.slice(-4)); return res.status(400).json({ error: 'card_invalid' }); }
  const h = cardHash(code);
  const card = get('SELECT * FROM cards WHERE code_hash=?', h);
  if (!card) { log(false, 'not_found', hint(code)); return res.status(400).json({ error: 'card_invalid' }); }
  if (card.status === 'redeemed') { log(false, 'already_used', card.hint); return res.status(400).json({ error: 'card_used' }); }
  if (card.status !== 'active') { log(false, 'void', card.hint); return res.status(400).json({ error: 'card_invalid' }); }
  if (card.expires_at && card.expires_at < t) { log(false, 'expired', card.hint); return res.status(400).json({ error: 'card_expired' }); }
  // Atomic claim: only one request can flip active -> redeemed
  const x = run("UPDATE cards SET status='redeemed', redeemed_by=?, redeemed_at=?, redeem_ip=? WHERE id=? AND status='active'", req.user.id, t, ip, card.id);
  if (x.changes !== 1) { log(false, 'race', card.hint); return res.status(400).json({ error: 'card_used' }); }
  addCredits(req.user.id, card.credits, 'card', card.serial, 'card:' + card.id);
  log(true, 'ok', card.hint);
  res.json({ ok: true, serial: card.serial, denom: card.denom, credits: card.credits });
});

// ---------------- admin ----------------
const admin = express.Router();
admin.use(requireAdmin);
admin.get('/stats', (req, res) => {
  const day = now() - 864e5;
  res.json({
    denoms: CARD_DENOMS.map((d) => ({ denom: d, credits: creditsFor(d),
      ...get("SELECT COUNT(*) issued, SUM(status='redeemed') redeemed, SUM(status='active') active, SUM(status='void') void FROM cards WHERE denom=?", d) })),
    totals: get("SELECT COUNT(*) issued, COALESCE(SUM(denom),0) issued_usd, COALESCE(SUM(CASE WHEN status='redeemed' THEN denom END),0) redeemed_usd, COALESCE(SUM(CASE WHEN status='active' THEN denom END),0) active_usd, SUM(status='redeemed') redeemed FROM cards"),
    today: get('SELECT COUNT(*) n, COALESCE(SUM(denom),0) usd FROM cards WHERE redeemed_at>?', day),
    fails24h: get('SELECT COUNT(*) n FROM card_attempts WHERE ok=0 AND created_at>?', day).n,
    suspicious: all('SELECT a.user_id, u.email, COUNT(*) fails, MAX(a.created_at) last, GROUP_CONCAT(DISTINCT a.ip) ips FROM card_attempts a LEFT JOIN users u ON u.id=a.user_id WHERE a.ok=0 AND a.created_at>? GROUP BY a.user_id HAVING fails>=5 ORDER BY fails DESC LIMIT 20', day),
    support_contact: setting('support_contact') || '',
  });
});
admin.get('/batches', (req, res) => res.json(all("SELECT b.*, u.email creator, (SELECT COUNT(*) FROM cards c WHERE c.batch_id=b.id AND c.status='redeemed') redeemed, (SELECT COUNT(*) FROM cards c WHERE c.batch_id=b.id AND c.status='active') active FROM card_batches b LEFT JOIN users u ON u.id=b.created_by ORDER BY b.id DESC LIMIT 200")));
admin.post('/batches', (req, res) => {
  const denom = Number(req.body.denom); const qty = Math.floor(Number(req.body.qty));
  if (!CARD_DENOMS.includes(denom) || !(qty >= 1 && qty <= 1000)) return res.status(400).json({ error: 'invalid' });
  const credits = Math.floor(Number(req.body.credits)) || creditsFor(denom);
  const days = Math.floor(Number(req.body.expires_days)) || 0;
  const expires = days > 0 ? now() + days * 864e5 : null;
  const t = now(); const ymd = new Date(t).toISOString().slice(2, 10).replace(/-/g, '');
  const b = run('INSERT INTO card_batches(denom,qty,credits,note,expires_at,created_by,created_at) VALUES(?,?,?,?,?,?,?)', denom, qty, credits, String(req.body.note || '').slice(0, 200), expires, req.user.id, t);
  const batchId = Number(b.lastInsertRowid);
  const out = [];
  for (let i = 1; i <= qty; i++) {
    const serial = `${denom}U-${ymd}-${String(batchId).padStart(4, '0')}-${String(i).padStart(4, '0')}`;
    for (let tries = 0; tries < 5; tries++) { // regenerate on the (astronomically unlikely) hash collision
      const code = newCode();
      try { run('INSERT INTO cards(batch_id,serial,code_hash,hint,denom,credits,status,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?,?)', batchId, serial, cardHash(normalize(code)), hint(code), denom, credits, 'active', expires, t); out.push({ serial, code, denom, credits }); break; }
      catch (e) { if (!String(e.message).includes('UNIQUE') || tries === 4) throw e; }
    }
  }
  audit(req, 'cards.create', batchId, { denom, qty, credits, note: req.body.note });
  res.json({ batch_id: batchId, expires_at: expires, cards: out }); // plaintext codes are returned ONCE and never stored
});
admin.post('/batches/:id/void', (req, res) => {
  const x = run("UPDATE cards SET status='void' WHERE batch_id=? AND status='active'", req.params.id);
  audit(req, 'cards.void_batch', req.params.id, { count: x.changes }); res.json({ ok: true, count: x.changes });
});
admin.get('/', (req, res) => {
  const w = []; const p = [];
  if (req.query.status) { w.push('c.status=?'); p.push(req.query.status); }
  if (req.query.denom) { w.push('c.denom=?'); p.push(Number(req.query.denom)); }
  if (req.query.batch) { w.push('c.batch_id=?'); p.push(Number(req.query.batch)); }
  if (req.query.q) { w.push('(c.serial LIKE ? OR u.email LIKE ? OR c.hint=?)'); p.push(`%${req.query.q}%`, `%${req.query.q}%`, String(req.query.q).toUpperCase()); }
  res.json(all(`SELECT c.id,c.batch_id,c.serial,c.hint,c.denom,c.credits,c.status,c.expires_at,c.redeemed_at,c.redeem_ip,c.created_at,u.email redeemed_email FROM cards c LEFT JOIN users u ON u.id=c.redeemed_by ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY c.id DESC LIMIT 500`, ...p));
});
admin.post('/:id/void', (req, res) => { const x = run("UPDATE cards SET status='void' WHERE id=? AND status='active'", req.params.id); audit(req, 'cards.void', req.params.id); res.json({ ok: x.changes === 1 }); });
admin.get('/attempts', (req, res) => res.json(all('SELECT a.*, u.email FROM card_attempts a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 300')));
admin.get('/export.csv', (req, res) => {
  const rows = all('SELECT c.serial,c.denom,c.credits,c.status,c.created_at,c.expires_at,c.redeemed_at,u.email,c.redeem_ip FROM cards c LEFT JOIN users u ON u.id=c.redeemed_by ORDER BY c.id');
  const iso = (x) => (x ? new Date(x).toISOString() : '');
  const csv = ['serial,denom_usd,credits,status,created_at,expires_at,redeemed_at,redeemed_by,redeem_ip', ...rows.map((r_) => [r_.serial, r_.denom, r_.credits, r_.status, iso(r_.created_at), iso(r_.expires_at), iso(r_.redeemed_at), r_.email || '', r_.redeem_ip || ''].map((v) => `"${String(v).replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`).join(','))].join('\r\n');
  audit(req, 'cards.export', '', {}); res.type('text/csv').attachment('cards-status.csv').send(csv);
});

module.exports = { customer, admin, normalize, newCode };
