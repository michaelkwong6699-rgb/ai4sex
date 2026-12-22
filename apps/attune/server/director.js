// Director studio API (/api/director): projects, adaptation pipeline, references, shot rendering, rough cut, exports
const express = require('express');
const multer = require('multer');
const U = require('./uploads');
const JB = require('./jobs');
const A = require('./assets');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { all, get, run, now, J, setting, settingNum, balance, spend, refundPaid, DATA_DIR, resolutions, pickResolution } = require('./db');
const { requireUser } = require('./auth');
const up = require('./engine/upstream');
const D = require('./engine/director');
const ST = require('./storage');
const AE = require('./engine/autoedit');

const r = express.Router();
r.use(requireUser);
const UP = path.join(DATA_DIR, 'uploads');
const mem = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024 } });
const disk = multer({
  storage: multer.diskStorage({ destination: UP, filename: (q, f, cb) => cb(null, crypto.randomBytes(10).toString('hex') + path.extname(f.originalname).toLowerCase().slice(0, 6)) }),
  limits: { fileSize: 2048 * 1024 * 1024 }, // real cap: admin setting upload_max_mb (./uploads)
  // reference images, GIFs and short videos only (no SVG / HTML that could run in our origin)
  fileFilter: (q, f, cb) => (U.REF_EXT.test(f.originalname) && /^(image|video)\//.test(f.mimetype) ? cb(null, true) : cb(Object.assign(new Error('file_type'), { status: 400 }))),
});
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => { if (!e.code) console.error(e); res.status(typeof e.code === 'number' ? e.code : 500).json({ error: e.code === 402 ? 'insufficient_credits' : e.code === 409 ? 'busy' : String(e.message || e) }); });
const pub = () => String(setting('public_url') || '').replace(/\/$/, '');
const mine = (req) => { const p = get('SELECT * FROM dr_projects WHERE id=? AND user_id=?', req.params.id, req.user.id); if (!p) { const e = new Error('not_found'); e.code = 404; throw e; } return p; };
const MAX_SOURCE = 1_500_000;

// ---------- text extraction (txt in UTF-8/UTF-16/GB18030, md, pdf, docx) ----------
async function extractText(file) {
  const ext = path.extname(file.originalname).toLowerCase();
  const b = file.buffer;
  if (ext === '.pdf') {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(b), useSystemFonts: true, isEvalSupported: false }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) { const c = await (await doc.getPage(i)).getTextContent(); pages.push(c.items.map((x) => x.str + (x.hasEOL ? '\n' : '')).join('')); }
    return pages.join('\n');
  }
  if (ext === '.docx') return (await require('mammoth').extractRawText({ buffer: b })).value;
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^﻿/, ''); } catch { return new TextDecoder('gb18030').decode(b); } // many Chinese novels are GBK
}
const clean = (t) => String(t || '').replace(/\r\n?/g, '\n').replace(/[ \t　]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// ---------- view model ----------
function prices(p) {
  const mult = (D.textModel(J(p.settings, {}).text_model_id).credits || 100) / 100;
  const c = (k) => Math.ceil(settingNum(k) * mult);
  return { analyze_per_10k: c('dr_analyze_per_10k'), plan: c('dr_plan'), outline_ep: c('dr_outline_ep'), script_ep: c('dr_script_ep'), storyboard_ep: c('dr_storyboard_ep'), rewrite_ep: c('dr_rewrite_ep'),
    autoedit_shot: settingNum('dr_autoedit_shot'), autoedit_music: settingNum('dr_autoedit_music'), prompt_opt_ep: c('dr_prompt_opt_ep'), prompt_opt_shot: c('dr_prompt_opt_shot') };
}
function models() {
  const text = all("SELECT id,name,credits,note FROM models WHERE kind='text' AND enabled=1 ORDER BY sort,id");
  return {
    text: text.length ? text : [{ id: 0, name: 'default', credits: 100, note: '' }],
    video: all("SELECT id,name,max_sec,credits,note,prompt_style FROM models WHERE kind='video' AND enabled=1 ORDER BY sort,id"),
  };
}
// the active take of every shot (chosen by the user, else the newest finished one) + how many takes exist
const takeStatus = (j) => (j.status === 'done' && !j.result_file ? 'expired' : j.status);
function shotJobs(p) {
  const map = {};
  for (const [sid, v] of Object.entries(ST.shotTakes(p))) {
    const j = v.active;
    map[sid] = { id: j.id, status: takeStatus(j), url: j.result_file ? '/media/uploads/' + j.result_file : '', error: j.error, cost: j.cost, model_id: j.x.model_id,
      takes: v.list.length, chosen: v.chosen, pending: v.list.some((x) => ['queued', 'running'].includes(x.status)) };
  }
  return map;
}
function view(p) {
  const a = J(p.analysis, {});
  return {
    id: p.id, title: p.title, source_chars: p.source_chars, settings: J(p.settings, {}), busy: J(p.busy, {}),
    analysis: { ...a, summaries: undefined }, bible: J(p.bible, {}), episodes: J(p.episodes, []),
    // library assets ("lib:<id>") show only their watermarked preview and cannot be downloaded
    refs: all('SELECT id,entity,file,is_primary FROM dr_refs WHERE project_id=? ORDER BY is_primary DESC, id', p.id).map((x) => (String(x.file).startsWith('lib:')
      ? { id: x.id, entity: x.entity, is_primary: x.is_primary, url: `/api/assets/${x.file.slice(4)}/preview`, size: 0, kind: 'image', locked: true }
      : { ...x, url: '/media/uploads/' + x.file, size: U.sizeOf(x.file), kind: U.isVideo(x.file) ? 'video' : 'image' })),
    jobs: shotJobs(p), prices: prices(p), models: models(), ffmpeg: hasFfmpeg(), music: up.hasCap('music'), max_refs: D.MAX_REFS, upload_max_mb: U.limitMB(),
    resolutions: resolutions().filter((x) => x.on).map(({ id, mult }) => ({ id, mult })),
    poses: all("SELECT id,name,lineart,clay FROM poses WHERE user_id=? AND status IN ('done','partial') ORDER BY id DESC LIMIT 200", p.user_id).map((x) => ({ id: x.id, name: x.name, lineart_url: x.lineart ? '/media/uploads/' + x.lineart : '', clay_url: x.clay ? '/media/uploads/' + x.clay : '' })),
    recommendations: D.recommend(p.source_chars), updated_at: p.updated_at, storage: (({ take_days, pack_days, cut_days, work_days }) => ({ take_days, pack_days, cut_days, work_days }))(ST.policy()),
  };
}
let FF = null;
const hasFfmpeg = () => (FF ??= spawnSync('ffmpeg', ['-version']).status === 0);

// ---------- projects ----------
r.get('/projects', (req, res) => res.json(all('SELECT id,title,source_chars,settings,episodes,busy,updated_at FROM dr_projects WHERE user_id=? ORDER BY updated_at DESC', req.user.id).map((p) => {
  const eps = J(p.episodes, []);
  return { id: p.id, title: p.title, source_chars: p.source_chars, settings: J(p.settings, {}), busy: J(p.busy, {}), updated_at: p.updated_at,
    episodes: eps.length, scripted: eps.filter((e) => e.script).length, boarded: eps.filter((e) => e.shots?.length).length, shots: eps.reduce((n, e) => n + (e.shots?.length || 0), 0) };
})));
r.post('/projects', U.precheck, mem.single('file'), wrap(async (req, res) => {
  if (String(req.body.rights) !== 'true') return res.status(400).json({ error: 'rights_required' });
  let text = req.file ? await extractText(req.file) : String(req.body.text || '');
  text = clean(text);
  if (text.length < 200) return res.status(400).json({ error: 'source_too_short' });
  if (text.length > MAX_SOURCE) return res.status(400).json({ error: 'source_too_long' });
  const units = D.lengthUnits(text);
  const rec = D.recommend(units).find((x) => x.pace === 'standard');
  const settings = { lang: req.body.lang || req.user.lang || 'zh', episodes: rec.episodes, ep_seconds: rec.ep_seconds, aspect: '9:16', region: req.body.region || 'global', genre: '', tone: '', notes: '' };
  const title = String(req.body.title || (req.file ? req.file.originalname.replace(/\.[^.]+$/, '') : '') || text.slice(0, 20)).slice(0, 80);
  const x = run('INSERT INTO dr_projects(user_id,title,source_chars,settings,created_at,updated_at) VALUES(?,?,?,?,?,?)', req.user.id, title, units, JSON.stringify(settings), now(), now());
  const id = Number(x.lastInsertRowid);
  fs.writeFileSync(D.sourcePath({ id }), text);
  res.json({ id });
}));
r.get('/projects/:id', wrap(async (req, res) => res.json(view(mine(req)))));
r.get('/projects/:id/source', wrap(async (req, res) => { const p = mine(req); res.json({ text: D.readSource(p).slice(0, Number(req.query.limit) || 5000) }); }));
r.put('/projects/:id', wrap(async (req, res) => {
  const p = mine(req); const b = req.body || {};
  const s = { ...J(p.settings, {}), ...(b.settings || {}) };
  s.cast = /^[a-z0-9-]{1,40}$/.test(String(s.cast || '')) ? String(s.cast) : 'auto';
  s.episodes = Math.max(1, Math.min(200, Number(s.episodes) || 1)); s.ep_seconds = Math.max(15, Math.min(1200, Number(s.ep_seconds) || 90));
  D.save(p.id, { title: String(b.title || p.title).slice(0, 80), settings: s });
  res.json(view(D.load(p.id)));
}));
// deleting a project releases every file it made (takes, rough cuts, finals, packs, music, its own reference uploads);
// the storage GC still keeps any file that something else uses (e.g. a take saved as a character clip)
r.delete('/projects/:id', wrap(async (req, res) => {
  const p = mine(req); const files = [];
  for (const x of all('SELECT file FROM dr_refs WHERE project_id=?', p.id)) files.push(x.file);
  for (const v of Object.values(ST.shotTakes(p))) for (const j of v.list) files.push(j.result_file);
  for (const ep of J(p.episodes, [])) files.push(ep.cut?.file, ep.final?.file, ep.final?.pack, ep.final?.music?.file);
  run("DELETE FROM jobs WHERE user_id=? AND kind='shot' AND json_extract(params,'$.project_id')=? AND status NOT IN ('queued','running')", p.user_id, p.id);
  run('DELETE FROM dr_projects WHERE id=?', p.id); run('DELETE FROM dr_refs WHERE project_id=?', p.id); fs.rmSync(D.sourcePath(p), { force: true });
  ST.trash(files.filter(Boolean), 'project'); ST.soon();
  res.json({ ok: true });
}));
r.post('/projects/:id/clear-error', wrap(async (req, res) => { const p = mine(req); if (!J(p.busy, {}).task || J(p.busy, {}).error) D.save(p.id, { busy: {} }); res.json({ ok: true }); }));

// ---------- pipeline steps (each charged up front, refunded if the step fails) ----------
const withRefund = (refund, fn) => async (tick) => { try { await fn(tick); } catch (e) { refund && refund(); throw e; } };
r.post('/projects/:id/analyze', wrap(async (req, res) => {
  const p = mine(req);
  D.assertIdle(p);
  const cost = Math.ceil(prices(p).analyze_per_10k * Math.max(1, Math.ceil(p.source_chars / 10000)));
  const refund = D.charge(p.user_id, cost, 'director_analyze', 'p' + p.id);
  D.runTask(p, 'analyze', D.chunk(D.readSource(p)).length, withRefund(refund, (tick) => D.analyze(p, tick)), refund);
  res.json({ ok: true, cost });
}));
r.post('/projects/:id/plan', wrap(async (req, res) => {
  let p = mine(req);
  if (req.body.settings) { D.save(p.id, { settings: { ...J(p.settings, {}), ...req.body.settings } }); p = D.load(p.id); }
  D.assertIdle(p);
  const N = Math.max(1, Math.min(200, Number(J(p.settings, {}).episodes) || 1));
  const pr = prices(p); const cost = pr.plan + pr.outline_ep * N;
  const refund = D.charge(p.user_id, cost, 'director_plan', 'p' + p.id);
  D.runTask(p, 'plan', 1 + Math.ceil(N / 12), withRefund(refund, (tick) => D.plan(p, tick)), refund);
  res.json({ ok: true, cost });
}));
r.post('/projects/:id/extend', wrap(async (req, res) => {
  const p = mine(req); const n = Math.max(1, Math.min(30, Number(req.body.count) || 1));
  if (!J(p.bible, {}).characters) return res.status(400).json({ error: 'plan_required' });
  D.assertIdle(p);
  const cost = prices(p).outline_ep * n;
  const refund = D.charge(p.user_id, cost, 'director_extend', 'p' + p.id);
  D.runTask(p, 'extend', 1, withRefund(refund, (tick) => D.extend(p, tick, n, String(req.body.note || '').slice(0, 2000))), refund);
  res.json({ ok: true, cost });
}));
const epList = (p, want) => { const eps = J(p.episodes, []); return want === 'all' || !Array.isArray(want) ? eps.map((e) => e.no) : want.map(Number).filter((n) => eps.some((e) => e.no === n)); };
r.post('/projects/:id/script', wrap(async (req, res) => {
  const p = mine(req); const note = String(req.body.note || '').slice(0, 2000);
  D.assertIdle(p);
  const nos = epList(p, req.body.episodes); if (!nos.length) return res.status(400).json({ error: 'invalid' });
  const eps = J(p.episodes, []);
  const per = (no) => (note && eps.find((e) => e.no === no)?.script ? prices(p).rewrite_ep : prices(p).script_ep);
  const total = nos.reduce((n, no) => n + per(no), 0);
  if (balance(p.user_id) < total) return res.status(402).json({ error: 'insufficient_credits' });
  D.runTask(p, 'script', nos.length, async (tick) => {
    let i = 0;
    for (const no of nos) {
      const refund = D.charge(p.user_id, per(no), note ? 'director_rewrite' : 'director_script', `p${p.id}e${no}`); tick.charged(refund);
      try { await D.script(D.load(p.id), no, note); } catch (e) { refund && refund(); if (nos.length === 1) throw e; }
      tick(++i, `#${no}`);
    }
  });
  res.json({ ok: true, cost: total });
}));
r.post('/projects/:id/storyboard', wrap(async (req, res) => {
  const p = mine(req);
  D.assertIdle(p);
  const vm = D.videoModel(req.body.model_id);
  const nos = epList(p, req.body.episodes).filter((no) => J(p.episodes, []).find((e) => e.no === no)?.script);
  if (!nos.length) return res.status(400).json({ error: 'script_required' });
  if (vm) D.save(p.id, { settings: { ...J(p.settings, {}), video_model_id: vm.id } });
  const per = prices(p).storyboard_ep; const total = per * nos.length;
  if (balance(p.user_id) < total) return res.status(402).json({ error: 'insufficient_credits' });
  D.runTask(D.load(p.id), 'storyboard', nos.length, async (tick) => {
    let i = 0;
    for (const no of nos) {
      const refund = D.charge(p.user_id, per, 'director_storyboard', `p${p.id}e${no}`); tick.charged(refund);
      try { await D.storyboard(D.load(p.id), no, vm); } catch (e) { refund && refund(); if (nos.length === 1) throw e; }
      tick(++i, `#${no}`);
    }
  });
  res.json({ ok: true, cost: total });
}));

// ---------- manual edits ----------
r.put('/projects/:id/bible', wrap(async (req, res) => {
  const p = mine(req); const b = { ...J(p.bible, {}) };
  for (const k of ['characters', 'locations', 'style', 'logline', 'synopsis', 'title']) if (req.body[k] !== undefined) b[k] = req.body[k];
  D.save(p.id, { bible: b }); res.json(view(D.load(p.id)));
}));
r.put('/projects/:id/episodes/:no', wrap(async (req, res) => {
  const p = mine(req); const eps = J(p.episodes, []); const ep = eps.find((e) => e.no === Number(req.params.no)); if (!ep) return res.status(404).end();
  for (const k of ['title', 'summary', 'hook', 'beats', 'cliffhanger', 'paywall', 'target_seconds', 'script']) if (req.body[k] !== undefined) ep[k] = req.body[k];
  D.save(p.id, { episodes: eps }); res.json(view(D.load(p.id)));
}));
const SHOT_FIELDS = ['scene', 'location_id', 'characters', 'size', 'angle', 'move', 'duration', 'visual', 'dialogue', 'sound', 'transition', 'prompt', 'prompts', 'refs', 'pose'];
function editShots(req, fn) {
  const p = mine(req); const eps = J(p.episodes, []); const ep = eps.find((e) => e.no === Number(req.params.no));
  if (!ep) { const e = new Error('not_found'); e.code = 404; throw e; }
  fn(ep, p); D.save(p.id, { episodes: eps }); return view(D.load(p.id));
}
const cleanShot = (b, p) => {
  const o = {};
  for (const k of SHOT_FIELDS) if (b[k] !== undefined) o[k] = b[k];
  if (o.duration !== undefined) { const vm = D.videoModel(J(p.settings, {}).video_model_id); o.duration = Math.max(1, Math.min(Number(vm?.max_sec) || 30, Number(o.duration) || 4)); }
  if (Array.isArray(o.refs)) o.refs = o.refs.map(Number).slice(0, D.MAX_REFS);
  if (o.prompts !== undefined) { // per-model prompt versions: { [video model id]: { text } }; an empty text removes that version
    const ids = new Set(all("SELECT id FROM models WHERE kind='video'").map((m) => String(m.id)));
    o.prompts = Object.fromEntries(Object.entries(o.prompts && typeof o.prompts === 'object' ? o.prompts : {})
      .filter(([k, v]) => ids.has(String(k)) && String(v?.text || '').trim()).map(([k, v]) => [k, { text: String(v.text).trim().slice(0, 3000), at: Number(v.at) || now() }]));
  }
  if (o.pose !== undefined) o.pose = o.pose && get('SELECT id FROM poses WHERE id=? AND user_id=?', Number(o.pose.id), p.user_id) ? { id: Number(o.pose.id), kind: o.pose.kind === 'clay' ? 'clay' : 'lineart' } : null;
  return o;
};
r.put('/projects/:id/episodes/:no/shots/:sid', wrap(async (req, res) => res.json(editShots(req, (ep, p) => {
  const s = (ep.shots || []).find((x) => x.id === req.params.sid); if (!s) return;
  const o = cleanShot(req.body, p);
  // remember which prompt texts the user wrote by hand (shown on each take as "edited by you" vs "written by the system")
  if (o.prompt !== undefined && String(o.prompt) !== String(s.prompt || '')) o.prompt_by = 'user';
  if (o.prompts) for (const [k, v] of Object.entries(o.prompts)) { const old = s.prompts?.[k]; v.by = old && old.text === v.text ? old.by : 'user'; if (old && old.text === v.text) v.at = old.at; if (!v.by) delete v.by; }
  Object.assign(s, o);
}))));
r.post('/projects/:id/episodes/:no/shots', wrap(async (req, res) => res.json(editShots(req, (ep, p) => {
  const i = (ep.shots || []).findIndex((x) => x.id === req.body.after);
  const s = { id: crypto.randomBytes(4).toString('hex'), scene: '', location_id: '', characters: [], size: 'ms', angle: 'eye', move: 'static', duration: 4, visual: '', dialogue: [], sound: '', transition: 'cut', prompt: '', refs: null, ...cleanShot(req.body, p) };
  ep.shots = ep.shots || []; ep.shots.splice(i < 0 ? ep.shots.length : i + 1, 0, s);
}))));
r.post('/projects/:id/episodes/:no/shots/:sid/move', wrap(async (req, res) => res.json(editShots(req, (ep) => {
  const i = ep.shots.findIndex((x) => x.id === req.params.sid); const j = i + (Number(req.body.dir) < 0 ? -1 : 1);
  if (i >= 0 && j >= 0 && j < ep.shots.length) [ep.shots[i], ep.shots[j]] = [ep.shots[j], ep.shots[i]];
}))));
r.delete('/projects/:id/episodes/:no/shots/:sid', wrap(async (req, res) => res.json(editShots(req, (ep) => { ep.shots = (ep.shots || []).filter((x) => x.id !== req.params.sid); }))));

// ---------- reference images (max 9 per character / location, max 9 per shot) ----------
// the whole set of one character / location (max 9 files) must stay under the upload limit (admin setting, default 60 MB)
const entityBytes = (req) => all('SELECT r.file FROM dr_refs r JOIN dr_projects p ON p.id=r.project_id WHERE r.project_id=? AND p.user_id=? AND r.entity=?', req.params.id, req.user.id, String(req.body?.entity || '').slice(0, 20)).reduce((n, x) => n + U.sizeOf(x.file), 0);
r.post('/projects/:id/refs', U.precheck, disk.array('files', D.MAX_REFS), U.dropOnError, U.postcheck(entityBytes), wrap(async (req, res) => {
  let p; try { p = mine(req); } catch (e) { U.drop(req); throw e; }
  const entity = String(req.body.entity || '').slice(0, 20);
  if (!entity) { U.drop(req); return res.status(400).json({ error: 'invalid' }); }
  const have = get('SELECT COUNT(*) n FROM dr_refs WHERE project_id=? AND entity=?', p.id, entity).n;
  const files = req.files || [];
  if (have + files.length > D.MAX_REFS) { U.drop(req); return res.status(400).json({ error: 'refs_limit', max: D.MAX_REFS }); }
  files.forEach((f, i) => run('INSERT INTO dr_refs(project_id,entity,file,is_primary,created_at) VALUES(?,?,?,?,?)', p.id, entity, f.filename, have === 0 && i === 0 ? 1 : 0, now()));
  res.json(view(D.load(p.id)));
}));
// add a character card / set sheet from the actor or set assistant (own sheet, or a library item the user has paid for)
r.post('/projects/:id/refs/from-asset', wrap(async (req, res) => {
  const p = mine(req); const entity = String(req.body.entity || '').slice(0, 20);
  if (!entity) return res.status(400).json({ error: 'invalid' });
  if (get('SELECT COUNT(*) n FROM dr_refs WHERE project_id=? AND entity=?', p.id, entity).n >= D.MAX_REFS) return res.status(400).json({ error: 'refs_limit', max: D.MAX_REFS });
  if (get("SELECT 1 FROM dr_refs WHERE project_id=? AND entity=? AND file=?", p.id, entity, 'lib:' + Number(req.body.asset_id))) return res.json(view(D.load(p.id)));
  const f = A.refFileFor(p.user_id, Number(req.body.asset_id));
  if (!f) return res.status(404).json({ error: 'not_found' });
  const have = get('SELECT COUNT(*) n FROM dr_refs WHERE project_id=? AND entity=?', p.id, entity).n;
  run('INSERT INTO dr_refs(project_id,entity,file,is_primary,created_at) VALUES(?,?,?,?,?)', p.id, entity, f.file, have === 0 ? 1 : 0, now());
  res.json(view(D.load(p.id)));
}));
r.put('/projects/:id/refs/:rid/primary', wrap(async (req, res) => {
  const p = mine(req); const x = get('SELECT * FROM dr_refs WHERE id=? AND project_id=?', req.params.rid, p.id); if (!x) return res.status(404).end();
  run('UPDATE dr_refs SET is_primary=0 WHERE project_id=? AND entity=?', p.id, x.entity); run('UPDATE dr_refs SET is_primary=1 WHERE id=?', x.id);
  res.json(view(D.load(p.id)));
}));
r.delete('/projects/:id/refs/:rid', wrap(async (req, res) => {
  const p = mine(req); const x = get('SELECT * FROM dr_refs WHERE id=? AND project_id=?', req.params.rid, p.id);
  if (x) { run('DELETE FROM dr_refs WHERE id=?', x.id); if (!String(x.file).startsWith('lib:')) fs.rmSync(path.join(UP, x.file), { force: true }); }
  res.json(view(D.load(p.id)));
}));

// ---------- render shots with the chosen video model ----------
// reserve one take: job row + payment. No await in here, so parallel requests see the pending take and the lower balance.
function reserveShot(p, ep, shot, vm, res) {
  const cost = D.shotCost(vm, shot, res.mult);
  const pose = shot.pose?.id ? get('SELECT * FROM poses WHERE id=? AND user_id=?', shot.pose.id, p.user_id) : null;
  const pf = pose ? (shot.pose.kind === 'clay' ? pose.clay || pose.lineart : pose.lineart || pose.clay) : '';
  const poseUrl = pf ? pub() + '/media/uploads/' + pf : '';
  const refs = D.refsFor(p, shot).map((id) => get('SELECT file FROM dr_refs WHERE id=?', id)).filter(Boolean).map((x) => A.refUrl(x.file, pub()));
  const s = J(p.settings, {});
  const prompt = D.shotPrompt(p, shot, vm); const seed = Math.floor(Math.random() * 1e6);
  const own = vm && shot.prompts?.[vm.id]?.text;
  // everything this take was made from, so the user can review it later (and restore the prompt of a good take)
  const params = { project_id: p.id, ep: ep.no, shot_id: shot.id, model_id: vm.id, model_name: vm.name, duration: shot.duration, resolution: res.id, aspect: s.aspect || '9:16', seed,
    prompt, prompt_base: own || shot.prompt || '', prompt_src: own ? 'model' : 'generic', prompt_by: (own ? shot.prompts[vm.id].by : shot.prompt_by) === 'user' ? 'user' : 'system',
    refs: D.refsFor(p, shot).map((id) => get('SELECT id,entity,file FROM dr_refs WHERE id=?', id)).filter(Boolean),
    pose: pf ? { id: pose.id, kind: shot.pose.kind, file: pf, name: pose.name || '' } : null,
    shot: { visual: shot.visual, size: shot.size, angle: shot.angle, move: shot.move, characters: shot.characters || [], location_id: shot.location_id || '', dialogue: shot.dialogue || [] } };
  const x = run("INSERT INTO jobs(user_id,kind,title,params,status,cost,created_at) VALUES(?,'shot',?,?,'queued',?,?)", p.user_id, `${p.title} E${ep.no}`.slice(0, 120), JSON.stringify(params), cost, now());
  const id = Number(x.lastInsertRowid);
  try { spend(p.user_id, cost, 'director_shot', 'job:' + id, 'job:' + id); } catch (e) { run('DELETE FROM jobs WHERE id=?', id); throw e; }
  // send it to the video model; a failed submit is refunded
  return async () => {
    if (!run("UPDATE jobs SET created_at=? WHERE id=? AND status='queued'", now(), id).changes) return; // waited too long: already given up and refunded
    try {
      const u = await up.templateSubmit('video', { prompt, image_url: '', image_urls: refs, pose_url: poseUrl, aspect_ratio: s.aspect || '9:16', duration: Math.ceil(Number(shot.duration) || 4), resolution: res.id, seed }, p.user_id, { upstreamId: vm.upstream_id, model: vm.model });
      run("UPDATE jobs SET status='running', upstream=? WHERE id=?", JSON.stringify(u), id);
    } catch (e) {
      run("UPDATE jobs SET status='failed', error=?, finished_at=? WHERE id=?", String(e.message).slice(0, 300), now(), id);
      refundPaid('job:' + id);
    }
  };
}
r.post('/projects/:id/render', wrap(async (req, res) => {
  const p = mine(req); const vm = D.videoModel(req.body.model_id || J(p.settings, {}).video_model_id);
  if (!vm) return res.status(400).json({ error: 'no_video_model' });
  if (!pub()) return res.status(400).json({ error: 'public_url_required' });
  const reso = pickResolution(req.body.resolution || J(p.settings, {}).resolution);
  D.save(p.id, { settings: { ...J(p.settings, {}), resolution: reso.id, video_model_id: vm.id } });
  const jobs = shotJobs(p); const eps = J(p.episodes, []);
  const want = [];
  for (const ep of eps) for (const s of ep.shots || []) {
    const pick = Array.isArray(req.body.shots) ? req.body.shots.includes(s.id) : (req.body.episodes === 'all' || (req.body.episodes || []).map(Number).includes(ep.no));
    const j = jobs[s.id];
    if (!pick || j?.pending) continue; // a new take of this shot is already being made
    if (Array.isArray(req.body.shots) || !j || ['failed', 'expired'].includes(j.status)) want.push([ep, s]); // batch skips shots already rendered
  }
  if (!want.length) return res.status(400).json({ error: 'nothing_to_render' });
  if (want.some(([, s]) => Number(s.duration) > Number(vm.max_sec))) return res.status(400).json({ error: 'shot_too_long' });
  const total = want.reduce((n, [, s]) => n + D.shotCost(vm, s, reso.mult), 0);
  if (balance(p.user_id) < total) return res.status(402).json({ error: 'insufficient_credits' });
  await JB.each(want.map(([ep, s]) => reserveShot(p, ep, s, vm, reso)), (submit) => submit(), 3);
  // a fresh take becomes the active one when it finishes (an earlier choice is cleared; the user can switch back any time)
  const fresh = D.load(p.id); if (!fresh) return res.status(404).json({ error: 'not_found' }); // deleted meanwhile
  const feps = J(fresh.episodes, []); const ids = new Set(want.map(([, s]) => s.id));
  for (const e of feps) for (const s of e.shots || []) if (ids.has(s.id)) delete s.take;
  D.save(p.id, { episodes: feps });
  res.json({ ok: true, count: want.length, cost: total });
}));

// ---------- takes: every render of a shot, with exactly what it was made from ----------
const entName = (b, id) => ((b.characters || []).find((c) => c.id === id) || (b.locations || []).find((l) => l.id === id) || {}).name || id;
const fileInfo = (f) => (String(f).startsWith('lib:') ? { url: `/api/assets/${String(f).slice(4)}/preview`, gone: false, locked: true, kind: 'image' }
  : { url: '/media/uploads/' + f, gone: !fs.existsSync(path.join(UP, path.basename(f))), kind: U.isVideo(f) ? 'video' : 'image' });
function takeOut(p, j, v, i) {
  const b = J(p.bible, {}); const x = j.x; const active = v.active.id === j.id; const P = ST.policy();
  const purged = x.purged || (j.status === 'done' && !j.result_file ? 'expired' : '');
  return { id: j.id, no: i + 1, status: takeStatus(j), url: j.result_file ? '/media/uploads/' + j.result_file : '', error: j.error, cost: j.cost, at: j.created_at, finished_at: j.finished_at,
    active, chosen: active && v.chosen, model_id: x.model_id, model_name: x.model_name || get('SELECT name FROM models WHERE id=?', Number(x.model_id))?.name || '',
    resolution: x.resolution, duration: x.duration, aspect: x.aspect || '', seed: x.seed ?? null,
    prompt: x.prompt ?? null, prompt_base: x.prompt_base ?? null, prompt_src: x.prompt_src || '', prompt_by: x.prompt_by || '',
    refs: Array.isArray(x.refs) ? x.refs.map((r) => ({ id: r.id, entity: r.entity, name: entName(b, r.entity), ...fileInfo(r.file) })) : null,
    pose: x.pose ? { name: x.pose.name, kind: x.pose.kind, ...fileInfo(x.pose.file) } : null, shot: x.shot || null,
    purged, expires_at: purged || j.status !== 'done' ? null : active ? ST.expiresAt('work', j.finished_at || j.created_at, P) : ST.expiresAt('take', j.created_at, P) };
}
r.get('/projects/:id/shots/:sid/takes', wrap(async (req, res) => {
  const p = mine(req); const v = ST.shotTakes(p)[req.params.sid];
  res.json({ shot_id: req.params.sid, takes: v ? v.list.map((j, i) => takeOut(p, j, v, i)).reverse() : [], policy: view(p).storage });
}));
// choose which take is used (rough cut, auto-edit, episode download); job_id null → back to "newest finished take"
r.put('/projects/:id/episodes/:no/shots/:sid/take', wrap(async (req, res) => {
  const want = req.body.job_id == null ? null : Number(req.body.job_id);
  res.json(editShots(req, (ep, p) => {
    const s = (ep.shots || []).find((x) => x.id === req.params.sid); if (!s) { const e = new Error('not_found'); e.code = 404; throw e; }
    if (want === null) { delete s.take; return; }
    const j = (ST.shotTakes(p)[s.id]?.list || []).find((x) => x.id === want);
    if (!j || !ST.okTake(j)) { const e = new Error('take_unavailable'); e.code = 400; throw e; }
    s.take = j.id;
  }));
}));
// delete one take (its video file is released; the record disappears from the list)
r.delete('/projects/:id/takes/:jid', wrap(async (req, res) => {
  const p = mine(req);
  const j = get("SELECT * FROM jobs WHERE id=? AND user_id=? AND kind='shot' AND json_extract(params,'$.project_id')=?", Number(req.params.jid), p.user_id, p.id);
  if (!j) return res.status(404).json({ error: 'not_found' });
  if (['queued', 'running'].includes(j.status)) return res.status(409).json({ error: 'busy' });
  run("UPDATE jobs SET result_file='', params=json_set(params,'$.purged','user','$.purged_at',?) WHERE id=?", now(), j.id);
  if (j.result_file) { ST.trash(j.result_file, 'take'); ST.soon(); }
  const eps = J(p.episodes, []); let ch = false;
  for (const e of eps) for (const s of e.shots || []) if (Number(s.take) === j.id) { delete s.take; ch = true; }
  if (ch) D.save(p.id, { episodes: eps });
  res.json(view(D.load(p.id)));
}));

// ---------- free episode download: the chosen take of every shot + prompts + storyboard + subtitles + references ----------
const safeName = (x) => String(x || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'file';
r.get('/projects/:id/episodes/:no/package.zip', wrap(async (req, res) => {
  const p = mine(req); const ep = J(p.episodes, []).find((e) => e.no === Number(req.params.no)); if (!ep) return res.status(404).end();
  const b = J(p.bible, {}); const takes = ST.shotTakes(p);
  const shots = (ep.shots || []).map((s, i) => ({ s, i, v: takes[s.id] })).map((x) => ({ ...x, j: x.v && ST.okTake(x.v.active) ? x.v.active : null }))
    .map((x) => ({ ...x, file: x.j ? path.join(UP, path.basename(x.j.result_file)) : '' })).map((x) => ({ ...x, ok: !!x.file && fs.existsSync(x.file) }));
  const clips = shots.filter((x) => x.ok);
  if (!clips.length) return res.status(400).json({ error: 'no_finished_shots' });
  const nn = (i) => String(i + 1).padStart(2, '0');
  const entries = []; const refSeen = new Map(); const lines = [];
  let t = 0; const segs = [];
  for (const x of shots) {
    const s = x.s; const jx = x.j?.x || {};
    const len = x.ok && hasFfmpeg() ? probeDur(x.file) : Number(jx.duration || s.duration) || 4;
    if (x.ok) { entries.push({ name: `clips/${nn(x.i)}.mp4`, file: x.file }); segs.push({ shot: s, start: t, use: len }); t += len; }
    const refNames = [];
    for (const r0 of [...(Array.isArray(jx.refs) ? jx.refs : []), ...(jx.pose ? [{ entity: 'pose', file: jx.pose.file, pose: true }] : [])]) {
      if (String(r0.file).startsWith('lib:')) { refNames.push(`${entName(b, r0.entity)} (library asset, preview only)`); continue; }
      const f = path.join(UP, path.basename(r0.file)); if (!fs.existsSync(f)) continue;
      if (!refSeen.has(r0.file)) { const k = r0.pose ? 'pose' : safeName(entName(b, r0.entity)); const n = [...refSeen.values()].filter((v) => v.startsWith(`refs/${k}_`)).length + 1; refSeen.set(r0.file, `refs/${k}_${n}${path.extname(r0.file)}`); entries.push({ name: refSeen.get(r0.file), file: f }); }
      refNames.push(refSeen.get(r0.file));
    }
    lines.push(`#${nn(x.i)}  ${s.duration}s · ${s.size}/${s.angle}/${s.move}${x.ok ? `  →  clips/${nn(x.i)}.mp4` : '  (no finished take / 未生成)'}`,
      s.visual ? `  visual: ${s.visual}` : '', ...(s.dialogue || []).filter((d) => d?.text).map((d) => `  ${nameOf(b, d.char)}: ${d.text}`),
      x.j ? `  take ${x.v.list.indexOf(x.j) + 1}/${x.v.list.length} · ${jx.model_name || ''} · ${jx.resolution || ''} · seed ${jx.seed ?? '-'} · ${new Date(x.j.created_at).toISOString().slice(0, 16).replace('T', ' ')}` : '',
      refNames.length ? `  references: ${refNames.join(', ')}` : '', '  prompt:', ...String(jx.prompt || D.shotPrompt(p, s, D.videoModel(jx.model_id || J(p.settings, {}).video_model_id))).split('\n').map((l) => '    ' + l), '');
  }
  const srt = AE.buildSrt(segs);
  if (srt) entries.push({ name: 'subtitles.srt', data: Buffer.from('﻿' + srt.replace(/\n/g, '\r\n'), 'utf8') });
  const mf = ep.final?.music?.file && path.join(UP, path.basename(ep.final.music.file));
  if (mf && fs.existsSync(mf)) entries.push({ name: 'music/bgm' + path.extname(mf), file: mf });
  const title = `${b.title || p.title} — EP${ep.no} ${ep.title || ''}`.trim();
  entries.push({ name: 'prompts.txt', data: Buffer.from('﻿' + [title, '', ...lines].join('\r\n'), 'utf8') });
  entries.push({ name: 'storyboard.csv', data: Buffer.from(boardCsv(p, [ep.no]), 'utf8') });
  entries.push({ name: 'README.txt', data: Buffer.from('﻿' + [title, '',
    '【中文】本集素材（免费下载，不需要自动剪辑）：',
    '· clips/：每个分镜当前采用的那一版视频，按编号排好顺序，直接拖进剪映 / CapCut / Premiere 时间线即可。',
    '· subtitles.srt：按镜头顺序生成的台词字幕，剪映里「字幕 → 导入字幕」。',
    '· prompts.txt：每个镜头用的模型、分辨率、种子和完整提示词；storyboard.csv：分镜表。',
    '· refs/：生成时用到的人物 / 场景参考图和姿势图（素材库的版权素材只给预览，不在包里）。',
    ...(mf && fs.existsSync(mf) ? ['· music/：上一次自动剪辑用的背景音乐。'] : []),
    '', '[English] Episode materials (free download, no auto-edit needed):',
    '· clips/: the take currently chosen for each shot, numbered in order — drop them onto a CapCut / Premiere timeline.',
    '· subtitles.srt: dialogue captions in shot order (CapCut: Text → Import captions).',
    '· prompts.txt: model, resolution, seed and full prompt of every shot; storyboard.csv: the shot list.',
    '· refs/: character / location reference images and pose images used for the shots (paid library assets are not included).',
  ].join('\r\n'), 'utf8') });
  const out = path.join(ST.TMP, `pkg-${crypto.randomBytes(6).toString('hex')}.zip`);
  try { AE.writeZip(out, entries); } catch (e) { fs.rmSync(out, { force: true }); throw e; }
  res.download(out, `${safeName(b.title || p.title)}-EP${ep.no}.zip`, () => fs.rmSync(out, { force: true }));
}));

// ---------- rewrite shot prompts for the chosen video model ----------
// shots: [ids] → done now (one episode); otherwise episodes: [no] → background task, charged per episode
r.post('/projects/:id/optimize', wrap(async (req, res) => {
  const p = mine(req); const vm = D.videoModel(req.body.model_id);
  if (!vm) return res.status(400).json({ error: 'no_video_model' });
  if (!up.hasCap('llm')) return res.status(400).json({ error: 'no_llm_upstream' });
  const eps = J(p.episodes, []);
  if (Array.isArray(req.body.shots) && req.body.shots.length) {
    const ids = req.body.shots.map(String).slice(0, 50);
    const ep = eps.find((e) => (e.shots || []).some((x) => ids.includes(x.id)));
    if (!ep) return res.status(404).json({ error: 'not_found' });
    D.assertIdle(p);
    const cost = prices(p).prompt_opt_shot * ids.length;
    if (balance(p.user_id) < cost) return res.status(402).json({ error: 'insufficient_credits' });
    const refund = D.charge(p.user_id, cost, 'director_prompt', `p${p.id}e${ep.no}:${ids.join(',')}`);
    try { await D.optimizePrompts(D.load(p.id), ep.no, vm, ids); } catch (e) { refund && refund(); throw e; }
    return res.json({ ...view(D.load(p.id)), cost });
  }
  D.assertIdle(p);
  const nos = epList(p, req.body.episodes).filter((no) => eps.find((e) => e.no === no)?.shots?.length);
  if (!nos.length) return res.status(400).json({ error: 'storyboard_required' });
  const per = prices(p).prompt_opt_ep; const total = per * nos.length;
  if (balance(p.user_id) < total) return res.status(402).json({ error: 'insufficient_credits' });
  D.runTask(D.load(p.id), 'optimize', nos.length, async (tick) => {
    let i = 0;
    for (const no of nos) {
      const refund = D.charge(p.user_id, per, 'director_prompt', `p${p.id}e${no}m${vm.id}`); tick.charged(refund);
      try { await D.optimizePrompts(D.load(p.id), no, vm); } catch (e) { refund && refund(); if (nos.length === 1) throw e; }
      tick(++i, `#${no}`);
    }
  });
  res.json({ ok: true, cost: total });
}));

// ---------- rough cut: concatenate the finished shots of an episode (needs ffmpeg on the server) ----------
const probeAudio = (f) => { const x = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', f]); return String(x.stdout || '').trim().length > 0; };
const probeDur = (f) => Number(String(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).stdout || '').trim()) || 4;
r.post('/projects/:id/episodes/:no/assemble', wrap(async (req, res) => {
  if (!hasFfmpeg()) return res.status(400).json({ error: 'ffmpeg_missing' });
  const p = mine(req); const eps = J(p.episodes, []); const ep = eps.find((e) => e.no === Number(req.params.no)); if (!ep) return res.status(404).end();
  const jobs = shotJobs(p);
  const files = (ep.shots || []).map((s) => jobs[s.id]).filter((j) => j && j.status === 'done' && j.url).map((j) => path.join(UP, path.basename(j.url)));
  if (!files.length) return res.status(400).json({ error: 'no_finished_shots' });
  const short = { '480p': 480, '720p': 720, '1080p': 1080, '2k': 1440, '4k': 2160 }[J(p.settings, {}).resolution] || 720;
  const long = Math.round((short * 16) / 9 / 2) * 2;
  const [W, H] = (J(p.settings, {}).aspect || '9:16') === '16:9' ? [long, short] : [short, long];
  const args = ['-y']; const filters = []; let concat = '';
  files.forEach((f, i) => { args.push('-i', f); });
  files.forEach((f, i) => {
    filters.push(`[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v${i}]`);
    filters.push(probeAudio(f) ? `[${i}:a]aresample=44100,aformat=channel_layouts=stereo[a${i}]` : `aevalsrc=0:c=stereo:s=44100:d=${probeDur(f)}[a${i}]`);
    concat += `[v${i}][a${i}]`;
  });
  filters.push(`${concat}concat=n=${files.length}:v=1:a=1[v][a]`);
  const name = crypto.randomBytes(10).toString('hex') + '.mp4';
  args.push('-filter_complex', filters.join(';'), '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-c:a', 'aac', '-movflags', '+faststart', path.join(UP, name));
  await new Promise((ok, bad) => { const x = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] }); let err = ''; x.stderr.on('data', (d) => { err = (err + d).slice(-800); }); x.on('error', bad); x.on('close', (c) => (c === 0 ? ok() : bad(new Error('ffmpeg: ' + err.slice(-200))))); });
  let old;
  D.updateEpisode(p.id, ep.no, (e) => { old = e.cut?.file; e.cut = { file: name, url: '/media/uploads/' + name, shots: files.length, at: now() }; });
  if (old) { ST.trash(old, 'cut'); ST.soon(); }
  res.json(view(D.load(p.id)));
}));

// ---------- auto-edit: transitions + subtitles + BGM ducked under dialogue + beat-synced cuts + material pack ----------
r.post('/projects/:id/episodes/:no/autoedit', wrap(async (req, res) => {
  if (!hasFfmpeg()) return res.status(400).json({ error: 'ffmpeg_missing' });
  const p = mine(req); D.assertIdle(p);
  const ep = J(p.episodes, []).find((e) => e.no === Number(req.params.no)); if (!ep) return res.status(404).end();
  const jobs = shotJobs(p);
  const clips = (ep.shots || []).map((s) => ({ shot: s, j: jobs[s.id] })).filter((x) => x.j && x.j.status === 'done' && x.j.url)
    .map((x) => ({ shot: x.shot, file: path.join(UP, path.basename(x.j.url)) })).filter((x) => fs.existsSync(x.file));
  if (!clips.length) return res.status(400).json({ error: 'no_finished_shots' });
  const b = req.body || {};
  const opts = { music: ['ai', 'keep', 'library', 'none'].includes(b.music) ? b.music : 'none', song_id: b.song_id, mood: String(b.mood || '').slice(0, 300),
    subtitles: b.subtitles !== false, transitions: ['storyboard', 'cut', 'soft'].includes(b.transitions) ? b.transitions : 'storyboard', beat_sync: b.beat_sync !== false };
  if (opts.music === 'ai' && !up.hasCap('music')) return res.status(400).json({ error: 'no_music_upstream' });
  if (opts.music === 'keep' && !ep.final?.music?.file) opts.music = 'none';
  if (opts.music === 'library' && !get('SELECT id FROM songs WHERE id=? AND user_id=?', Number(opts.song_id) || 0, req.user.id)) return res.status(opts.song_id ? 404 : 400).json({ error: opts.song_id ? 'not_found' : 'invalid_input' });
  const cost = clips.length * settingNum('dr_autoedit_shot') + (opts.music === 'ai' ? settingNum('dr_autoedit_music') : 0);
  const refund = D.charge(req.user.id, cost, 'director_autoedit', `${p.id}:${ep.no}`);
  D.runTask(p, 'autoedit', 4, withRefund(refund, async (tick) => {
    const out = await AE.autoEdit(p, ep, clips, opts, { tick, askJSON: D.askJSON, userId: req.user.id });
    const fresh = D.load(p.id); const eps = J(fresh.episodes, []); const e2 = eps.find((e) => e.no === ep.no);
    const old = e2.final;
    e2.final = { ...out, cost, at: now() };
    D.save(p.id, { episodes: eps });
    if (old) { ST.trash([old.file, old.pack, old.music?.file].filter(Boolean), 'final'); ST.soon(); } // the music file survives when the new cut kept it
  }), refund);
  res.json({ ok: true, cost, shots: clips.length });
}));

// ---------- exports ----------
const nameOf = (b, id) => ((b.characters || []).find((c) => c.id === id) || {}).name || id;
r.get('/projects/:id/export/script.txt', wrap(async (req, res) => {
  const p = mine(req); const b = J(p.bible, {}); const want = req.query.ep ? [Number(req.query.ep)] : null;
  const out = [`${b.title || p.title}`, b.logline || '', ''];
  for (const ep of J(p.episodes, []).filter((e) => !want || want.includes(e.no))) {
    out.push(`==================== ${ep.no}. ${ep.title} (${ep.target_seconds}s) ====================`, '');
    for (const sc of ep.script?.scenes || []) {
      out.push(`${ep.no}-${sc.id}  ${sc.heading || ''}`, '');
      for (const bl of sc.blocks || []) out.push(bl.t === 'dialogue' ? `        ${nameOf(b, bl.char)}${bl.vo ? ' (V.O.)' : ''}${bl.paren ? `\n      (${bl.paren})` : ''}\n    ${bl.text}\n` : `${bl.text}\n`);
    }
  }
  res.type('text/plain; charset=utf-8').attachment(`script-${p.id}.txt`).send(out.join('\n'));
}));
function boardCsv(p, want) {
  const b = J(p.bible, {});
  const q = (v) => `"${String(v ?? '').replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`; // no spreadsheet formulas
  const rows = [['episode', 'shot', 'scene', 'duration_s', 'size', 'angle', 'move', 'characters', 'location', 'visual', 'dialogue', 'sound', 'transition', 'prompt']];
  for (const ep of J(p.episodes, []).filter((e) => !want || want.includes(e.no))) (ep.shots || []).forEach((s, i) => rows.push([ep.no, i + 1, s.scene, s.duration, s.size, s.angle, s.move,
    (s.characters || []).map((c) => nameOf(b, c)).join(' / '), ((b.locations || []).find((l) => l.id === s.location_id) || {}).name || '', s.visual,
    (s.dialogue || []).map((d) => `${nameOf(b, d.char)}: ${d.text}`).join(' | '), s.sound, s.transition, s.prompt]));
  return '\ufeff' + rows.map((r_) => r_.map(q).join(',')).join('\r\n');
}
r.get('/projects/:id/export/storyboard.csv', wrap(async (req, res) => {
  const p = mine(req); const want = req.query.ep ? [Number(req.query.ep)] : null;
  res.type('text/csv; charset=utf-8').attachment(`storyboard-${p.id}.csv`).send(boardCsv(p, want));
}));

module.exports = r;
