// 演员助手 / 片场助手 — actor & set assistant.
// - Platform library: character cards and 3D cutaway set sheets uploaded by the admin. Users pay credits once to use one;
//   they only ever see a watermarked, down-scaled preview. Upstream models get the original through a short-lived signed link.
// - Generation: the user picks sheet elements, uploads up to N prompt images (admin limit, total size limit) and an image model;
//   the backend builds the layout prompt (engine/sheets.js) and calls the image upstream bound to that model.
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { all, get, run, now, J, setting, settingNum, balance, addCredits, DATA_DIR } = require('./db');
const { requireUser, requireAdmin, audit } = require('./auth');
const up = require('./engine/upstream');
const S = require('./engine/sheets');
const U = require('./uploads');

const UP = path.join(DATA_DIR, 'uploads');
const LIB = path.join(DATA_DIR, 'library'); // never served statically
fs.mkdirSync(LIB, { recursive: true });
const IMG_EXT = /\.(jpe?g|png|webp)$/i;
const KINDS = ['actor', 'set'];
const pub = () => String(setting('public_url') || '').replace(/\/$/, '');
const rid = (ext) => crypto.randomBytes(10).toString('hex') + ext;
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => res.status(typeof e.code === 'number' ? e.code : 500).json({ error: String(e.message || e) }));
const limits = () => ({ max_images: Math.max(1, Math.min(14, settingNum('asset_max_images') || 5)), max_mb: Math.max(1, Math.min(500, settingNum('asset_upload_max_mb') || 30)) });

// ---------- signed links for library originals ----------
const sign = (id, exp) => crypto.createHmac('sha256', String(setting('lib_secret') || 'x')).update(`${id}.${exp}`).digest('hex').slice(0, 32);
function refUrl(file, base = pub()) {
  if (String(file).startsWith('lib:')) { const id = Number(String(file).slice(4)); const exp = Math.floor(Date.now() / 1000) + 6 * 3600; return `${base}/media/lib/${id}?e=${exp}&s=${sign(id, exp)}`; }
  return `${base}/media/uploads/${file}`;
}
const media = express.Router();
media.get('/:id', (req, res) => {
  const id = Number(req.params.id), exp = Number(req.query.e), s = Buffer.from(String(req.query.s || ''));
  const want = Buffer.from(id && exp ? sign(id, exp) : '');
  if (!id || !exp || exp < Date.now() / 1000 || s.length !== want.length || !crypto.timingSafeEqual(s, want)) return res.status(404).end();
  const a = get("SELECT file FROM assets WHERE id=? AND scope='library'", id);
  if (!a) return res.status(404).end();
  res.set({ 'Cache-Control': 'private, max-age=300', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff' });
  res.sendFile(path.join(LIB, a.file));
});

// ---------- watermarked preview (max 960 px, tiled text) ----------
const FONT = ['/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'].find((f) => fs.existsSync(f));
function makePreview(src, out) {
  const mark = '知音 Attune · 预览 PREVIEW   ';
  const line = mark.repeat(8).replace(/:/g, '\\:');
  const rows = Array.from({ length: 9 }, (_, i) => `drawtext=${FONT ? `fontfile='${FONT}':` : ''}text='${line}':fontsize=h/26:fontcolor=white@0.30:borderw=1:bordercolor=black@0.18:x=-${(i % 3) * 90}:y=h*${i}/9+h/40`).join(',');
  const vf = `scale='min(960,iw)':'min(960,ih)':force_original_aspect_ratio=decrease,${rows}`;
  const r = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', src, '-vf', vf, '-frames:v', '1', '-q:v', '5', out], { timeout: 60000 });
  if (r.status === 0 && fs.existsSync(out)) return true;
  // no ffmpeg / no font: at least down-scale; never fall back to the original
  const r2 = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', src, '-vf', "scale='min(480,iw)':-2", '-frames:v', '1', '-q:v', '12', out], { timeout: 60000 });
  return r2.status === 0 && fs.existsSync(out);
}

// ---------- shapes sent to the browser ----------
const libOut = (a, unlocked) => ({ id: a.id, scope: 'library', kind: a.kind, sub: a.sub, title: a.title, description: a.description, tags: a.tags ? a.tags.split(',').map((x) => x.trim()).filter(Boolean) : [],
  price: a.price, preview_url: `/api/assets/${a.id}/preview`, unlocked: !!unlocked, download: false, created_at: a.created_at });
const mineOut = (a) => ({ id: a.id, scope: 'user', kind: a.kind, sub: a.sub, title: a.title, description: a.description, status: a.status, error: a.error, cost: a.cost,
  url: a.file ? '/media/uploads/' + a.file : '', preview_url: a.file ? '/media/uploads/' + a.file : '', download: true, params: J(a.params, {}), created_at: a.created_at, finished_at: a.finished_at });
const imageModels = () => all("SELECT m.id,m.name,m.credits,m.note FROM models m JOIN upstreams u ON u.id=m.upstream_id AND u.enabled=1 WHERE m.kind='image' AND m.enabled=1 ORDER BY m.sort,m.id");

// ---------- customer API (/api/assets) ----------
const r = express.Router();
r.use(requireUser);
const uploadImgs = multer({
  storage: multer.diskStorage({ destination: UP, filename: (q, f, cb) => cb(null, rid(path.extname(f.originalname).toLowerCase())) }),
  limits: { fileSize: 500 * 1024 * 1024, files: 14 },
  fileFilter: (q, f, cb) => (IMG_EXT.test(f.originalname) && /^image\/(jpeg|png|webp)$/.test(f.mimetype) ? cb(null, true) : cb(Object.assign(new Error('file_type'), { status: 400 }))),
});
const dropFiles = (req) => (req.files || []).forEach((f) => fs.rmSync(f.path, { force: true }));
const tooBig = (res) => res.status(413).json({ error: 'upload_too_large', limit_mb: limits().max_mb });
// Content-Length check before writing anything, real size check after
const sizePre = (req, res, next) => { const n = Number(req.headers['content-length'] || 0); if (n && n > limits().max_mb * 1048576 + 256 * 1024) { req.resume(); return tooBig(res); } next(); };
const sizePost = (req, res, next) => { const n = (req.files || []).reduce((s, f) => s + f.size, 0); if (n > limits().max_mb * 1048576) { dropFiles(req); return tooBig(res); } next(); };

r.get('/config', (req, res) => res.json({ models: imageModels(), ...limits(), elements: { person: S.elementKeys('person'), pet: S.elementKeys('pet'), set: S.elementKeys('set') }, counted: S.COUNTED, subs: S.SUBS, styles: Object.keys(S.STYLES) }));
r.get('/library', (req, res) => {
  const kind = KINDS.includes(req.query.kind) ? req.query.kind : 'actor';
  const mine = new Set(all('SELECT asset_id FROM asset_unlocks WHERE user_id=?', req.user.id).map((x) => x.asset_id));
  res.json(all("SELECT * FROM assets WHERE scope='library' AND enabled=1 AND kind=? ORDER BY sort, id DESC", kind).map((a) => libOut(a, mine.has(a.id))));
});
r.get('/mine', (req, res) => {
  const kind = KINDS.includes(req.query.kind) ? req.query.kind : null;
  const own = all(`SELECT * FROM assets WHERE scope='user' AND user_id=? ${kind ? 'AND kind=?' : ''} ORDER BY id DESC`, ...[req.user.id, kind].filter(Boolean)).map(mineOut);
  const lib = all(`SELECT a.*, u.created_at AS unlocked_at FROM asset_unlocks u JOIN assets a ON a.id=u.asset_id WHERE u.user_id=? ${kind ? 'AND a.kind=?' : ''} ORDER BY u.created_at DESC`, ...[req.user.id, kind].filter(Boolean))
    .map((a) => ({ ...libOut(a, true), created_at: a.unlocked_at }));
  res.json([...own, ...lib].sort((a, b) => b.created_at - a.created_at));
});
// preview: library items show the watermarked copy to everyone signed in; own generated sheets show the file itself
r.get('/:id/preview', (req, res) => {
  const a = get('SELECT * FROM assets WHERE id=?', req.params.id);
  if (!a) return res.status(404).end();
  if (a.scope === 'user') { if (a.user_id !== req.user.id || !a.file) return res.status(404).end(); return res.redirect('/media/uploads/' + a.file); }
  if (a.enabled !== 1 && !get('SELECT 1 FROM asset_unlocks WHERE user_id=? AND asset_id=?', req.user.id, a.id)) return res.status(404).end();
  res.set({ 'Cache-Control': 'private, max-age=3600', 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff' });
  res.sendFile(path.join(LIB, a.preview));
});
r.post('/:id/unlock', wrap(async (req, res) => {
  const a = get("SELECT * FROM assets WHERE id=? AND scope='library' AND enabled=1", req.params.id);
  if (!a) return res.status(404).json({ error: 'not_found' });
  if (get('SELECT 1 FROM asset_unlocks WHERE user_id=? AND asset_id=?', req.user.id, a.id)) return res.json({ ok: true, already: true, cost: 0 });
  const cost = Number(a.price) || 0;
  if (cost && balance(req.user.id) < cost) return res.status(402).json({ error: 'insufficient_credits' });
  run('INSERT INTO asset_unlocks(user_id,asset_id,cost,created_at) VALUES(?,?,?,?)', req.user.id, a.id, cost, now());
  if (cost) addCredits(req.user.id, -cost, 'asset_unlock', 'asset:' + a.id, `unlock:${req.user.id}:${a.id}`);
  res.json({ ok: true, cost });
}));

// generate a character card / set sheet
r.post('/generate', sizePre, uploadImgs.array('images', 14), U.dropOnError, sizePost, wrap(async (req, res) => {
  const b = req.body; const files = req.files || []; const L = limits();
  const fail = (code, err, extra) => { dropFiles(req); return res.status(code).json({ error: err, ...extra }); };
  if (files.length > L.max_images) return fail(400, 'too_many_images', { max: L.max_images });
  const kind = KINDS.includes(b.kind) ? b.kind : null; if (!kind) return fail(400, 'invalid');
  const sub = S.SUBS[kind].includes(b.sub) ? b.sub : S.SUBS[kind][0];
  const m = get("SELECT * FROM models WHERE id=? AND kind='image' AND enabled=1", b.model_id) || imageModels()[0] && get('SELECT * FROM models WHERE id=?', imageModels()[0].id);
  if (!m || !m.upstream_id) return fail(400, 'no_image_model');
  if (files.length && !pub()) return fail(400, 'public_url_required');
  const parse = (x, d) => { try { return JSON.parse(x); } catch { return d; } };
  const group = kind === 'set' ? 'set' : sub === 'pet' ? 'pet' : 'person';
  const opts = { kind, sub, elements: (parse(b.elements, []) || []).filter((k) => S.elementKeys(group).includes(k)), counts: parse(b.counts, {}) || {}, attrs: parse(b.attrs, {}) || {},
    description: String(b.description || '').slice(0, 2000), style: S.STYLES[b.style] ? b.style : '', text_lang: String(b.text_lang || 'en').slice(0, 5), orientation: ['portrait', 'landscape'].includes(b.orientation) ? b.orientation : '', refs: files.length };
  const sheet = S.build(opts);
  const cost = Number(m.credits) || 0;
  if (cost && balance(req.user.id) < cost) return fail(402, 'insufficient_credits');
  const title = String(b.title || opts.attrs.name || '').slice(0, 60) || (kind === 'set' ? 'Set' : 'Character');
  const x = run("INSERT INTO assets(scope,user_id,kind,sub,title,description,status,params,cost,inputs,created_at) VALUES('user',?,?,?,?,?,'running',?,?,?,?)",
    req.user.id, kind, sub, title, opts.description, JSON.stringify({ ...opts, model_id: m.id, model: m.name, prompt: sheet.prompt }), cost, JSON.stringify(files.map((f) => f.filename)), now());
  const id = Number(x.lastInsertRowid);
  if (cost) addCredits(req.user.id, -cost, 'asset_generate', 'asset:' + id, 'asset:' + id);
  try {
    const out = await up.imageSubmit({ prompt: sheet.prompt, image_urls: files.map((f) => pub() + '/media/uploads/' + f.filename), size: sheet.size, aspect_ratio: sheet.aspect_ratio, resolution: sheet.resolution }, req.user.id, { upstreamId: m.upstream_id, model: m.model });
    if (out.status === 'ready') await finish(id, out);
    else run('UPDATE assets SET job=? WHERE id=?', JSON.stringify({ upstream_id: out.upstream_id, task_id: out.task_id }), id);
  } catch (e) { await finish(id, { status: 'failed', error: e.message }); }
  res.json(mineOut(get('SELECT * FROM assets WHERE id=?', id)));
}));
r.put('/:id', (req, res) => { run("UPDATE assets SET title=? WHERE id=? AND user_id=? AND scope='user'", String(req.body.title || '').slice(0, 60), req.params.id, req.user.id); res.json({ ok: true }); });
r.delete('/:id', (req, res) => {
  const a = get("SELECT * FROM assets WHERE id=? AND user_id=? AND scope='user'", req.params.id, req.user.id);
  if (!a) return res.status(404).json({ error: 'not_found' });
  if (a.status === 'running') return res.status(409).json({ error: 'busy' });
  run('DELETE FROM assets WHERE id=?', a.id);
  [a.file, ...J(a.inputs, [])].filter(Boolean).forEach((f) => fs.rmSync(path.join(UP, f), { force: true }));
  res.json({ ok: true });
});

// store the generated image (URL or base64), or refund on failure
async function finish(id, r0) {
  const a = get('SELECT * FROM assets WHERE id=?', id); if (!a || a.status !== 'running') return;
  try {
    if (r0.status === 'failed') throw new Error(r0.error || 'failed');
    let buf;
    if (r0.b64) buf = Buffer.from(String(r0.b64).replace(/^data:[^,]+,/, ''), 'base64');
    else { const res = await fetch(r0.url, { signal: AbortSignal.timeout(120000) }); if (!res.ok) throw new Error('download ' + res.status); buf = Buffer.from(await res.arrayBuffer()); }
    if (buf.length < 100) throw new Error('empty image');
    const ext = buf[0] === 0x89 ? '.png' : buf[0] === 0xff ? '.jpg' : buf.slice(8, 12).toString() === 'WEBP' ? '.webp' : '.png';
    const name = rid(ext); fs.writeFileSync(path.join(UP, name), buf);
    run("UPDATE assets SET status='done', file=?, finished_at=?, error='' WHERE id=?", name, now(), id);
  } catch (e) {
    run("UPDATE assets SET status='failed', error=?, finished_at=? WHERE id=?", String(e.message || e).slice(0, 300), now(), id);
    if (a.cost) addCredits(a.user_id, a.cost, 'refund', 'asset:' + id, 'refund:asset:' + id);
  }
}
// poll asynchronous image tasks; give up (and refund) after 15 minutes, or 5 minutes without a task id (restart during submit)
setInterval(async () => {
  for (const a of all("SELECT * FROM assets WHERE status='running'")) {
    const j = J(a.job, {});
    if (!j.task_id) { if (now() - a.created_at > 5 * 60000) await finish(a.id, { status: 'failed', error: 'interrupted' }); continue; }
    try {
      const st = await up.imagePoll(j);
      if (st.status === 'ready' || st.status === 'failed') await finish(a.id, st);
      else if (now() - a.created_at > 15 * 60000) await finish(a.id, { status: 'failed', error: 'timeout' });
    } catch { /* retry next round */ }
  }
}, Number(process.env.JOB_POLL_MS) || 15000).unref();

// ---------- admin: platform library (/api/admin/assets) ----------
const admin = express.Router();
admin.use(requireAdmin);
const uploadLib = multer({
  storage: multer.diskStorage({ destination: LIB, filename: (q, f, cb) => cb(null, rid(path.extname(f.originalname).toLowerCase())) }),
  limits: { fileSize: 60 * 1024 * 1024 },
  fileFilter: (q, f, cb) => (IMG_EXT.test(f.originalname) && /^image\/(jpeg|png|webp)$/.test(f.mimetype) ? cb(null, true) : cb(Object.assign(new Error('file_type'), { status: 400 }))),
});
const libFields = (b, cur = {}) => {
  const kind = KINDS.includes(b.kind) ? b.kind : cur.kind || 'actor';
  return { kind, sub: S.SUBS[kind].includes(b.sub) ? b.sub : S.SUBS[kind].includes(cur.sub) ? cur.sub : S.SUBS[kind][0], title: String(b.title ?? cur.title ?? '').slice(0, 60),
    description: String(b.description ?? cur.description ?? '').slice(0, 500), tags: String(b.tags ?? cur.tags ?? '').slice(0, 200), price: Math.max(0, Number(b.price ?? cur.price) || 0),
    enabled: b.enabled === undefined ? (cur.enabled ?? 1) : b.enabled === true || b.enabled === 'true' || b.enabled === '1' || b.enabled === 1 ? 1 : 0, sort: Number(b.sort ?? cur.sort) || 0 };
};
const adminOut = (a) => ({ ...libOut(a, false), enabled: !!a.enabled, sort: a.sort, unlocks: get('SELECT COUNT(*) n, COALESCE(SUM(cost),0) s FROM asset_unlocks WHERE asset_id=?', a.id) });
admin.get('/', (req, res) => res.json(all("SELECT * FROM assets WHERE scope='library' AND enabled>=0 ORDER BY kind, sort, id DESC").map(adminOut)));
admin.post('/', uploadLib.single('file'), U.dropOnError, wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'invalid' });
  const prev = rid('.jpg');
  if (!makePreview(req.file.path, path.join(LIB, prev))) { fs.rmSync(req.file.path, { force: true }); return res.status(500).json({ error: 'preview_failed' }); }
  const f = libFields(req.body);
  const x = run("INSERT INTO assets(scope,user_id,kind,sub,title,description,tags,file,preview,price,enabled,sort,status,created_at) VALUES('library',NULL,?,?,?,?,?,?,?,?,?,?,'done',?)",
    f.kind, f.sub, f.title || req.file.originalname.replace(/\.[^.]+$/, '').slice(0, 60), f.description, f.tags, req.file.filename, prev, f.price, f.enabled, f.sort, now());
  audit(req, 'asset.create', String(x.lastInsertRowid), { title: f.title, price: f.price });
  res.json(adminOut(get('SELECT * FROM assets WHERE id=?', Number(x.lastInsertRowid))));
}));
admin.put('/:id', (req, res) => {
  const a = get("SELECT * FROM assets WHERE id=? AND scope='library'", req.params.id); if (!a) return res.status(404).end();
  const f = libFields(req.body, a);
  run('UPDATE assets SET kind=?,sub=?,title=?,description=?,tags=?,price=?,enabled=?,sort=? WHERE id=?', f.kind, f.sub, f.title, f.description, f.tags, f.price, f.enabled, f.sort, a.id);
  audit(req, 'asset.update', String(a.id), f); res.json(adminOut(get('SELECT * FROM assets WHERE id=?', a.id)));
});
// assets someone already paid for are hidden instead of deleted, so their projects keep working
admin.delete('/:id', (req, res) => {
  const a = get("SELECT * FROM assets WHERE id=? AND scope='library'", req.params.id); if (!a) return res.status(404).end();
  if (get('SELECT 1 FROM asset_unlocks WHERE asset_id=?', a.id)) { run('UPDATE assets SET enabled=-1 WHERE id=?', a.id); audit(req, 'asset.hide', String(a.id)); return res.json({ ok: true, hidden: true }); }
  run('DELETE FROM assets WHERE id=?', a.id); [a.file, a.preview].filter(Boolean).forEach((f) => fs.rmSync(path.join(LIB, f), { force: true }));
  audit(req, 'asset.delete', String(a.id)); res.json({ ok: true });
});

// may this user use this asset as a director reference? returns the dr_refs "file" value
function refFileFor(userId, assetId) {
  const a = get('SELECT * FROM assets WHERE id=?', assetId);
  if (!a) return null;
  if (a.scope === 'user') {
    if (a.user_id !== userId || a.status !== 'done' || !a.file) return null;
    const copy = rid(path.extname(a.file)); fs.copyFileSync(path.join(UP, a.file), path.join(UP, copy)); // the project keeps working if the sheet is deleted later
    return { file: copy, kind: a.kind };
  }
  if (!get('SELECT 1 FROM asset_unlocks WHERE user_id=? AND asset_id=?', userId, a.id)) return null;
  return { file: 'lib:' + a.id, kind: a.kind };
}

module.exports = { customer: r, admin, media, refUrl, refFileFor, makePreview };
