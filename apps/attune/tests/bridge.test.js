// 嵌入模式自测:起一个真的知音服务,连到一个假的 Ai4Sex 接口(只在本机)。
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { fork } = require('child_process');

// 知音用同步请求调 Ai4Sex,所以假接口必须在另一个进程里
if (process.argv[2] === 'fake-ai4sex') {
  const ops = [];
  let down = 0;
  require('http').createServer((req, res) => {
    let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
      const json = (o, st = 200) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url === '/ops') return json(ops);
      if (req.url === '/down') { down = 2; return json({}); }
      if (req.url.startsWith('/internal/attune/balance/')) return json({ balance: 1000 });
      if (req.url === '/internal/attune/ledger') { const b = JSON.parse(body); if (b.delta > 0 && down-- > 0) return json({ error: 'busy' }, 503); ops.push(b); return json({ ok: true, balance: 1000 }); }
      if (req.url.startsWith('/internal/attune/user/')) return json({ status: 'active', tier: 'gold', features: { live: true, create: true }, limits: { hosts: 5 }, required: {}, balance: 1000 });
      json({}, 404);
    });
  }).listen(0, '127.0.0.1', function () { process.send(this.address().port); });
  return;
}

const SECRET = 'bridge-test-secret';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fake, fakeBase, base, db;
before(async () => {
  fake = fork(__filename, ['fake-ai4sex'], { execArgv: [], env: { ...process.env, NODE_TEST_CONTEXT: '' } });
  fakeBase = `http://127.0.0.1:${await new Promise((ok) => fake.once('message', ok))}`;
  const port = await new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  Object.assign(process.env, { DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'attune-bridge-')), PORT: String(port), ATTUNE_PORT: String(port), HOST: '127.0.0.1', JOB_POLL_MS: '100',
    ADMIN_PASSWORD: 'test-admin-pass', AI4SEX_BRIDGE_URL: fakeBase, AI4SEX_WEB_URL: 'http://web.test', ATTUNE_BRIDGE_SECRET: SECRET });
  require('../server/index.js');
  db = require('../server/db');
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100 && !(await fetch(base + '/api/bridge/info').then((r) => r.ok, () => false)); i++) await sleep(50);
});
after(() => { fake.kill(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

const uid = crypto.randomUUID();
async function sso() {
  const body = Buffer.from(JSON.stringify({ uid, role: 'member', name: 'Mia', lang: 'en', n: crypto.randomUUID(), exp: Date.now() + 60000 })).toString('base64url');
  const t = `${body}.${crypto.createHmac('sha256', SECRET).update(body).digest('hex')}`;
  const r = await fetch(`${base}/api/bridge/sso?t=${t}`);
  assert.equal(r.status, 200);
  return r.headers.get('set-cookie').split(';')[0];
}
const me = async (cookie) => (await fetch(base + '/api/me', { headers: { cookie } })).status;

test('退出登录后,原来的会话立刻失效', async () => {
  const cookie = await sso();
  assert.equal(await me(cookie), 200);
  await fetch(base + '/api/auth/logout', { method: 'POST', headers: { cookie } });
  assert.equal(await me(cookie), 401);
});

test('失败的任务把积分退回 Ai4Sex 账本;接口暂时不可用时会再试,且只退一次', async () => {
  await sso();
  const u = db.get('SELECT id FROM users WHERE source=?', 'ai4sex:' + uid);
  const id = Number(db.run("INSERT INTO jobs(user_id,kind,title,params,status,cost,created_at) VALUES(?,'video','t','{}','queued',50,?)", u.id, db.now()).lastInsertRowid);
  await fetch(fakeBase + '/down');
  db.spend(u.id, 50, 'video_job', 'job:' + id, 'job:' + id);
  db.run('UPDATE jobs SET created_at=? WHERE id=?', db.now() - 11 * 60000, id); // 提交到一半服务器重启了
  await sleep(1200);
  const ops = (await (await fetch(fakeBase + '/ops')).json()).map((o) => [o.userId, o.delta, o.idem]);
  assert.deepEqual(ops, [[uid, -50, 'job:' + id], [uid, 50, 'refund:job:' + id]]);
});
