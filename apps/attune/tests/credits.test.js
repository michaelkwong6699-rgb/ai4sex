// Run with `npm test`. Uses a throw-away DATA_DIR; no network, no open ports.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'attune-test-'));
delete process.env.ADMIN_PASSWORD;
const db = require('../server/db');
const auth = require('../server/auth'); // seeds the first admin on load

const newUser = (credits) => {
  const id = auth.createUser({ email: `u${Math.random().toString(36).slice(2)}@t.test`, password: 'password1', role: 'customer' });
  const have = db.balance(id);
  if (credits !== have) db.addCredits(id, credits - have, 'test', '', null);
  return id;
};

test('spend() refuses to overdraw and charges each idempotency key once', () => {
  const u = newUser(10);
  assert.equal(db.spend(u, 6, 'x', 'r', 'k1'), true);
  assert.equal(db.balance(u), 4);
  assert.throws(() => db.spend(u, 6, 'x', 'r', 'k2'), (e) => e.code === 402 && e.message === 'insufficient_credits');
  assert.equal(db.balance(u), 4);
  assert.equal(db.spend(u, 4, 'x', 'r', 'k1'), false, 'same idem key is not charged twice');
  assert.equal(db.balance(u), 4);
  assert.equal(db.spend(u, 0, 'x', 'r', 'free'), true);
});

// The bug: "check balance -> await upstream -> charge" let N parallel requests all pass the check.
// The pattern used now: spend() before the first await, refund on failure.
test('parallel requests cannot spend the same credits twice', async () => {
  const fakeUpstream = () => new Promise((r) => setTimeout(r, 5));
  const u = newUser(20);
  let accepted = 0, refused = 0;
  await Promise.all(Array.from({ length: 10 }, (_, i) => (async () => {
    try { db.spend(u, 20, 'video_job', 'job:' + i, 'job:par:' + i); } catch (e) { if (e.code === 402) { refused++; return; } throw e; }
    await fakeUpstream();
    accepted++;
  })()));
  assert.equal(accepted, 1);
  assert.equal(refused, 9);
  assert.equal(db.balance(u), 0);
});

test('a refund after a failed submit restores the balance exactly once', () => {
  const u = newUser(30);
  db.spend(u, 30, 'video_job', 'job:77', 'job:77');
  db.addCredits(u, 30, 'refund', 'job:77', 'refund:job:77');
  db.addCredits(u, 30, 'refund', 'job:77', 'refund:job:77'); // the poller may try again later
  assert.equal(db.balance(u), 30);
});

test('first admin gets a random password saved for the owner only', () => {
  const f = path.join(process.env.DATA_DIR, 'admin-login.txt');
  const txt = fs.readFileSync(f, 'utf8');
  const pw = txt.match(/Password: (\S+)/)[1];
  assert.notEqual(pw, 'admin123456');
  assert.ok(pw.length >= 12);
  if (process.platform !== 'win32') assert.equal(fs.statSync(f).mode & 0o077, 0, 'file must not be readable by group/others');
  const admin = db.get("SELECT * FROM users WHERE role='admin'");
  assert.ok(auth.checkPass(pw, admin.pass));
  assert.equal(auth.checkPass('admin123456', admin.pass), false);
});

test('passwords: wrong, empty and OAuth-only accounts never match', () => {
  const h = auth.hashPass('correct horse');
  assert.ok(auth.checkPass('correct horse', h));
  assert.equal(auth.checkPass('wrong', h), false);
  assert.equal(auth.checkPass('', '!'), false);
  assert.equal(auth.checkPass('anything', ''), false);
});

test('upstream secrets round-trip through AES-GCM and detect tampering', () => {
  const blob = auth.encrypt('sk-secret-123');
  assert.equal(auth.decrypt(blob), 'sk-secret-123');
  const [iv, tag, enc] = blob.split('.');
  const bad = Buffer.from(enc, 'base64'); bad[0] ^= 1;
  assert.throws(() => auth.decrypt([iv, tag, bad.toString('base64')].join('.')));
});

test('top-up tx hashes: only well-formed ids are accepted, normalised per chain', () => {
  const { normTxHash } = require('../server/routes');
  const h = 'AB'.repeat(32);
  assert.equal(normTxHash('USDT-TRC20', h), 'ab'.repeat(32));
  assert.equal(normTxHash('USDT-TRC20', '0x' + h), 'ab'.repeat(32));
  assert.equal(normTxHash('USDT-BEP20', h), '0x' + 'ab'.repeat(32));
  assert.equal(normTxHash('ETH', '  0X' + h + ' '), '0x' + 'ab'.repeat(32));
  assert.equal(normTxHash('BTC', 'xyz'), '');
  assert.equal(normTxHash('BTC', h + 'ff'), '');
  assert.equal(normTxHash('BTC', ''), '');
});

test('balance and chat-history lookups use an index, not a table scan', () => {
  const plan = (sql, ...a) => db.all('EXPLAIN QUERY PLAN ' + sql, ...a).map((r) => r.detail).join(' ');
  assert.match(plan('SELECT COALESCE(SUM(delta),0) b FROM ledger WHERE user_id=?', 1), /USING (COVERING )?INDEX/);
  assert.match(plan('SELECT * FROM sessions WHERE user_id=?', 1), /USING (COVERING )?INDEX/);
  assert.match(plan('SELECT * FROM events WHERE room_id=? AND created_at>?', 'r', 0), /USING (COVERING )?INDEX/);
  assert.match(plan('SELECT role,text FROM cs_messages WHERE widget_id=? AND visitor=? ORDER BY id DESC LIMIT 8', 'w', 'v'), /USING (COVERING )?INDEX/);
});

test('rate limits live in the database, so a restart does not reset them', () => {
  const k = 'test:' + Math.random();
  for (let i = 0; i < 3; i++) assert.equal(db.rate.take(k, 60000, 3), true);
  assert.equal(db.rate.take(k, 60000, 3), false);
  assert.equal(db.rate.count(k, 60000), 3);
  // a second connection to the same file (what a restarted or second process sees) gets the same count
  const { DatabaseSync } = require('node:sqlite');
  const other = new DatabaseSync(path.join(process.env.DATA_DIR, fs.readdirSync(process.env.DATA_DIR).find((f) => /\.(db|sqlite)$/.test(f))));
  assert.equal(other.prepare('SELECT COUNT(*) n FROM rate_hits WHERE key=?').get(k).n, 3);
  other.close();
  db.rate.clear(k);
  assert.equal(db.rate.count(k, 60000), 0);
});
