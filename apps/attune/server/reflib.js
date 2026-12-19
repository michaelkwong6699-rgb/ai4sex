// 参考库 — open reference library (poses, costumes, portraits, scenes, animals, furniture, props, lighting).
// Only sources whose licence allows bundling are imported (all CC0):
//   - Shisei (github.com/wquguru/shisei): poses as line art / clay / depth / normal / photo in 5 angles, costumes, animals, scenes, furniture, props, lights
//   - AI Portrait Gallery (ギア): 1,499 portraits
//   - Poly Haven: 360° HDRI panoramas, cut by ffmpeg (v360) into 7 views of the same location
// Galleries that forbid bundling are offered as links ("去原站选图"), managed in ref_links.
// The server downloads everything itself (admin button), so nobody has to copy hundreds of MB by hand.
const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { spawn, spawnSync } = require('child_process');
const { db, all, get, run, now, J, setting, DATA_DIR } = require('./db');
const { requireUser, requireAdmin, audit } = require('./auth');
const D = require('./engine/refdata');

const DIR = path.join(DATA_DIR, 'reflib');
const TMP = path.join(DIR, '_tmp');
fs.mkdirSync(DIR, { recursive: true });
const SHISEI_TARBALL = process.env.SHISEI_TARBALL_URL || 'https://codeload.github.com/wquguru/shisei/tar.gz/refs/heads/main';
const PORTRAIT_RAW = process.env.PORTRAIT_RAW_BASE || 'https://raw.githubusercontent.com/anhao/ai-pose-gallery-zh/main/';
const PH_API = process.env.POLYHAVEN_API || 'https://api.polyhaven.com';
const UA = 'Attune-RefLib/1.0 (+self-hosted)';

db.exec(`
CREATE TABLE IF NOT EXISTS ref_items (id TEXT PRIMARY KEY, source TEXT, kind TEXT, series TEXT DEFAULT '', gender TEXT DEFAULT '', rating TEXT DEFAULT 'general',
  grp TEXT DEFAULT '{}', name TEXT DEFAULT '{}', descr TEXT DEFAULT '', tags TEXT DEFAULT '', views TEXT DEFAULT '[]', extra TEXT DEFAULT '{}',
  enabled INTEGER DEFAULT 1, sort INTEGER DEFAULT 0, created_at INTEGER);
CREATE INDEX IF NOT EXISTS ref_items_kind ON ref_items(kind, enabled, sort);
CREATE TABLE IF NOT EXISTS ref_links (id TEXT PRIMARY KEY, kind TEXT DEFAULT '', gender TEXT DEFAULT '', url TEXT, name TEXT DEFAULT '{}', note TEXT DEFAULT '{}',
  enabled INTEGER DEFAULT 1, sort INTEGER DEFAULT 0, custom INTEGER DEFAULT 0);
`);
run("INSERT OR IGNORE INTO settings(key,value) VALUES('reflib_suggestive','0')"); // show items the source marks as suggestive (Shisei sexy / duo series)
// default "go to the original site" links (galleries that do not allow bundling, plus extra sources)
try {
  const seed = J(fs.readFileSync(path.join(__dirname, 'data', 'ref-links.json'), 'utf8'), { links: [] }).links;
  seed.forEach((l, i) => run('INSERT OR IGNORE INTO ref_links(id,kind,gender,url,name,note,enabled,sort,custom) VALUES(?,?,?,?,?,?,1,?,0)',
    l.id, l.kind || '', l.gender || '', l.url, JSON.stringify(l.name || {}), JSON.stringify(l.note || {}), i));
} catch (e) { console.error('ref-links seed', e.message); }

// ---------- bundled pack (refpack/, shipped inside the code package) ----------
// refpack/manifest.json lists every item; refpack/files/ holds the images under the same relative paths as data/reflib/.
// On start-up a new or changed pack is written into the database once (admin show / hide and sort are kept);
// the images are served straight from refpack/files, so nothing is copied and no download is needed.
const PACK = process.env.REFPACK_DIR || path.join(__dirname, '..', 'refpack');
const PACK_FILES = path.join(PACK, 'files');
const pack = { present: false, version: '', items: 0, loaded: false, error: '' };
function loadPack() {
  const mf = path.join(PACK, 'manifest.json');
  if (!fs.existsSync(mf)) return;
  // The public source repository ships only manifest.json, not the ~520 MB of images (refpack/files/).
  // Without them, stay quiet: the admin downloads the material from the original sites in the reference library page.
  if (!fs.existsSync(PACK_FILES)) { console.log('[reflib] refpack/files not found: import the reference library from the admin page (参考库 → 从原站更新开源素材)'); return; }
  try {
    const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
    Object.assign(pack, { present: true, version: String(m.version || ''), items: (m.items || []).length });
    if (setting('reflib_pack_version') === pack.version) { pack.loaded = true; return; }
    const missing = (m.items || []).filter((it) => !(it.views || []).some((v) => Object.values(v.variants || {}).some((f) => f.thumb && fs.existsSync(path.join(PACK_FILES, f.thumb)))));
    if (missing.length > m.items.length / 2) throw new Error(`refpack files missing (${missing.length}/${m.items.length})`);
    db.exec('BEGIN');
    try { m.items.forEach(upsert); run("INSERT OR REPLACE INTO settings(key,value) VALUES('reflib_pack_version',?)", pack.version); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    pack.loaded = true;
    console.log(`[reflib] bundled pack ${pack.version}: ${pack.items} items loaded`);
  } catch (e) { pack.error = String(e.message || e).slice(0, 200); console.error('[reflib] pack', pack.error); }
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => res.status(typeof e.code === 'number' ? e.code : 500).json({ error: String(e.message || e) }));
const media = (rel) => (rel ? '/media/reflib/' + rel.split('/').map(encodeURIComponent).join('/') : '');
const showSuggestive = () => setting('reflib_suggestive') === '1';

// ---------- shapes ----------
function itemOut(a) {
  const views = J(a.views, []).map((v) => ({ view: v.view, variants: Object.fromEntries(Object.entries(v.variants || {}).map(([k, f]) => [k, { thumb: media(f.thumb), full: media(f.full) }])) }));
  return { id: a.id, kind: a.kind, source: a.source, series: a.series, gender: a.gender || '', rating: a.rating, group: J(a.grp, {}), name: J(a.name, {}), desc: a.descr || '',
    tags: a.tags ? a.tags.split(',').filter(Boolean) : [], views, extra: J(a.extra, {}) };
}
const linkOut = (l) => ({ id: l.id, kind: l.kind, gender: l.gender, url: l.url, name: J(l.name, {}), note: J(l.note, {}), enabled: !!l.enabled, sort: l.sort, custom: !!l.custom });
const labels = () => ({ kinds: D.KINDS, series: D.SERIES, views: D.VIEWS, variants: D.VARIANTS, genders: D.GENDERS, scene_categories: D.PH_CATS });

function upsert(it) {
  run(`INSERT INTO ref_items(id,source,kind,series,gender,rating,grp,name,descr,tags,views,extra,enabled,sort,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)
    ON CONFLICT(id) DO UPDATE SET source=excluded.source, kind=excluded.kind, series=excluded.series, gender=excluded.gender, rating=excluded.rating, grp=excluded.grp,
    name=excluded.name, descr=excluded.descr, tags=excluded.tags, views=excluded.views, extra=excluded.extra`,
  it.id, it.source, it.kind, it.series || '', it.gender || '', it.rating || 'general', JSON.stringify(it.group || {}), JSON.stringify(it.name || {}), it.desc || '',
  (it.tags || []).join(','), JSON.stringify(it.views || []), JSON.stringify(it.extra || {}), it.sort || 0, now());
}

// ---------- import job state (one at a time) ----------
const job = { running: false, task: '', step: '', done: 0, total: 0, added: 0, errors: 0, log: [], started_at: 0, finished_at: 0, error: '' };
const log = (s) => { job.log.push(new Date().toISOString().slice(11, 19) + ' ' + s); if (job.log.length > 60) job.log.shift(); };
function startJob(task, fn) {
  if (job.running) { const e = new Error('import_busy'); e.code = 409; throw e; }
  Object.assign(job, { running: true, task, step: '', done: 0, total: 0, added: 0, errors: 0, log: [], started_at: now(), finished_at: 0, error: '' });
  Promise.resolve().then(fn).then(() => log('done')).catch((e) => { job.error = String(e.message || e).slice(0, 300); log('error: ' + job.error); })
    .finally(() => { job.running = false; job.finished_at = now(); fs.rmSync(TMP, { recursive: true, force: true }); });
}
async function download(url, file) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30 * 60000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file));
}
async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.json();
}
async function pool(list, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) { const x = list[i++]; await fn(x); } }));
}
const sh = (cmd, args, timeout = 600000) => new Promise((resolve, reject) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] }); let err = '';
  const tm = setTimeout(() => p.kill('SIGKILL'), timeout);
  p.stderr.on('data', (d) => { err = (err + d).slice(-500); });
  p.on('error', (e) => { clearTimeout(tm); reject(e); });
  p.on('close', (code) => { clearTimeout(tm); code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}: ${err}`)); });
});

// ---------- Shisei (CC0) ----------
const pick = (x, base, src = ['zh', 'en', 'ja', 'ko'], dst = ['zh', 'en', 'ja', 'ko']) => Object.fromEntries(dst.map((k, i) => [k, x[`${base}_${src[i]}`]]).filter(([, v]) => v));
async function importShisei() {
  job.step = 'shisei: download'; log('downloading Shisei (about 300 MB)…');
  const tgz = path.join(TMP, 'shisei.tar.gz'), src = path.join(TMP, 'shisei');
  if (process.env.SHISEI_TARBALL_FILE) { fs.mkdirSync(TMP, { recursive: true }); fs.copyFileSync(process.env.SHISEI_TARBALL_FILE, tgz); } // offline install / tests
  else await download(SHISEI_TARBALL, tgz);
  job.step = 'shisei: extract'; log('extracting…');
  fs.mkdirSync(src, { recursive: true });
  await sh('tar', ['-xzf', tgz, '-C', src, '--strip-components=1', '--wildcards', '*/images/*', '*/data/*.json', '*/LICENSE-images', '*/NOTICE']);
  fs.rmSync(tgz, { force: true });
  const take = (dir, fname, out) => { // move w300 + w900 into the library, return relative paths
    const res = {};
    for (const [w, k] of [['w300', 'thumb'], ['w900', 'full']]) {
      const from = path.join(src, 'images', dir, w, fname), rel = `shisei/${out}/${k}/${fname}`, to = path.join(DIR, rel);
      if (!fs.existsSync(from) && !fs.existsSync(to)) return null;
      if (fs.existsSync(from)) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); }
      res[k] = rel;
    }
    return res;
  };
  const items = [];
  job.step = 'shisei: poses';
  J(fs.readFileSync(path.join(src, 'data', 'catalog.json'), 'utf8'), []).forEach((p, i) => {
    const views = [];
    for (const [v] of Object.entries(p.views || {})) {
      const variants = {};
      for (const [vk, dict, dir] of [['line', 'views', 'line'], ['photo', 'photos', 'photo'], ['clay', 'maps', 'clay'], ['depth', 'maps', 'depth'], ['normal', 'maps', 'normal']]) {
        const f = (p[dict] || {})[v]; if (!f) continue;
        const r0 = take(dir, f, 'pose-' + vk); if (r0) variants[vk] = r0;
      }
      if (Object.keys(variants).length) views.push({ view: v, variants });
    }
    if (!views.length) return;
    const desc = p.desc_en || '';
    const gender = p.series === 'duo' ? 'pair' : /\b(her|she|woman)\b/.test(desc) ? 'female' : /\b(his|he|man)\b/.test(desc) ? 'male' : '';
    items.push({ id: 'sh-' + p.id, source: 'shisei', kind: 'pose', series: p.series, gender, rating: p.rating, group: pick(p, 'class', ['cn', 'en', 'jp', 'kr']), name: pick(p, 'name', ['cn', 'en', 'jp', 'kr']), desc, views, sort: i });
  });
  const G = { F: 'female', M: 'male', U: 'unisex' };
  for (const [file, kind, dir] of [['costumes', 'costume', 'costume/grey'], ['animals', 'animal', 'animal/plain'], ['scenes', 'scene', 'scene/plain'], ['furniture', 'furniture', 'furniture/grey'], ['props', 'prop', 'prop/grey'], ['lights', 'light', 'light/plain']]) {
    job.step = 'shisei: ' + kind;
    const data = J(fs.readFileSync(path.join(src, 'data', file + '.json'), 'utf8'), { items: [] });
    data.items.forEach((x, i) => {
      let vs = x.views || data.views || []; if (!Array.isArray(vs)) vs = Object.keys(vs);
      const views = vs.map((v) => { const r0 = take(dir, `${kind}_${x.id}_${v}.webp`, kind); return r0 && { view: v, variants: { image: r0 } }; }).filter(Boolean);
      if (!views.length) return;
      items.push({ id: 'sh-' + x.id, source: 'shisei', kind, series: x.cat || '', gender: kind === 'costume' ? G[x.gender] || '' : '', rating: x.rating || 'general',
        group: kind === 'costume' ? pick(x, 'era') : pick(x, 'group'), name: pick(x, 'name'), desc: x.desc_en || '', views, sort: i, extra: x.dims ? { dims_cm: x.dims } : {} });
    });
  }
  for (const f of ['LICENSE-images', 'NOTICE']) if (fs.existsSync(path.join(src, f))) fs.copyFileSync(path.join(src, f), path.join(DIR, 'shisei', f + '.txt'));
  job.total = items.length; job.step = 'shisei: save';
  db.exec('BEGIN'); try { items.forEach((it) => { upsert(it); job.done++; job.added++; }); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  log(`Shisei: ${items.length} items`);
}

// ---------- AI Portrait Gallery (CC0) ----------
async function importPortraits() {
  job.step = 'portrait: index'; log('downloading portrait index…');
  const ja = Object.fromEntries((await getJson(PORTRAIT_RAW + 'data/portrait.json')).map((x) => [x.id, x]));
  const zh = await getJson(PORTRAIT_RAW + 'data/portrait-zh.json');
  const I = J(fs.readFileSync(path.join(__dirname, 'data', 'portrait-i18n.json'), 'utf8'), {});
  job.total += zh.length; job.step = 'portrait: images';
  let i = 0, ok = 0, bad = 0;
  await pool(zh, 8, async (x) => {
    const n = i++; const o = ja[x.id] || {};
    const rel = { thumb: `portrait/thumb/${x.id}.webp`, full: `portrait/full/${x.id}.webp` };
    try {
      if (!fs.existsSync(path.join(DIR, rel.thumb))) await download(PORTRAIT_RAW + x['缩略图'], path.join(DIR, rel.thumb));
      if (!fs.existsSync(path.join(DIR, rel.full))) await download(PORTRAIT_RAW + x['原图'], path.join(DIR, rel.full));
      const hz = x['发型名称'], ln = I.LEN[x['发长']] || { zh: x['发长'], en: x['发长'] }, basic = hz === '标准基础款';
      const en = basic ? `${ln.en} · basic` : I.HAIR_EN[hz] || hz;
      upsert({ id: 'pt-' + x.id, source: 'portrait', kind: 'portrait', series: o.section || '', rating: 'general', group: I.SECTION[o.section] || {},
        name: { zh: basic ? `${x['发长']}・标准款` : hz, en, ja: o.style || `${o.hair}・ベーシック`, ko: `${ln.ko} · ${basic ? '기본' : en}` },
        tags: [ln.en, ln.zh, x['精选'] ? 'featured' : '', x['热门'] ? 'popular' : ''].filter(Boolean), views: [{ view: 'main', variants: { image: rel } }],
        extra: { hair_length: ln, featured: !!x['精选'], popular: !!x['热门'], size: [x['宽'], x['高']] }, sort: n });
      job.added++; ok++;
    } catch (e) { job.errors++; bad++; if (bad < 5) log('portrait ' + x.id + ': ' + e.message); }
    job.done++;
  });
  log(`portraits: ${ok} ok, ${bad} failed`);
}

// ---------- Poly Haven 360° panoramas (CC0) → 7 views of the same place ----------
const PH_VIEWS = [['yaw000', 0, 0], ['yaw060', 60, 0], ['yaw120', 120, 0], ['yaw180', 180, 0], ['yaw240', 240, 0], ['yaw300', 300, 0], ['down', 0, -30]];
async function cutPanorama(file, id) {
  const out = (k, v) => `polyhaven/${k}/${id}_${v}.jpg`;
  for (const k of ['thumb', 'full']) fs.mkdirSync(path.join(DIR, 'polyhaven', k), { recursive: true });
  const views = [];
  await sh('ffmpeg', ['-loglevel', 'error', '-y', '-i', file, '-vf', 'scale=1600:-2', '-q:v', '4', path.join(DIR, out('full', 'pano'))]);
  await sh('ffmpeg', ['-loglevel', 'error', '-y', '-i', path.join(DIR, out('full', 'pano')), '-vf', 'scale=300:-2', '-q:v', '5', path.join(DIR, out('thumb', 'pano'))]);
  views.push({ view: 'pano', variants: { image: { thumb: out('thumb', 'pano'), full: out('full', 'pano') } } });
  for (const [v, yaw, pitch] of PH_VIEWS) {
    // 80° horizontal field of view, 3:2 frame (vertical ≈ 58.4°)
    await sh('ffmpeg', ['-loglevel', 'error', '-y', '-i', file, '-vf', `v360=input=e:output=flat:yaw=${yaw > 180 ? yaw - 360 : yaw}:pitch=${pitch}:h_fov=80:v_fov=58.4:w=1200:h=800`, '-q:v', '4', path.join(DIR, out('full', v))]);
    await sh('ffmpeg', ['-loglevel', 'error', '-y', '-i', path.join(DIR, out('full', v)), '-vf', 'scale=300:-2', '-q:v', '5', path.join(DIR, out('thumb', v))]);
    views.push({ view: v, variants: { image: { thumb: out('thumb', v), full: out('full', v) } } });
  }
  return views;
}
async function importPolyHaven({ limit = 50, categories = ['indoor', 'urban', 'nature'] } = {}) {
  job.step = 'polyhaven: index'; log('reading Poly Haven catalogue…');
  const list = await getJson(PH_API + '/assets?t=hdris');
  const have = new Set(all("SELECT id FROM ref_items WHERE source='polyhaven'").map((x) => x.id));
  const ids = Object.entries(list).filter(([, a]) => (a.categories || []).some((c) => categories.includes(c)))
    .sort((a, b) => (b[1].download_count || 0) - (a[1].download_count || 0)).map(([id]) => id).filter((id) => !have.has('ph-' + id)).slice(0, limit);
  job.total = ids.length; log(`${ids.length} new panoramas (${categories.join(', ')})`);
  const base = (all("SELECT MAX(sort) m FROM ref_items WHERE source='polyhaven'")[0] || {}).m || 0;
  for (const id of ids) {
    job.step = 'polyhaven: ' + id;
    const a = list[id];
    try {
      const files = await getJson(`${PH_API}/files/${encodeURIComponent(id)}`);
      const url = files?.tonemapped?.url; if (!url) throw new Error('no tonemapped JPG');
      const tmp = path.join(TMP, id + '.jpg'); await download(url, tmp);
      const views = await cutPanorama(tmp, id); fs.rmSync(tmp, { force: true });
      const cat = (a.categories || []).find((c) => categories.includes(c)) || '';
      upsert({ id: 'ph-' + id, source: 'polyhaven', kind: 'scene', series: 'hdri', rating: 'general', group: D.PH_CATS[cat] || { en: cat }, name: { en: a.name || id },
        tags: [...(a.categories || []), ...(a.tags || [])].slice(0, 20), views, extra: { source_url: `https://polyhaven.com/a/${id}` }, sort: base + job.done + 1 });
      job.added++;
    } catch (e) { job.errors++; log(`${id}: ${e.message}`); }
    job.done++;
    await new Promise((r) => setTimeout(r, 300));
  }
}

// ---------- customer API (/api/reflib) ----------
const r = express.Router();
r.use(requireUser);
const visible = () => `enabled=1${showSuggestive() ? '' : " AND rating<>'suggestive'"}`;
r.get('/meta', (req, res) => {
  const counts = all(`SELECT kind, COUNT(*) n FROM ref_items WHERE ${visible()} GROUP BY kind`);
  const series = all(`SELECT kind, series, COUNT(*) n FROM ref_items WHERE ${visible()} GROUP BY kind, series ORDER BY kind, MIN(sort)`);
  const genders = all(`SELECT kind, gender, COUNT(*) n FROM ref_items WHERE ${visible()} AND gender<>'' GROUP BY kind, gender`);
  res.json({ labels: labels(), kinds: D.KIND_IDS.map((k) => ({ kind: k, count: (counts.find((c) => c.kind === k) || {}).n || 0 })), series, genders,
    sources: D.SOURCES, links: all('SELECT * FROM ref_links WHERE enabled=1 ORDER BY sort, id').map(linkOut) });
});
r.get('/items', (req, res) => {
  const q = req.query; const where = [visible()]; const p = [];
  if (D.KIND_IDS.includes(q.kind)) { where.push('kind=?'); p.push(q.kind); }
  if (q.gender) { where.push('gender=?'); p.push(String(q.gender)); }
  if (q.series) { where.push('series=?'); p.push(String(q.series)); }
  if (q.source) { where.push('source=?'); p.push(String(q.source)); }
  if (q.q) { where.push("(name LIKE ? OR tags LIKE ? OR descr LIKE ? OR grp LIKE ?)"); const s = '%' + String(q.q).slice(0, 60).replace(/[%_]/g, '') + '%'; p.push(s, s, s, s); }
  const size = Math.min(120, Math.max(12, Number(q.size) || 60)), page = Math.max(0, Number(q.page) || 0);
  const total = get(`SELECT COUNT(*) n FROM ref_items WHERE ${where.join(' AND ')}`, ...p).n;
  const rows = all(`SELECT * FROM ref_items WHERE ${where.join(' AND ')} ORDER BY kind, sort, id LIMIT ? OFFSET ?`, ...p, size, page * size);
  res.json({ total, page, size, items: rows.map(itemOut) });
});

// ---------- admin API (/api/admin/reflib) ----------
const admin = express.Router();
admin.use(requireAdmin);
admin.get('/status', (req, res) => res.json({
  job, show_suggestive: showSuggestive(), labels: labels(), sources: D.SOURCES,
  counts: all('SELECT source, kind, COUNT(*) n, SUM(enabled=1) on_n, SUM(rating=\'suggestive\') sug FROM ref_items GROUP BY source, kind ORDER BY source, kind'),
  disk_mb: Math.round((dirSize(DIR) + (pack.present ? dirSize(PACK_FILES) : 0)) / 1048576), pack,
}));
function dirSize(d) { let n = 0; try { for (const e of fs.readdirSync(d, { withFileTypes: true })) n += e.isDirectory() ? dirSize(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size; } catch { /* missing */ } return n; }
admin.post('/import', (req, res) => {
  const want = (Array.isArray(req.body.sources) ? req.body.sources : ['shisei', 'portrait']).filter((s) => ['shisei', 'portrait'].includes(s));
  if (!want.length) return res.status(400).json({ error: 'invalid' });
  startJob('import:' + want.join('+'), async () => { if (want.includes('shisei')) await importShisei(); if (want.includes('portrait')) await importPortraits(); });
  audit(req, 'reflib.import', want.join(','));
  res.json({ ok: true, job });
});
admin.post('/polyhaven', (req, res) => {
  const limit = Math.max(1, Math.min(500, Number(req.body.limit) || 50));
  const categories = (Array.isArray(req.body.categories) ? req.body.categories : ['indoor', 'urban', 'nature']).filter((c) => D.PH_CATS[c]);
  if (!categories.length) return res.status(400).json({ error: 'invalid' });
  if (!hasFfmpeg()) return res.status(400).json({ error: 'ffmpeg_missing' });
  startJob('polyhaven', () => importPolyHaven({ limit, categories }));
  audit(req, 'reflib.polyhaven', String(limit), { categories });
  res.json({ ok: true, job });
});
const hasFfmpeg = () => spawnSync('ffmpeg', ['-hide_banner', '-filters'], { encoding: 'utf8', timeout: 20000 }).stdout?.includes('v360');
admin.post('/settings', (req, res) => {
  run("INSERT OR REPLACE INTO settings(key,value) VALUES('reflib_suggestive',?)", req.body.show_suggestive ? '1' : '0');
  audit(req, 'reflib.settings', '', req.body); res.json({ ok: true });
});
admin.get('/items', (req, res) => {
  const q = req.query; const where = ['1=1']; const p = [];
  for (const k of ['source', 'kind', 'gender', 'series', 'rating']) if (q[k]) { where.push(`${k}=?`); p.push(String(q[k])); }
  if (q.enabled === '0' || q.enabled === '1') { where.push('enabled=?'); p.push(Number(q.enabled)); }
  if (q.q) { where.push('(id LIKE ? OR name LIKE ? OR tags LIKE ?)'); const s = '%' + String(q.q).slice(0, 60) + '%'; p.push(s, s, s); }
  const size = Math.min(200, Math.max(12, Number(q.size) || 60)), page = Math.max(0, Number(q.page) || 0);
  const total = get(`SELECT COUNT(*) n FROM ref_items WHERE ${where.join(' AND ')}`, ...p).n;
  res.json({ total, page, size, items: all(`SELECT * FROM ref_items WHERE ${where.join(' AND ')} ORDER BY source, kind, sort, id LIMIT ? OFFSET ?`, ...p, size, page * size)
    .map((a) => ({ ...itemOut(a), enabled: !!a.enabled, sort: a.sort })) });
});
admin.put('/items/:id', (req, res) => {
  const a = get('SELECT * FROM ref_items WHERE id=?', req.params.id); if (!a) return res.status(404).json({ error: 'not_found' });
  const b = req.body || {};
  const name = b.name && typeof b.name === 'object' ? JSON.stringify(Object.fromEntries(Object.entries(b.name).map(([k, v]) => [k.slice(0, 5), String(v).slice(0, 120)]))) : a.name;
  run('UPDATE ref_items SET enabled=?, sort=?, name=?, tags=?, gender=?, rating=? WHERE id=?', b.enabled === undefined ? a.enabled : b.enabled ? 1 : 0, Number(b.sort ?? a.sort) || 0, name,
    b.tags !== undefined ? String(b.tags).slice(0, 300) : a.tags, b.gender !== undefined ? (D.GENDERS[b.gender] ? b.gender : '') : a.gender,
    b.rating !== undefined ? (b.rating === 'suggestive' ? 'suggestive' : 'general') : a.rating, a.id);
  res.json({ ok: true });
});
admin.post('/items/bulk', (req, res) => {
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).slice(0, 1000).map(String);
  const en = req.body.enabled ? 1 : 0;
  if (req.body.filter && typeof req.body.filter === 'object') { // whole source / kind at once
    const f = req.body.filter; const where = []; const p = [];
    for (const k of ['source', 'kind', 'series', 'rating', 'gender']) if (f[k]) { where.push(`${k}=?`); p.push(String(f[k])); }
    if (!where.length) return res.status(400).json({ error: 'invalid' });
    const n = run(`UPDATE ref_items SET enabled=? WHERE ${where.join(' AND ')}`, en, ...p).changes;
    audit(req, 'reflib.bulk', JSON.stringify(f), { enabled: en }); return res.json({ ok: true, changed: n });
  }
  let n = 0; ids.forEach((id) => { n += run('UPDATE ref_items SET enabled=? WHERE id=?', en, id).changes; });
  res.json({ ok: true, changed: n });
});
admin.delete('/items/:id', (req, res) => {
  const a = get('SELECT * FROM ref_items WHERE id=?', req.params.id); if (!a) return res.status(404).json({ error: 'not_found' });
  if (a.source !== 'custom') { run('UPDATE ref_items SET enabled=0 WHERE id=?', a.id); return res.json({ ok: true, hidden: true }); } // imported items: hide (a re-import would bring them back)
  J(a.views, []).forEach((v) => Object.values(v.variants || {}).forEach((f) => [f.thumb, f.full].forEach((x) => x && fs.rmSync(path.join(DIR, x), { force: true }))));
  run('DELETE FROM ref_items WHERE id=?', a.id); audit(req, 'reflib.delete', a.id); res.json({ ok: true });
});
// admin uploads (e.g. male poses found later): one item per image, same library, same filters
const CUSTOM = path.join(DIR, 'custom');
fs.mkdirSync(path.join(CUSTOM, 'full'), { recursive: true }); fs.mkdirSync(path.join(CUSTOM, 'thumb'), { recursive: true });
const uploadCustom = multer({
  storage: multer.diskStorage({ destination: path.join(CUSTOM, 'full'), filename: (q, f, cb) => cb(null, crypto.randomBytes(8).toString('hex') + path.extname(f.originalname).toLowerCase()) }),
  limits: { fileSize: 25 * 1024 * 1024, files: 50 },
  fileFilter: (q, f, cb) => (/\.(jpe?g|png|webp)$/i.test(f.originalname) && /^image\/(jpeg|png|webp)$/.test(f.mimetype) ? cb(null, true) : cb(Object.assign(new Error('file_type'), { status: 400 }))),
});
admin.post('/upload', uploadCustom.array('files', 50), wrap(async (req, res) => {
  const files = req.files || []; if (!files.length) return res.status(400).json({ error: 'invalid' });
  const b = req.body; const kind = D.KIND_IDS.includes(b.kind) ? b.kind : 'pose';
  const variant = D.VARIANTS[b.variant] ? b.variant : 'image';
  const base = String(b.name_zh || b.name_en || '').slice(0, 80);
  const out = [];
  files.forEach((f, i) => {
    const thumb = 'custom/thumb/' + path.basename(f.filename, path.extname(f.filename)) + '.jpg';
    const r0 = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', f.path, '-vf', 'scale=300:-2', '-frames:v', '1', '-q:v', '5', path.join(DIR, thumb)], { timeout: 60000 });
    const rel = { full: 'custom/full/' + f.filename, thumb: r0.status === 0 ? thumb : 'custom/full/' + f.filename };
    const id = 'cu-' + crypto.randomBytes(5).toString('hex');
    const nm = (s) => (files.length > 1 && s ? `${s} ${i + 1}` : s || f.originalname.replace(/\.[^.]+$/, '').slice(0, 60));
    upsert({ id, source: 'custom', kind, series: String(b.series || 'custom').slice(0, 30), gender: D.GENDERS[b.gender] ? b.gender : '', rating: b.rating === 'suggestive' ? 'suggestive' : 'general',
      group: b.group_zh || b.group_en ? { zh: String(b.group_zh || b.group_en).slice(0, 40), en: String(b.group_en || b.group_zh).slice(0, 40) } : {},
      name: { zh: nm(String(b.name_zh || '').slice(0, 80) || base), en: nm(String(b.name_en || '').slice(0, 80) || base) }, desc: String(b.desc || '').slice(0, 500),
      tags: String(b.tags || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20), views: [{ view: D.VIEWS[b.view] ? b.view : 'main', variants: { [variant]: rel } }],
      extra: { license: String(b.license || '').slice(0, 80), source_url: String(b.source_url || '').slice(0, 300) }, sort: 100000 + now() % 100000 + i });
    out.push(id);
  });
  audit(req, 'reflib.upload', String(out.length), { kind });
  res.json({ ok: true, ids: out });
}));
// links to galleries we cannot bundle
admin.get('/links', (req, res) => res.json(all('SELECT * FROM ref_links ORDER BY sort, id').map(linkOut)));
const linkFields = (b, cur = {}) => {
  const url = String(b.url ?? cur.url ?? '').trim();
  if (!/^https?:\/\/[^\s]+$/i.test(url)) { const e = new Error('invalid_url'); e.code = 400; throw e; }
  const obj = (x, d) => (x && typeof x === 'object' ? JSON.stringify(Object.fromEntries(Object.entries(x).map(([k, v]) => [k.slice(0, 5), String(v || '').slice(0, 400)]).filter(([, v]) => v))) : d || '{}');
  return { url, kind: D.KIND_IDS.includes(b.kind) ? b.kind : b.kind === '' ? '' : cur.kind || '', gender: D.GENDERS[b.gender] ? b.gender : b.gender === '' ? '' : cur.gender || '',
    name: obj(b.name, cur.name), note: obj(b.note, cur.note), enabled: b.enabled === undefined ? cur.enabled ?? 1 : b.enabled ? 1 : 0, sort: Number(b.sort ?? cur.sort) || 0 };
};
admin.post('/links', wrap(async (req, res) => {
  const f = linkFields(req.body); const id = 'cl-' + crypto.randomBytes(4).toString('hex');
  run('INSERT INTO ref_links(id,kind,gender,url,name,note,enabled,sort,custom) VALUES(?,?,?,?,?,?,?,?,1)', id, f.kind, f.gender, f.url, f.name, f.note, f.enabled, f.sort);
  audit(req, 'reflib.link.create', id, { url: f.url }); res.json(linkOut(get('SELECT * FROM ref_links WHERE id=?', id)));
}));
admin.put('/links/:id', wrap(async (req, res) => {
  const l = get('SELECT * FROM ref_links WHERE id=?', req.params.id); if (!l) return res.status(404).json({ error: 'not_found' });
  const f = linkFields(req.body, l);
  run('UPDATE ref_links SET kind=?,gender=?,url=?,name=?,note=?,enabled=?,sort=? WHERE id=?', f.kind, f.gender, f.url, f.name, f.note, f.enabled, f.sort, l.id);
  audit(req, 'reflib.link.update', l.id); res.json(linkOut(get('SELECT * FROM ref_links WHERE id=?', l.id)));
}));
admin.delete('/links/:id', (req, res) => {
  const l = get('SELECT * FROM ref_links WHERE id=?', req.params.id); if (!l) return res.status(404).json({ error: 'not_found' });
  if (l.custom) run('DELETE FROM ref_links WHERE id=?', l.id); else run('UPDATE ref_links SET enabled=0 WHERE id=?', l.id);
  audit(req, 'reflib.link.delete', l.id); res.json({ ok: true });
});

const mediaStatic = express.static(DIR, { maxAge: '7d', index: false, dotfiles: 'deny', setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff') });
const mediaRouter = express.Router();
mediaRouter.use((req, res, next) => (req.path.startsWith('/_tmp') ? res.status(404).end() : next()), mediaStatic);
if (fs.existsSync(PACK_FILES)) mediaRouter.use(express.static(PACK_FILES, { maxAge: '7d', index: false, dotfiles: 'deny', setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff') }));
loadPack();
module.exports = { customer: r, admin, media: mediaRouter, DIR, _internal: { pack, loadPack, importShisei, importPortraits, importPolyHaven, cutPanorama, job, startJob } };
