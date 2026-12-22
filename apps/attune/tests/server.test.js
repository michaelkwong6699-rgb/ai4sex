// Runs the real server on a free local port against a fake AI provider (nothing leaves this machine).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'attune-srv-'));
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 6000) { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) return v; await sleep(40); } }

const MIN = 60000;
let db, base, port, fake, fakeBase, admin;
const fakeState = { submits: 0, delay: 0, poll: 'processing', file: 200, llm: null };

before(async () => {
  fake = http.createServer((req, res) => {
    const json = (o, st = 200) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    let body = ''; req.on('data', (d) => { body += d; }); req.on('end', async () => {
      if (req.url === '/file.mp4') { fakeState.files = (fakeState.files || 0) + 1; if (fakeState.slowFile) await sleep(fakeState.slowFile); res.writeHead(fakeState.file); return res.end(Buffer.alloc(4096, 1)); }
      if (req.url === '/chat/completions') {
        const text = await fakeState.llm(JSON.parse(body));
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        return res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`);
      }
      if (req.method === 'POST') { fakeState.submits++; if (fakeState.delay) await sleep(fakeState.delay); return json(fakeState.noId ? { ok: true } : { id: 't' + fakeState.submits }); }
      return json({ status: fakeState.poll, video_url: fakeBase + '/file.mp4' });
    });
  });
  await new Promise((ok) => fake.listen(0, '127.0.0.1', ok));
  fakeBase = `http://127.0.0.1:${fake.address().port}`;
  port = await freePort();
  Object.assign(process.env, { DATA_DIR: DATA, PORT: String(port), HOST: '127.0.0.1', JOB_POLL_MS: '100', ADMIN_PASSWORD: 'test-admin-pass' });
  require('../server/index.js');
  db = require('../server/db');
  base = `http://127.0.0.1:${port}`;
  await until(() => fetch(base + '/api/gifts').then((r) => r.ok, () => false));
  const sid = db.get("SELECT id FROM users WHERE role='admin'").id;
  admin = { id: sid, token: require('../server/auth').newSession(sid) };
  for (const cap of ['video', 'talking', 'llm']) db.run("INSERT INTO upstreams(capability,adapter,name,base_url,model,extra,secret_enc,last4,priority,enabled,unit,unit_cost,created_at) VALUES(?,'openai_compat',?,?,'m','{}','','',1,?,'call',0,?)", cap, cap, fakeBase, cap === 'llm' ? 0 : 1, db.now());
  db.run("INSERT OR REPLACE INTO settings(key,value) VALUES('public_url',?)", base);
});
after(() => { setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); fake.close(); });

function user(credits = 1000) {
  const auth = require('../server/auth');
  const id = auth.createUser({ email: `u${Math.random().toString(36).slice(2)}@t.test`, password: 'password1' });
  db.addCredits(id, credits - db.balance(id), 'test');
  return { id, token: auth.newSession(id) };
}
const call = (u, method, p, body) => fetch(base + '/api' + p, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + u.token }, body: body === undefined ? undefined : JSON.stringify(body) });
const character = (u) => Number(db.run("INSERT INTO characters(user_id,name,created_at) VALUES(?,'Host',?)", u.id, db.now()).lastInsertRowid);
const clip = (c, status, ago, job = {}) => Number(db.run("INSERT INTO clips(character_id,tag,status,job,created_at) VALUES(?,'idle',?,?,?)", c, status, JSON.stringify(job), db.now() - ago).lastInsertRowid);
const upId = (cap) => db.get('SELECT id FROM upstreams WHERE capability=?', cap).id;
const paidJob = (u, status, ago, cost = 50, paid = true) => {
  const id = Number(db.run("INSERT INTO jobs(user_id,kind,title,params,status,cost,upstream,created_at) VALUES(?,'video','t','{}',?,?,?,?)", u.id, status, cost, JSON.stringify({ upstream_id: upId('video'), task_id: 'x' }), db.now() - ago).lastInsertRowid);
  if (paid) db.spend(u.id, cost, 'video_job', 'job:' + id, 'job:' + id);
  return id;
};
function project(u, extra = {}) {
  const model = Number(db.run("INSERT INTO models(kind,name,model,upstream_id,max_sec,credits,enabled,sort,created_at) VALUES('video','M','m',?,30,10,1,0,?)", upId('video'), db.now()).lastInsertRowid);
  const shots = ['aa', 'bb'].map((id) => ({ id, duration: 4, prompt: 'p', characters: [], dialogue: [] }));
  const eps = [1, 2].map((no) => ({ no, title: 'E' + no, summary: 's', shots: no === 1 ? shots : [], script: null, target_seconds: 60 }));
  const id = Number(db.run("INSERT INTO dr_projects(user_id,title,source_chars,settings,bible,episodes,created_at,updated_at) VALUES(?,'P',100,?,'{}',?,?,?)", u.id, JSON.stringify({ video_model_id: model, ...extra }), JSON.stringify(eps), db.now(), db.now()).lastInsertRowid);
  return { id, model };
}
const eps = (id) => JSON.parse(db.get('SELECT episodes FROM dr_projects WHERE id=?', id).episodes);

test('a clip that never finishes is refunded when it is given up', async () => {
  fakeState.poll = 'processing';
  const u = user(100), id = clip(character(u), 'generating', 31 * MIN, { upstream_id: upId('video'), task_id: 'x' });
  db.spend(u.id, 40, 'action_clip', 'clip:' + id, 'clip:' + id);
  await sleep(500); // still being made: nothing may be written off without giving the credits back
  const st = db.get('SELECT status FROM clips WHERE id=?', id).status;
  assert.ok(st === 'generating' || db.balance(u.id) === 100, `clip ${st}, balance ${db.balance(u.id)}`);
  db.run('UPDATE clips SET created_at=? WHERE id=?', db.now() - 61 * MIN, id);
  await until(() => db.balance(u.id) === 100);
  assert.equal(db.get('SELECT status FROM clips WHERE id=?', id).status, 'failed');
  assert.equal(db.balance(u.id), 100);
});

test('a clip cut off by a restart while submitting is refunded', async () => {
  const u = user(100), id = clip(character(u), 'submitting', 20 * MIN);
  db.spend(u.id, 40, 'action_clip', 'clip:' + id, 'clip:' + id);
  await until(() => db.balance(u.id) === 100);
  assert.equal(db.balance(u.id), 100);
  assert.equal(db.get('SELECT status FROM clips WHERE id=?', id).status, 'failed');
});

test('a refund that could not be written goes through the replaceable ledger and is retried until it lands, once', async () => {
  const u = user(100), real = db.addCredits; let failures = 0;
  db.addCredits = (id, delta, reason, ...rest) => { if (reason === 'refund' && failures < 3) { failures++; return false; } return real(id, delta, reason, ...rest); }; // the outside ledger is down for a while
  try {
    paidJob(u, 'queued', 11 * MIN);
    assert.equal(db.balance(u.id), 50);
    assert.ok(await until(() => db.balance(u.id) === 100), `balance ${db.balance(u.id)}`);
    assert.equal(failures, 3);
    await sleep(400);
    assert.equal(db.balance(u.id), 100);
  } finally { db.addCredits = real; }
});

test('a paid job cut off while queued is refunded; an unpaid one gets nothing', async () => {
  const u = user(100), a = paidJob(u, 'queued', 20 * MIN), b = paidJob(u, 'queued', 20 * MIN, 50, false);
  await until(() => db.balance(u.id) === 100);
  await sleep(300);
  assert.equal(db.balance(u.id), 100);
  for (const id of [a, b]) assert.equal(db.get('SELECT status FROM jobs WHERE id=?', id).status, 'failed');
});

test('a result that cannot be downloaded is never saved as a video, and is refunded in the end', async () => {
  fakeState.poll = 'succeeded'; fakeState.file = 404;
  const u = user(100), id = paidJob(u, 'running', 5 * MIN);
  await sleep(500);
  assert.equal(db.get('SELECT status FROM jobs WHERE id=?', id).status, 'running', 'an error page is not a video');
  db.run('UPDATE jobs SET created_at=? WHERE id=?', db.now() - 61 * MIN, id);
  await until(() => db.balance(u.id) === 100);
  assert.equal(db.balance(u.id), 100);
  fakeState.poll = 'processing'; fakeState.file = 200;
});

test('rendering shots cannot overspend or render the same shot twice', async () => {
  const u = user(80), p = project(u); // two shots x 4 s x 10 credits = 80
  fakeState.delay = 150; fakeState.submits = 0;
  const rs = await Promise.all([1, 2, 3].map(() => call(u, 'POST', `/director/projects/${p.id}/render`, { episodes: 'all' })));
  fakeState.delay = 0;
  assert.equal(rs.filter((r) => r.ok).length, 1, rs.map((r) => r.status).join());
  assert.equal(fakeState.submits, 2);
  assert.equal(db.balance(u.id), 0);
});

test('a shot is paid for before the provider is called', async () => {
  const u = user(80), p = project(u); let seen = null;
  fakeState.delay = 200;
  const r = call(u, 'POST', `/director/projects/${p.id}/render`, { shots: ['aa'] });
  await sleep(100); seen = db.balance(u.id);
  await r; fakeState.delay = 0;
  assert.equal(seen, 40);
});

test('pressing "go live" twice bills one minute once', async () => {
  const u = user(1000), c = character(u);
  db.run("INSERT OR REPLACE INTO settings(key,value) VALUES('credits_per_live_minute','10')");
  const room = await (await call(u, 'POST', '/rooms', { character_id: c })).json();
  await call(u, 'POST', `/rooms/${room.id}/start`); await call(u, 'POST', `/rooms/${room.id}/start`);
  assert.equal(db.balance(u.id), 990);
  await call(u, 'POST', `/rooms/${room.id}/stop`);
});

test('edits made while the AI writes a script are kept', async () => {
  const u = user(1000), p = project(u);
  db.run("UPDATE upstreams SET enabled=1 WHERE capability='llm'");
  let release; const gate = new Promise((r) => { release = r; });
  fakeState.llm = async () => { await gate; return JSON.stringify({ scenes: [{ heading: 'INT', blocks: [{ t: 'action', text: 'x' }] }] }); };
  assert.equal((await call(u, 'POST', `/director/projects/${p.id}/script`, { episodes: [1] })).status, 200);
  await call(u, 'PUT', `/director/projects/${p.id}/episodes/2`, { title: 'renamed by hand' });
  release();
  await until(() => eps(p.id)[0].script);
  assert.ok(eps(p.id)[0].script);
  assert.equal(eps(p.id)[1].title, 'renamed by hand');
  db.run("UPDATE upstreams SET enabled=0 WHERE capability='llm'");
});

test('a script step cut off by a restart can be refunded', async () => {
  const u = user(1000), p = project(u);
  db.run("UPDATE upstreams SET enabled=1 WHERE capability='llm'");
  let release; const gate = new Promise((r) => { release = r; });
  fakeState.llm = async () => { await gate; return '{"scenes":[]}'; };
  await call(u, 'POST', `/director/projects/${p.id}/script`, { episodes: [1] });
  await sleep(100);
  const spent = 1000 - db.balance(u.id);
  const busy = JSON.parse(db.get('SELECT busy FROM dr_projects WHERE id=?', p.id).busy);
  release(); await sleep(200);
  db.run("UPDATE upstreams SET enabled=0 WHERE capability='llm'");
  assert.ok(spent > 0);
  assert.equal(busy.charged?.cost, spent, 'the task state must remember what was charged');
});

test('malformed input gets a 4xx, not a server error', async () => {
  const u = user(), c = character(u);
  assert.ok((await call(u, 'POST', `/characters/${c}/clips/reorder`, { ids: 'abc' })).status < 500);
  assert.ok((await call(u, 'POST', '/kbs', { name: { a: 1 } })).status < 500);
  assert.ok((await call(u, 'POST', '/rooms', { character_id: c, name: { a: 1 } })).status < 500);
  assert.ok((await call(u, 'POST', '/widgets', { character_id: c, name: ['x'], domains: { a: 1 } })).status < 500);
});

test('a slow download is saved once, not once per poll round', async () => {
  db.run("UPDATE jobs SET status='failed' WHERE status='running'"); db.run("UPDATE clips SET status='failed' WHERE status='generating'"); // leftovers of the tests above
  fakeState.poll = 'succeeded'; fakeState.slowFile = 450; fakeState.files = 0;
  const u = user(100), id = paidJob(u, 'running', 1 * MIN);
  await until(() => db.get('SELECT status FROM jobs WHERE id=?', id).status === 'done');
  await sleep(500);
  assert.equal(fakeState.files, 1);
  assert.equal(db.balance(u.id), 50);
  fakeState.poll = 'processing'; fakeState.slowFile = 0;
});

test('a provider answer without a task id is a failed, refunded job', async () => {
  const u = user(80), p = project(u);
  fakeState.noId = true;
  await call(u, 'POST', `/director/projects/${p.id}/render`, { shots: ['aa'] });
  fakeState.noId = false;
  assert.equal(db.balance(u.id), 80);
  assert.equal(db.get("SELECT status FROM jobs WHERE user_id=? ORDER BY id DESC", u.id).status, 'failed');
});

test('going live again after a server restart does not charge the same minute twice', async () => {
  const u = user(1000), c = character(u); const { getRoom, dropRoom } = require('../server/engine/room');
  const room = await (await call(u, 'POST', '/rooms', { character_id: c })).json();
  await call(u, 'POST', `/rooms/${room.id}/start`);
  const live = getRoom(room.id); clearInterval(live.timer); clearInterval(live.billTimer); live.billTimer = null; // what a restart leaves behind: status 'live', no timers
  live.start();
  assert.equal(db.balance(u.id), 990);
  dropRoom(room.id);
});

const unbuilt = !fs.existsSync(path.join(ROOT, 'web/dist/index.html')) && 'the web app is not built (npm run build)';
test('a missing build file is a 404, never the HTML page', { skip: unbuilt }, async () => {
  const r = await fetch(base + '/assets/index-old.js');
  assert.equal(r.status, 404);
  assert.doesNotMatch(r.headers.get('content-type'), /html/);
  for (const bad of ['/assets/..%2f..%2f..%2fserver%2findex.js', '/..%2f..%2fserver/db.js']) assert.doesNotMatch(await (await fetch(base + bad)).text(), /require\(/);
});

test('build files are compressed and cached for good', { skip: unbuilt }, async () => {
  const html = await (await fetch(base + '/')).text();
  const js = html.match(/\/assets\/[^"]+\.js/)[0];
  const r = await fetch(base + js, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(r.headers.get('content-encoding'), 'gzip');
  assert.match(r.headers.get('cache-control'), /immutable/);
  assert.equal(await r.text(), fs.readFileSync(path.join(ROOT, 'web', 'dist', js), 'utf8'));
  assert.match((await fetch(base + '/')).headers.get('cache-control'), /no-cache|max-age=0/);
});

// a separate process: the bug is that one odd message ends it
for (const [name, frame] of [['a "null" message', 'null'], ['an oversized message', 'x'.repeat(20000)]]) {
  test(`${name} from a viewer does not take the server down`, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'attune-ws-')); const p = await freePort();
    const env = { ...process.env, DATA_DIR: dir, PORT: String(p), HOST: '127.0.0.1' };
    const child = spawn(process.execPath, ['--no-warnings', 'server/index.js'], { cwd: ROOT, env, stdio: 'ignore' });
    let exited = false; child.on('exit', () => { exited = true; });
    try {
      const url = `http://127.0.0.1:${p}`;
      assert.ok(await until(() => fetch(url + '/api/gifts').then((r) => r.ok, () => false)));
      const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(path.join(dir, 'app.db'));
      d.exec("INSERT INTO rooms(id,user_id,character_id,name,created_at) VALUES('r1',1,0,'R',0)"); d.close();
      const { WebSocket } = require('ws'); const ws = new WebSocket(`ws://127.0.0.1:${p}/ws?room=r1`);
      ws.on('error', () => {}); await new Promise((ok) => ws.on('open', ok));
      ws.send(frame); await sleep(400);
      assert.equal(exited, false, 'server process ended');
      assert.ok((await fetch(url + '/api/gifts')).ok);
      ws.terminate();
    } finally { child.kill(); }
  });
}
