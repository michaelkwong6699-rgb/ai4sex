// Customer + public API
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { all, get, run, now, J, setting, settingNum, balance, addCredits, spend, refundPaid, retryRefunds, rate, DATA_DIR, resolutions, pickResolution } = require('./db');
const { createUser, checkPass, hashPass, hasPass, newSession, dropSession, setSession, tokHash, requireUser, userFromReq, readToken, audit, SESSION_COOKIE } = require('./auth');
const OA = require('./oauth');
const ingest = require('./engine/ingest');
const U = require('./uploads');
const JB = require('./jobs');
const { getRoom, dropRoom, DEFAULT_CONFIG, merge } = require('./engine/room');
const kb = require('./engine/kb');
const up = require('./engine/upstream');
const brain = require('./engine/brain');
const nlu = require('./engine/nlu');
const culture = require('./engine/culture');

const r = express.Router();
const UP = path.join(DATA_DIR, 'uploads');
const upload = multer({
  storage: multer.diskStorage({ destination: UP, filename: (q, f, cb) => cb(null, crypto.randomBytes(10).toString('hex') + path.extname(f.originalname).toLowerCase().slice(0, 6)) }),
  limits: { fileSize: 2048 * 1024 * 1024 }, // real cap: admin setting upload_max_mb, enforced by ./uploads
  // allowlist only media and document types: an uploaded .html/.svg/.js would otherwise be served from our own origin (stored XSS)
  fileFilter: (q, f, cb) => (SAFE_EXT.test(f.originalname) ? cb(null, true) : cb(Object.assign(new Error('file_type'), { status: 400 }))),
});
const SAFE_EXT = /\.(jpe?g|png|webp|gif|bmp|mp4|mov|m4v|webm|mp3|wav|m4a|aac|ogg|opus|flac|pdf|docx|txt|md|csv)$/i;
const rid = () => crypto.randomBytes(5).toString('hex');
const own = (table, id, uid) => get(`SELECT * FROM ${table} WHERE id=? AND user_id=?`, id, uid);
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => { const st = typeof e.code === 'number' ? e.code : e.status || 500; if (st >= 500) console.error(e); res.status(st).json({ error: String(e.message || e) }); });

// ---------------- auth ----------------
// sign-ups: human check + at most 10 new accounts per IP per hour
r.post('/auth/register', wrap(async (req, res) => {
  const { email, password, name, lang, region } = req.body || {};
  if (setting('register_open') === '0') return res.status(403).json({ error: 'register_closed' });
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' || password.length < 8 || password.length > 200) return res.status(400).json({ error: 'invalid_input' });
  const regKey = 'reg:' + (req.ip || '');
  if (rate.count(regKey, 3600000) >= 10) return res.status(429).json({ error: 'too_many_attempts' });
  if (!(await OA.humanOk(req))) return res.status(400).json({ error: 'human_check_failed' });
  if (get('SELECT id FROM users WHERE email=?', email.toLowerCase().trim())) return res.status(409).json({ error: 'email_taken' });
  rate.hit(regKey);
  const id = createUser({ email, password, name: typeof name === 'string' ? name : '', lang, region, source: typeof req.body.source === 'string' ? req.body.source : 'web' });
  const token = newSession(id);
  setSession(req, res, token); res.json({ ok: true, token });
}));
// brute-force protection: 10 failed logins per account or 30 per IP within 15 minutes -> wait
const failCount = (k) => rate.count('login:' + k, 15 * 60000);
const addFail = (k) => rate.hit('login:' + k);
r.post('/auth/login', wrap(async (req, res) => {
  const { email, password } = req.body || {};
  const em = String(email || '').toLowerCase().trim(); const ip = 'ip:' + (req.ip || '');
  if (failCount('em:' + em) >= 10 || failCount(ip) >= 30) return res.status(429).json({ error: 'too_many_attempts' });
  // human check: always, or only after 3 failed tries for this e-mail / IP (admin setting)
  const cl = setting('captcha_login') || 'fail';
  if (OA.captchaMode() !== 'off' && (cl === 'always' || (cl === 'fail' && (failCount('em:' + em) >= 3 || failCount(ip) >= 3))) && !(await OA.humanOk(req))) return res.status(400).json({ error: 'human_check_required' });
  if (typeof password !== 'string' || password.length > 200 || em.length > 254) { addFail(ip); return res.status(401).json({ error: 'bad_credentials' }); }
  const u = get('SELECT * FROM users WHERE email=?', em);
  if (!u || !checkPass(String(password || ''), u.pass)) { addFail('em:' + em); addFail(ip); return res.status(401).json({ error: 'bad_credentials' }); }
  rate.clear('login:em:' + em);
  if (u.status !== 'active') return res.status(403).json({ error: 'account_' + u.status });
  const token = newSession(u.id);
  setSession(req, res, token); res.json({ ok: true, token, role: u.role });
}));
r.post('/auth/logout', (req, res) => { const t = readToken(req); if (t) dropSession(t); res.clearCookie(SESSION_COOKIE, { path: '/' }).json({ ok: true }); });

function activeAnnouncements(u) {
  const t = now();
  return all('SELECT * FROM announcements WHERE (publish_at IS NULL OR publish_at<=?) AND (expire_at IS NULL OR expire_at>?) ORDER BY pinned DESC, id DESC LIMIT 20', t, t)
    .filter((a) => { const tg = J(a.target, {}); return (!tg.lang || tg.lang === u.lang) && (!tg.plan || tg.plan === u.plan) && (!tg.role || tg.role === u.role); })
    .map((a) => { const i = J(a.i18n, {}); const c = i[u.lang] || (u.lang === 'zh' ? i.zh || i.en : i.en || i.zh) || Object.values(i)[0] || {}; return { id: a.id, type: a.type, pinned: !!a.pinned, title: c.title, body: c.body, read: !!get('SELECT 1 FROM ann_reads WHERE ann_id=? AND user_id=?', a.id, u.id), created_at: a.created_at }; });
}
r.get('/me', requireUser, (req, res) => res.json({ user: req.user, balance: balance(req.user.id), announcements: activeAnnouncements(req.user), site_name: setting('site_name'),
  caps: { llm: up.hasCap('llm'), tts: up.hasCap('tts'), video: up.hasCap('video'), talking: up.hasCap('talking'), image: up.hasCap('image'), music: up.hasCap('music'), lora: up.hasCap('lora') },
  resolutions: resolutions().filter((x) => x.on).map(({ id, mult }) => ({ id, mult })), prices: { video_job: settingNum('credits_per_video_job'), pose_lineart: settingNum('credits_per_pose_lineart'), pose_clay: settingNum('credits_per_pose_clay'), lora_image: settingNum('lora_image_credits'), lora_video: settingNum('lora_video_credits') },
  upload_max_mb: U.limitMB(), max_refs: U.MAX_REFS }));
r.put('/me', requireUser, (req, res) => {
  const { name, lang } = req.body || {};
  if (lang) run('UPDATE users SET lang=? WHERE id=?', String(lang).slice(0, 5), req.user.id);
  if (name) run('UPDATE users SET name=? WHERE id=?', String(name).slice(0, 60), req.user.id);
  res.json({ ok: true });
});
// change own password: needs the current one; signs out every other session
r.post('/me/password', requireUser, (req, res) => {
  const { current, next } = req.body || {};
  const u = get('SELECT * FROM users WHERE id=?', req.user.id);
  // accounts made with Google / Apple / Discord can set a first password without a current one
  if (hasPass(u.pass) && !checkPass(String(current || ''), u.pass)) return res.status(400).json({ error: 'bad_current_password' });
  if (typeof next !== 'string' || next.length < 8 || next.length > 200) return res.status(400).json({ error: 'invalid_input' });
  run('UPDATE users SET pass=? WHERE id=?', hashPass(String(next)), u.id);
  const tk = readToken(req) || '';
  run('DELETE FROM sessions WHERE user_id=? AND token NOT IN (?,?)', u.id, tokHash(tk), tk);
  res.json({ ok: true });
});
r.post('/announcements/:id/read', requireUser, (req, res) => { run('INSERT OR IGNORE INTO ann_reads VALUES(?,?)', Number(req.params.id), req.user.id); res.json({ ok: true }); });

// ---------------- characters ----------------
// ordered reference files of a character (primary first) and its primary still image
const charRefs = (cid) => all('SELECT * FROM ref_images WHERE character_id=? ORDER BY is_primary DESC, id', cid || 0);
const primaryImage = (cid) => charRefs(cid).find((x) => !U.isVideo(x.file)) || null;
function ensurePrimaryImage(cid) {
  const rows = charRefs(cid); const p = rows.find((x) => x.is_primary);
  if (p && !U.isVideo(p.file)) return;
  run('UPDATE ref_images SET is_primary=0 WHERE character_id=?', cid);
  const first = rows.find((x) => !U.isVideo(x.file)); if (first) run('UPDATE ref_images SET is_primary=1 WHERE id=?', first.id);
}
const charOut = (c) => ({ ...c, kb_ids: J(c.kb_ids, []), images: charRefs(c.id).map((x) => ({ ...x, size: U.sizeOf(x.file), kind: U.isVideo(x.file) ? 'video' : 'image' })),
  clips: all('SELECT * FROM clips WHERE character_id=? ORDER BY sort, id', c.id).map((x) => ({ ...x, job: undefined })) });
r.get('/characters', requireUser, (req, res) => res.json(all('SELECT * FROM characters WHERE user_id=? ORDER BY id DESC', req.user.id).map(charOut)));
r.post('/characters', requireUser, (req, res) => {
  const b = req.body || {};
  const x = run('INSERT INTO characters(user_id,name,persona,lang,voice,kb_ids,created_at) VALUES(?,?,?,?,?,?,?)', req.user.id, String(b.name || 'New host').slice(0, 80), String(b.persona || '').slice(0, 20000), String(b.lang || 'zh').slice(0, 5), String(b.voice || '').slice(0, 200),
    JSON.stringify((Array.isArray(b.kb_ids) ? b.kb_ids : []).map(Number).filter((id) => get('SELECT 1 FROM kbs WHERE id=? AND user_id=?', id, req.user.id))), now());
  res.json(charOut(get('SELECT * FROM characters WHERE id=?', Number(x.lastInsertRowid))));
});
r.get('/characters/:id', requireUser, (req, res) => { const c = own('characters', req.params.id, req.user.id); c ? res.json(charOut(c)) : res.status(404).end(); });
r.put('/characters/:id', requireUser, (req, res) => {
  const c = own('characters', req.params.id, req.user.id); if (!c) return res.status(404).end();
  const b = { ...c, ...req.body };
  // only the user's own knowledge bases can be attached (otherwise another user's documents could be read through the AI)
  const mineKb = new Set(all('SELECT id FROM kbs WHERE user_id=?', req.user.id).map((k) => k.id));
  const kbIds = [...new Set((Array.isArray(b.kb_ids) ? b.kb_ids : J(b.kb_ids, [])).map(Number))].filter((id) => mineKb.has(id));
  run('UPDATE characters SET name=?,persona=?,lang=?,voice=?,kb_ids=? WHERE id=?', String(b.name ?? '').slice(0, 80), String(b.persona ?? '').slice(0, 20000), String(b.lang || 'zh').slice(0, 5), b.voice == null ? null : String(b.voice).slice(0, 200), JSON.stringify(kbIds), c.id);
  refreshRoomsFor(c.id);
  res.json(charOut(get('SELECT * FROM characters WHERE id=?', c.id)));
});
r.delete('/characters/:id', requireUser, (req, res) => { const c = own('characters', req.params.id, req.user.id); if (c) { run('DELETE FROM characters WHERE id=?', c.id); run('DELETE FROM ref_images WHERE character_id=?', c.id); run('DELETE FROM clips WHERE character_id=?', c.id); } res.json({ ok: true }); });
// reference images of a digital human: max 9, images / GIFs / videos, whole set under the upload limit.
// The primary (shown on stage, used as first frame) is always a still image or GIF.
const charRefBytes = (req) => all('SELECT file FROM ref_images WHERE character_id=? AND character_id IN (SELECT id FROM characters WHERE user_id=?)', req.params.id, req.user.id).reduce((n, x) => n + U.sizeOf(x.file), 0);
r.post('/characters/:id/images', requireUser, U.guard(upload.array('files', U.MAX_REFS), charRefBytes), (req, res) => {
  const c = own('characters', req.params.id, req.user.id); if (!c) { U.drop(req); return res.status(404).end(); }
  const has = get('SELECT COUNT(*) n FROM ref_images WHERE character_id=?', c.id).n;
  const files = req.files || [];
  if (files.some((f) => !U.REF_EXT.test(f.originalname) || !/^(image|video)\//.test(f.mimetype))) { U.drop(req); return res.status(400).json({ error: 'file_type' }); }
  if (has + files.length > U.MAX_REFS) { U.drop(req); return res.status(400).json({ error: 'refs_limit', max: U.MAX_REFS }); }
  files.forEach((f) => run('INSERT INTO ref_images(character_id,file,view,is_primary) VALUES(?,?,?,0)', c.id, f.filename, req.body.view || ''));
  ensurePrimaryImage(c.id);
  refreshRoomsFor(c.id);
  res.json(charOut(c));
});
r.put('/characters/:id/images/:img', requireUser, (req, res) => {
  const c = own('characters', req.params.id, req.user.id); if (!c) return res.status(404).end();
  if (req.body.primary) {
    const im = get('SELECT file FROM ref_images WHERE id=? AND character_id=?', req.params.img, c.id);
    if (!im || U.isVideo(im.file)) return res.status(400).json({ error: 'primary_image_only' });
    run('UPDATE ref_images SET is_primary=0 WHERE character_id=?', c.id); run('UPDATE ref_images SET is_primary=1 WHERE id=? AND character_id=?', req.params.img, c.id);
  }
  if (req.body.view !== undefined) run('UPDATE ref_images SET view=? WHERE id=? AND character_id=?', req.body.view, req.params.img, c.id);
  refreshRoomsFor(c.id);
  res.json(charOut(c));
});
r.delete('/characters/:id/images/:img', requireUser, (req, res) => { const c = own('characters', req.params.id, req.user.id); if (c) { run('DELETE FROM ref_images WHERE id=? AND character_id=?', req.params.img, c.id); ensurePrimaryImage(c.id); refreshRoomsFor(c.id); } res.json({ ok: true }); });

// action clips: upload, or generate from prompt + reference images via the video upstream
r.post('/characters/:id/clips', requireUser, U.guard(upload.single('file')), (req, res) => {
  const c = own('characters', req.params.id, req.user.id); if (!c || !req.file) return res.status(400).json({ error: 'file_required' });
  run('INSERT INTO clips(character_id,tag,prompt,file,status,weight,name,keywords,original_audio,sort,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', c.id, cleanTag(req.body.tag), req.body.prompt || '', req.file.filename, 'ready', 1,
    String(req.body.name || req.body.tag || '').slice(0, 40), String(req.body.keywords || '').slice(0, 200), req.body.original_audio === '1' ? 1 : 0, nextSort(c.id), now());
  refreshRoomsFor(c.id);
  res.json(charOut(c));
});
r.post('/characters/:id/clips/generate', requireUser, wrap(async (req, res) => {
  const c = own('characters', req.params.id, req.user.id); if (!c) return res.status(404).end();
  if (!up.hasCap('video')) return res.status(400).json({ error: 'no_video_upstream' });
  const base = setting('public_url');
  if (!base) return res.status(400).json({ error: 'public_url_required' });
  const imgs = charRefs(c.id).map((i) => base.replace(/\/$/, '') + '/media/uploads/' + i.file);
  const still = primaryImage(c.id);
  if (!still) return res.status(400).json({ error: 'images_required' });
  const n = Math.min(4, Math.max(1, Number(req.body.versions) || 1));
  const unit = settingNum('credits_per_action_clip');
  if (unit && balance(req.user.id) < unit * n) return res.status(402).json({ error: 'insufficient_credits' });
  const prompt = `${req.body.prompt}. Keep the exact same person, face, hairstyle and outfit as the reference images. Start and end in the same neutral pose as the first reference image. Fixed camera, portrait 9:16.`;
  let made = 0;
  for (let i = 0; i < n; i++) {
    // reserve the clip and pay for it before calling the upstream (status 'submitting' keeps the poller away)
    const cx = run('INSERT INTO clips(character_id,tag,prompt,file,status,job,weight,name,keywords,sort,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', c.id, cleanTag(req.body.tag), req.body.prompt, '', 'submitting', '{}', 1,
      String(req.body.name || req.body.tag || '').slice(0, 40), String(req.body.keywords || '').slice(0, 200), nextSort(c.id), now());
    const cid = Number(cx.lastInsertRowid);
    try { spend(req.user.id, unit, 'action_clip', 'clip:' + cid, 'clip:' + cid); }
    catch (e) { run('DELETE FROM clips WHERE id=?', cid); if (made) break; throw e; }
    try {
      const job = await up.videoSubmit({ prompt, image_url: base.replace(/\/$/, '') + '/media/uploads/' + still.file, image_urls: imgs }, req.user.id);
      run("UPDATE clips SET status='generating', job=? WHERE id=?", JSON.stringify(job), cid); made++;
    } catch (e) {
      run('DELETE FROM clips WHERE id=?', cid);
      if (unit) addCredits(req.user.id, unit, 'refund', 'clip:' + cid, 'refund:clip:' + cid);
      if (!made) throw e;
      break;
    }
  }
  res.json(charOut(c));
}));
r.put('/clips/:id', requireUser, (req, res) => {
  const x = get('SELECT clips.* FROM clips JOIN characters ch ON ch.id=clips.character_id WHERE clips.id=? AND ch.user_id=?', req.params.id, req.user.id); if (!x) return res.status(404).end();
  const b = req.body || {};
  run('UPDATE clips SET tag=?, weight=?, name=?, keywords=?, enabled=?, original_audio=? WHERE id=?', cleanTag(b.tag ?? x.tag), Math.max(1, Number(b.weight ?? x.weight) || 1),
    String(b.name ?? x.name ?? '').slice(0, 40), String(b.keywords ?? x.keywords ?? '').slice(0, 200), (b.enabled ?? x.enabled) ? 1 : 0, (b.original_audio ?? x.original_audio) ? 1 : 0, x.id);
  refreshRoomsFor(x.character_id); res.json({ ok: true });
});
r.delete('/clips/:id', requireUser, (req, res) => {
  const x = get('SELECT clips.* FROM clips JOIN characters ch ON ch.id=clips.character_id WHERE clips.id=? AND ch.user_id=?', req.params.id, req.user.id);
  if (x) { run('DELETE FROM clips WHERE id=?', x.id); refreshRoomsFor(x.character_id); } res.json({ ok: true });
});
r.post('/characters/:id/clips/reorder', requireUser, (req, res) => {
  const c = own('characters', req.params.id, req.user.id); if (!c) return res.status(404).end();
  (Array.isArray(req.body.ids) ? req.body.ids : []).slice(0, 1000).forEach((id, i) => run('UPDATE clips SET sort=? WHERE id=? AND character_id=?', i, id, c.id));
  refreshRoomsFor(c.id); res.json(charOut(c));
});
const nextSort = (cid) => (get('SELECT COALESCE(MAX(sort),0)+1 n FROM clips WHERE character_id=?', cid) || {}).n || 0;
const cleanTag = (t) => String(t || 'idle').toLowerCase().trim().replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 30) || 'idle';

// poll generating clips every 15 s; give up (and refund) after an hour
const late = (x) => now() - (x.created_at || 0) > 60 * 60000;
const failClip = (id) => { if (run("UPDATE clips SET status='failed' WHERE id=? AND status IN ('submitting','generating')", id).changes) refundPaid('clip:' + id); };
JB.poll('clips', async () => {
  retryRefunds('clips', 'clip:');
  for (const c of all("SELECT id FROM clips WHERE status='submitting' AND created_at<?", now() - 10 * 60000)) failClip(c.id); // the server stopped while submitting
  await JB.each(all("SELECT * FROM clips WHERE status='generating'"), async (c) => {
    try {
      let s = { status: 'generating' };
      try { s = await up.videoPoll(J(c.job, {})); } catch { /* retry next round */ }
      if (s.status === 'ready' && s.url) {
        let name;
        try { name = await JB.saveResult(s.url, '.mp4'); } catch (e) { if (late(c)) failClip(c.id); return; } // try the download again next round
        if (!run("UPDATE clips SET status='ready', file=? WHERE id=? AND status='generating'", name, c.id).changes) return fs.rmSync(path.join(UP, name), { force: true }); // deleted meanwhile
        refreshRoomsFor(c.character_id);
      } else if (s.status === 'failed' || late(c)) failClip(c.id); // gives the credits back
    } catch (e) { console.error('[clip]', c.id, e.message); /* try again next round */ }
  });
});

function refreshRoomsFor(characterId) {
  for (const x of all('SELECT id FROM rooms WHERE character_id=?', characterId)) { const room = getRoom(x.id); if (room) room.reload(); }
}

// ---------------- music library (shared by the account's rooms) ----------------
const refreshRoomsOfUser = (uid) => { for (const x of all('SELECT id FROM rooms WHERE user_id=?', uid)) { const room = getRoom(x.id); if (room) room.reload(); } };
r.get('/songs', requireUser, (req, res) => res.json(all('SELECT * FROM songs WHERE user_id=? ORDER BY id DESC', req.user.id)));
r.post('/songs', requireUser, U.guard(upload.single('file')), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'file_required' });
  run('INSERT INTO songs(user_id,name,file,duration,lyrics,keywords,created_at) VALUES(?,?,?,?,?,?,?)', req.user.id, String(req.body.name || req.file.originalname.replace(/\.\w+$/, '')).slice(0, 80),
    req.file.filename, Number(req.body.duration) || 0, String(req.body.lyrics || '').slice(0, 5000), String(req.body.keywords || '').slice(0, 200), now());
  refreshRoomsOfUser(req.user.id); res.json({ ok: true });
});
r.put('/songs/:id', requireUser, (req, res) => {
  const x = own('songs', req.params.id, req.user.id); if (!x) return res.status(404).end();
  const b = { ...x, ...req.body };
  run('UPDATE songs SET name=?, lyrics=?, keywords=?, enabled=? WHERE id=?', String(b.name).slice(0, 80), String(b.lyrics || '').slice(0, 5000), String(b.keywords || '').slice(0, 200), b.enabled ? 1 : 0, x.id);
  refreshRoomsOfUser(req.user.id); res.json({ ok: true });
});
r.delete('/songs/:id', requireUser, (req, res) => { run('DELETE FROM songs WHERE id=? AND user_id=?', req.params.id, req.user.id); refreshRoomsOfUser(req.user.id); res.json({ ok: true }); });
r.post('/rooms/:id/music', requireUser, (req, res) => {
  const x = own('rooms', req.params.id, req.user.id); const song = own('songs', req.body.song_id, req.user.id);
  if (!x || !song) return res.status(404).end();
  getRoom(x.id).playSong(song, null); res.json({ ok: true });
});

// ---------------- AI studio: video generation & talking-head (口播) jobs ----------------
const pub = () => String(setting('public_url') || '').replace(/\/$/, '');
const jobOut = (j) => ({ ...j, status: j.status === 'done' && !j.result_file ? 'expired' : j.status, params: J(j.params, {}), upstream: undefined }); // expired: file released by the storage retention policy
r.get('/jobs', requireUser, (req, res) => res.json(all('SELECT * FROM jobs WHERE user_id=? ORDER BY id DESC LIMIT 100', req.user.id).map(jobOut)));
r.delete('/jobs/:id', requireUser, (req, res) => {
  const j = get('SELECT result_file FROM jobs WHERE id=? AND user_id=?', req.params.id, req.user.id);
  run('DELETE FROM jobs WHERE id=? AND user_id=?', req.params.id, req.user.id);
  if (j?.result_file) { const ST = require('./storage'); ST.trash(j.result_file, 'job'); ST.soon(); } // kept if it was saved as a clip
  res.json({ ok: true });
});
async function startJob(userId, kind, title, params, vars, cost) {
  if (cost && balance(userId) < cost) { const e = new Error('insufficient_credits'); e.code = 402; throw e; }
  const x = run('INSERT INTO jobs(user_id,kind,title,params,status,cost,created_at) VALUES(?,?,?,?,?,?,?)', userId, kind, title.slice(0, 120), JSON.stringify(params), 'queued', cost, now());
  const id = Number(x.lastInsertRowid);
  // pay first (atomic), then call the upstream; a failed submit is refunded
  try { spend(userId, cost, kind === 'talking' ? 'talking_video' : 'video_job', 'job:' + id, 'job:' + id); }
  catch (e) { run('DELETE FROM jobs WHERE id=?', id); throw e; }
  try {
    const up_ = await up.templateSubmit(kind === 'talking' ? 'talking' : 'video', vars, userId);
    run("UPDATE jobs SET status='running', upstream=? WHERE id=?", JSON.stringify(up_), id);
  } catch (e) {
    run("UPDATE jobs SET status='failed', error=?, finished_at=? WHERE id=?", String(e.message).slice(0, 300), now(), id);
    if (cost) addCredits(userId, cost, 'refund', 'job:' + id, 'refund:job:' + id);
  }
  return id;
}
// ---------------- pose references: 人偶线稿 (mannequin sketch) & 立体白模 (clay render) ----------------
// A photo is redrawn by the image-generation upstream as a featureless figure that keeps only pose, proportions and camera angle.
const POSE_KINDS = ['lineart', 'clay'];
const POSE_PROMPTS = {
  lineart: 'Redraw this image as an artist\'s figure-drawing mannequin reference: clean black ink line art on a pure white background. '
    + 'Keep EXACTLY the same pose, body proportions, camera angle, perspective and framing as the input, and the same number of people. '
    + 'Replace every person with a featureless jointed art mannequin: blank egg-shaped head with cross-shaped construction guide lines, '
    + 'ball joints at the shoulders, elbows, wrists, hips, knees and ankles, and light construction contour lines across the torso and limbs, like a drawing-class pose template. '
    + 'No face, no hair, no clothing, no background, no shading, no colour, no text. Smooth mannequin body.',
  clay: 'Turn this image into a featureless 3D mannequin clay render, black and white: smooth matte white/light-grey untextured figures under soft studio light on a dark grey gradient background, with gentle shadows that show volume. '
    + 'Keep EXACTLY the same pose, body proportions, camera angle, perspective and framing as the input, and the same number of people. '
    + 'Bald smooth heads with only soft facial forms, no hair, no clothing texture, no colour, no text. Smooth mannequin body.',
};
const poseOut = (x) => {
  const jobs = J(x.jobs, {});
  return { id: x.id, name: x.name, status: x.status, created_at: x.created_at, source_url: '/media/uploads/' + x.source,
    lineart_url: x.lineart ? '/media/uploads/' + x.lineart : '', clay_url: x.clay ? '/media/uploads/' + x.clay : '',
    kinds: Object.fromEntries(Object.entries(jobs).map(([k, v]) => [k, { status: v.status, cost: v.cost }])) };
};
r.get('/poses', requireUser, (req, res) => res.json(all('SELECT * FROM poses WHERE user_id=? ORDER BY id DESC', req.user.id).map(poseOut)));
async function saveImage(result) {
  const name = crypto.randomBytes(10).toString('hex') + '.png';
  const buf = result.b64 ? Buffer.from(String(result.b64).replace(/^data:[^,]+,/, ''), 'base64') : null;
  if (!buf) return JB.saveResult(result.url, '.png');
  if (buf.length < 100) throw new Error('empty image');
  fs.writeFileSync(path.join(UP, name), buf);
  return name;
}
function settlePose(id) { // overall status once every requested output has finished
  const x = get('SELECT * FROM poses WHERE id=?', id); const jobs = Object.values(J(x.jobs, {}));
  if (jobs.some((j) => j.status === 'running')) return;
  run('UPDATE poses SET status=? WHERE id=?', jobs.every((j) => j.status === 'done') ? 'done' : jobs.some((j) => j.status === 'done') ? 'partial' : 'failed', id);
}
async function finishKind(pose, kind, result) {
  const jobs = J(get('SELECT jobs FROM poses WHERE id=?', pose.id).jobs, {});
  try {
    if (result.status !== 'ready') throw new Error(result.error || 'failed');
    const file = await saveImage(result);
    run(`UPDATE poses SET ${kind}=? WHERE id=?`, file, pose.id); jobs[kind] = { ...jobs[kind], status: 'done' };
  } catch (e) {
    jobs[kind] = { ...jobs[kind], status: 'failed', error: String(e.message).slice(0, 200) };
    if (jobs[kind].cost) addCredits(pose.user_id, jobs[kind].cost, 'refund', `pose:${pose.id}:${kind}`, `refund:pose:${pose.id}:${kind}`);
  }
  run('UPDATE poses SET jobs=? WHERE id=?', JSON.stringify(jobs), pose.id); settlePose(pose.id);
}
r.post('/poses', requireUser, U.guard(upload.single('source')), wrap(async (req, res) => {
  const f = req.file;
  if (!f || !/^image\//.test(f.mimetype)) { f && fs.rmSync(f.path, { force: true }); return res.status(400).json({ error: 'invalid' }); }
  const kinds = String(req.body.kinds || '').split(',').filter((k) => POSE_KINDS.includes(k));
  if (!kinds.length) { fs.rmSync(f.path, { force: true }); return res.status(400).json({ error: 'invalid' }); }
  if (!up.hasCap('image')) { fs.rmSync(f.path, { force: true }); return res.status(400).json({ error: 'no_image_upstream' }); }
  const price = (k) => settingNum('credits_per_pose_' + k);
  const total = kinds.reduce((n, k) => n + price(k), 0);
  if (total && balance(req.user.id) < total) { fs.rmSync(f.path, { force: true }); return res.status(402).json({ error: 'insufficient_credits' }); }
  const jobs = Object.fromEntries(kinds.map((k) => [k, { status: 'running', cost: price(k) }]));
  const x = run("INSERT INTO poses(user_id,name,source,skeleton,mask,status,jobs,created_at) VALUES(?,?,?,'','','running',?,?)", req.user.id, String(req.body.name || f.originalname.replace(/\.[^.]+$/, '')).slice(0, 60), f.filename, JSON.stringify(jobs), now());
  const pose = get('SELECT * FROM poses WHERE id=?', Number(x.lastInsertRowid));
  // the upstream gets a public URL when one is configured, otherwise the image inline as a data URL
  const dataUrl = 'data:' + f.mimetype + ';base64,' + fs.readFileSync(f.path).toString('base64');
  const imageUrl = pub() ? pub() + '/media/uploads/' + f.filename : dataUrl;
  for (const k of kinds) {
    try { spend(req.user.id, jobs[k].cost, 'pose', `pose:${pose.id}:${k}`, `pose:${pose.id}:${k}`); }
    catch (e) { const j = J(get('SELECT jobs FROM poses WHERE id=?', pose.id).jobs, {}); j[k] = { ...j[k], status: 'failed', error: 'insufficient_credits', cost: 0 }; run('UPDATE poses SET jobs=? WHERE id=?', JSON.stringify(j), pose.id); continue; }
    try {
      const r0 = await up.imageSubmit({ prompt: POSE_PROMPTS[k], image_url: imageUrl, image_data_url: dataUrl, size: '2048x2048' }, req.user.id);
      if (r0.status === 'ready') await finishKind(pose, k, r0);
      else { const j = J(get('SELECT jobs FROM poses WHERE id=?', pose.id).jobs, {}); j[k] = { ...j[k], upstream_id: r0.upstream_id, task_id: r0.task_id }; run('UPDATE poses SET jobs=? WHERE id=?', JSON.stringify(j), pose.id); }
    } catch (e) { await finishKind(pose, k, { status: 'failed', error: e.message }); }
  }
  res.json(poseOut(get('SELECT * FROM poses WHERE id=?', pose.id)));
}));
r.put('/poses/:id', requireUser, (req, res) => { run('UPDATE poses SET name=? WHERE id=? AND user_id=?', String(req.body.name || '').slice(0, 60), req.params.id, req.user.id); res.json({ ok: true }); });
r.delete('/poses/:id', requireUser, (req, res) => {
  const x = own('poses', req.params.id, req.user.id);
  if (x && x.status !== 'running') { run('DELETE FROM poses WHERE id=?', x.id); [x.source, x.lineart, x.clay].filter(Boolean).forEach((fn) => fs.rmSync(path.join(UP, fn), { force: true })); }
  res.json({ ok: true });
});
// poll asynchronous image tasks; give up (and refund) after 15 minutes
JB.poll('poses', () => JB.each(all("SELECT * FROM poses WHERE status='running'"), async (pose) => {
    for (const [k, j] of Object.entries(J(pose.jobs, {}))) {
      if (j.status !== 'running') continue;
      if (!j.task_id) { if (now() - pose.created_at > 5 * 60000) await finishKind(pose, k, { status: 'failed', error: 'interrupted' }); continue; }
      try {
        const st = await up.imagePoll(j);
        if (st.status === 'ready' || st.status === 'failed') await finishKind(pose, k, st);
        else if (now() - pose.created_at > 15 * 60000) await finishKind(pose, k, { status: 'failed', error: 'timeout' });
      } catch { /* retry next round */ }
    }
}));
// pick the image of a saved pose for video generation
const poseFile = (pose, kind) => (pose ? (kind === 'clay' ? pose.clay || pose.lineart : pose.lineart || pose.clay) : '');
const jobUpload = U.guard(upload.fields([{ name: 'first_frame', maxCount: 1 }, { name: 'last_frame', maxCount: 1 }, { name: 'refs', maxCount: U.MAX_REFS }, { name: 'audio', maxCount: 1 }]));
r.post('/jobs/video', requireUser, jobUpload, wrap(async (req, res) => {
  if (!up.hasCap('video')) return res.status(400).json({ error: 'no_video_upstream' });
  if (!pub()) return res.status(400).json({ error: 'public_url_required' });
  const b = req.body, f = req.files || {};
  const all_ = U.filesOf(req);
  if (all_.some((x) => !SAFE_EXT.test(x.originalname)) || [...(f.first_frame || []), ...(f.last_frame || [])].some((x) => !/^image\//.test(x.mimetype)) || (f.refs || []).some((x) => !U.REF_EXT.test(x.originalname))) { U.drop(req); return res.status(400).json({ error: 'file_type' }); }
  if ((f.refs || []).some((x) => U.isVideo(x.originalname)) && !up.supportsVideoRefs('video')) { U.drop(req); return res.status(400).json({ error: 'video_ref_unsupported' }); }
  const url = (file) => pub() + '/media/uploads/' + file.filename;
  let first = f.first_frame?.[0] ? url(f.first_frame[0]) : '', last = f.last_frame?.[0] ? url(f.last_frame[0]) : '';
  let refs = (f.refs || []).map(url);
  if (b.character_id) { // "为数字人制作动作": use the character's primary image as first AND last frame, others as references
    const ch = own('characters', b.character_id, req.user.id);
    const imgs = ch ? charRefs(ch.id).map((i) => pub() + '/media/uploads/' + i.file) : [];
    const still = ch && primaryImage(ch.id);
    if (still) { first ||= pub() + '/media/uploads/' + still.file; last ||= first; refs = refs.length ? refs : imgs; }
  }
  const dur = Math.min(15, Math.max(1, Math.round((Number(b.duration) || 5) * 2) / 2));
  const resv = pickResolution(b.resolution);
  const pose = b.pose_id ? own('poses', b.pose_id, req.user.id) : null;
  const poseUrl = poseFile(pose, b.pose_kind) ? pub() + '/media/uploads/' + poseFile(pose, b.pose_kind) : '';
  const params = { mode: b.mode, prompt: b.prompt, aspect_ratio: b.aspect_ratio || '9:16', duration: dur, resolution: resv.id, seed: Number(b.seed) || 42, character_id: b.character_id || null, pose_id: pose ? pose.id : null };
  const id = await startJob(req.user.id, 'video', b.prompt || 'video', params,
    { prompt: (b.prompt || '') + (poseUrl ? ' Match the body pose shown in the pose reference image (a mannequin figure); keep the real characters\' appearance.' : ''), image_url: first, last_frame_url: last, image_urls: refs, pose_url: poseUrl, aspect_ratio: params.aspect_ratio, duration: dur, resolution: params.resolution, seed: params.seed }, Math.ceil(settingNum('credits_per_video_job') * resv.mult / 100));
  res.json(jobOut(get('SELECT * FROM jobs WHERE id=?', id)));
}));
r.post('/jobs/talking', requireUser, jobUpload, wrap(async (req, res) => {
  if (!up.hasCap('talking')) return res.status(400).json({ error: 'no_talking_upstream' });
  if (!pub()) return res.status(400).json({ error: 'public_url_required' });
  const a = req.files?.audio?.[0]; if (!a) return res.status(400).json({ error: 'file_required' });
  const ch = own('characters', req.body.character_id, req.user.id); if (!ch) return res.status(400).json({ error: 'character_required' });
  const img = primaryImage(ch.id); if (!img) return res.status(400).json({ error: 'images_required' });
  // billed by the real length of the file; what the browser reports only counts when the server cannot read it
  const seconds = await JB.mediaSeconds(a.path) || Number(req.body.duration) || 60;
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  const id = await startJob(req.user.id, 'talking', a.originalname, { character_id: ch.id, audio: a.filename, minutes },
    { audio_url: pub() + '/media/uploads/' + a.filename, image_url: pub() + '/media/uploads/' + img.file, duration: Number(req.body.duration) || 0 }, minutes * settingNum('credits_per_talking_minute'));
  res.json(jobOut(get('SELECT * FROM jobs WHERE id=?', id)));
}));
r.post('/jobs/:id/save-clip', requireUser, (req, res) => {
  const j = own('jobs', req.params.id, req.user.id); const ch = own('characters', req.body.character_id, req.user.id);
  if (!j || !ch || j.status !== 'done' || !j.result_file) return res.status(400).json({ error: 'invalid' });
  run('INSERT INTO clips(character_id,tag,prompt,file,status,weight,name,keywords,sort,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', ch.id, cleanTag(req.body.tag || 'action'), J(j.params, {}).prompt || '', j.result_file, 'ready', 1,
    String(req.body.name || req.body.tag || '').slice(0, 40), String(req.body.keywords || ''), nextSort(ch.id), now());
  refreshRoomsFor(ch.id); res.json({ ok: true });
});
// Prompt optimisation ("官方提示词优化"): rewrite a rough idea into a precise video prompt
r.post('/prompt/optimize', requireUser, wrap(async (req, res) => {
  const p = String(req.body.prompt || '').slice(0, 1000);
  if (!p) return res.status(400).json({ error: 'invalid' });
  const sys = 'Rewrite the user idea into ONE precise prompt for an image-to-video model. Keep the same person, face, hairstyle and outfit. Describe: subject action step by step, facial expression, camera (fixed, eye level), lighting, and that the clip starts and ends in the same neutral pose. Portrait 9:16. Avoid copyrighted characters, real celebrities, and sexual or violent content. Reply with the prompt only, in English.';
  if (!up.hasCap('llm')) return res.json({ prompt: `${p}. Same person, same face, hairstyle and outfit as the reference. Fixed camera at eye level, soft natural light. Starts and ends in the same neutral pose. Portrait 9:16, smooth natural motion.` });
  const out = (await up.llmText([{ role: 'system', content: sys }, { role: 'user', content: p }], { userId: req.user.id, max_tokens: 300 })) || '';
  res.json({ prompt: out.replace(/\[[a-z_]+\]\s*/gi, '').replace(/\s*\n\s*/g, ' ').trim() || p });
}));
r.get('/culture-presets', requireUser, (req, res) => res.json(culture.list()));

// poll running jobs every 15 s
function failJob(id, error) { // refunds whatever was charged for the job, once
  if (run("UPDATE jobs SET status='failed', error=?, finished_at=? WHERE id=? AND status IN ('queued','running')", String(error || 'timeout').slice(0, 300), now(), id).changes) refundPaid('job:' + id);
}
JB.poll('jobs', async () => {
  retryRefunds('jobs', 'job:');
  for (const j of all("SELECT id FROM jobs WHERE status='queued' AND created_at<?", now() - 10 * 60000)) failJob(j.id, 'interrupted'); // submit never finished (e.g. restart)
  await JB.each(all("SELECT * FROM jobs WHERE status='running' AND kind NOT LIKE 'lora_%'"), async (j) => { // LoRA jobs: server/lora.js
    let s = { status: 'generating' };
    try { s = await up.videoPoll(J(j.upstream, {})); } catch { /* network error: retry next round, but the timeout below still applies */ }
    try {
      if (s.status === 'ready' && s.url) {
        let name;
        try { name = await JB.saveResult(s.url, '.mp4'); } catch (e) { if (late(j)) failJob(j.id, e.message); return; } // try the download again next round
        if (!run("UPDATE jobs SET status='done', result_file=?, finished_at=? WHERE id=? AND status='running'", name, now(), j.id).changes) fs.rmSync(path.join(UP, name), { force: true });
      } else if (s.status === 'failed' || late(j)) failJob(j.id, s.error);
    } catch (e) { console.error('[job]', j.id, e.message); /* retry next round */ }
  });
});

// ---------------- knowledge bases ----------------
async function pdfText(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, isEvalSupported: false }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const c = await (await doc.getPage(i)).getTextContent();
    pages.push(c.items.map((x) => x.str + (x.hasEOL ? '\n' : '')).join(''));
  }
  return pages.join('\n\n');
}
// Block fetching internal addresses (SSRF protection) for "import from URL"
// SSRF guard for "import a web page": every address the name resolves to must be public, checked again on each redirect
const PRIVATE = /^(0\.|10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|198\.1[89]\.|22[4-9]\.|2[3-5]\d\.|::$|::1$|::ffff:|64:ff9b:|fc|fd|fe[89ab])/i;
async function isPublicUrl(u) {
  try {
    const url = new URL(u);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return false;
    if (url.port && !['80', '443', '8080', '8443'].includes(url.port)) return false;
    const list = await require('dns').promises.lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true });
    return list.length > 0 && list.every((x) => !PRIVATE.test(x.address));
  } catch { return false; }
}
async function fetchPublic(u, maxBytes = 5 * 1024 * 1024) {
  let url = u;
  for (let i = 0; i < 4; i++) {
    if (!(await isPublicUrl(url))) throw Object.assign(new Error('invalid'), { code: 400 });
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'AttuneBot/1.0' } });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { url = new URL(res.headers.get('location'), url).href; continue; }
    if (!res.ok) throw Object.assign(new Error('fetch_failed'), { code: 400 });
    const parts = []; let size = 0; // stop reading at the limit instead of loading everything first
    for await (const c of res.body || []) { size += c.length; if (size > maxBytes) throw Object.assign(new Error('too_large'), { code: 400 }); parts.push(c); }
    return Buffer.concat(parts).toString('utf8');
  }
  throw Object.assign(new Error('invalid'), { code: 400 });
}
r.get('/kbs', requireUser, (req, res) => res.json(all('SELECT k.*, (SELECT COUNT(*) FROM kb_docs d WHERE d.kb_id=k.id) docs, (SELECT COUNT(*) FROM kb_gaps g WHERE g.kb_id=k.id) gaps FROM kbs k WHERE user_id=? ORDER BY id DESC', req.user.id)));
r.post('/kbs', requireUser, (req, res) => { const x = run('INSERT INTO kbs(user_id,name,policy,created_at) VALUES(?,?,?,?)', req.user.id, String(req.body.name || 'Knowledge base').slice(0, 80), String(req.body.policy || 'kb_first').slice(0, 20), now()); res.json(get('SELECT * FROM kbs WHERE id=?', Number(x.lastInsertRowid))); });
r.get('/kbs/:id', requireUser, (req, res) => {
  const k = own('kbs', req.params.id, req.user.id); if (!k) return res.status(404).end();
  res.json({ ...k, docs: all('SELECT * FROM kb_docs WHERE kb_id=? ORDER BY id DESC', k.id), gaps: all('SELECT * FROM kb_gaps WHERE kb_id=? ORDER BY count DESC, id DESC LIMIT 50', k.id) });
});
r.put('/kbs/:id', requireUser, (req, res) => { const k = own('kbs', req.params.id, req.user.id); if (!k) return res.status(404).end(); run('UPDATE kbs SET name=?, policy=? WHERE id=?', req.body.name ?? k.name, req.body.policy ?? k.policy, k.id); res.json({ ok: true }); });
r.delete('/kbs/:id', requireUser, (req, res) => { const k = own('kbs', req.params.id, req.user.id); if (k) { for (const d of all('SELECT id FROM kb_docs WHERE kb_id=?', k.id)) kb.removeDocument(d.id); run('DELETE FROM kbs WHERE id=?', k.id); } res.json({ ok: true }); });
r.post('/kbs/:id/docs', requireUser, U.guard(upload.single('file')), wrap(async (req, res) => {
  // whatever happens below (not your KB, bad file, parse error), the uploaded original is removed when the request ends
  if (req.file) res.on('close', () => fs.rmSync(req.file.path, { force: true }));
  const k = own('kbs', req.params.id, req.user.id); if (!k) return res.status(404).end();
  let title = req.body.title || '', text = req.body.text || '', source = 'text';
  if (req.file) {
    const p = req.file.path, name = req.file.originalname; title ||= name; source = 'file';
    // the original is only needed long enough to pull the text out; it must never stay in the public uploads folder
    try {
      if (/\.pdf$/i.test(name)) text = await pdfText(fs.readFileSync(p));
      else if (/\.docx$/i.test(name)) text = (await require('mammoth').extractRawText({ path: p })).value;
      else if (/\.(txt|md|csv)$/i.test(name)) text = fs.readFileSync(p, 'utf8');
      else return res.status(400).json({ error: 'file_type' });
    } catch { return res.status(400).json({ error: 'unreadable_document' }); } // damaged / encrypted file: the user's problem, not a server error
    finally { fs.rmSync(p, { force: true }); }
  } else if (req.body.url) {
    source = req.body.url;
    const html = await fetchPublic(String(req.body.url));
    title ||= (html.match(/<title[^>]*>([^<]*)/i) || [])[1] || req.body.url;
    text = html.replace(/<(script|style|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ').replace(/<\/(p|div|h\d|li|br)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n');
  }
  if (!text.trim()) return res.status(400).json({ error: 'empty_document' });
  const out = kb.addDocument(k.id, title.slice(0, 200) || 'Untitled', source, text);
  for (const ch of all('SELECT id, kb_ids FROM characters WHERE user_id=?', req.user.id)) if (J(ch.kb_ids, []).includes(k.id)) refreshRoomsFor(ch.id);
  res.json(out);
}));
r.delete('/kb-docs/:id', requireUser, (req, res) => { const d = get('SELECT d.id FROM kb_docs d JOIN kbs k ON k.id=d.kb_id WHERE d.id=? AND k.user_id=?', req.params.id, req.user.id); if (d) kb.removeDocument(d.id); res.json({ ok: true }); });
r.delete('/kb-gaps/:id', requireUser, (req, res) => { run('DELETE FROM kb_gaps WHERE id=? AND kb_id IN (SELECT id FROM kbs WHERE user_id=?)', req.params.id, req.user.id); res.json({ ok: true }); });
r.post('/kbs/:id/query', requireUser, (req, res) => { const k = own('kbs', req.params.id, req.user.id); if (!k) return res.status(404).end(); res.json(kb.search([k.id], String(req.body.q || ''), 5)); });

// ---------------- rooms ----------------
const roomOut = (x) => ({ ...x, config: merge(DEFAULT_CONFIG, J(x.config, {})), character: get('SELECT id,name FROM characters WHERE id=?', x.character_id) });
r.get('/rooms', requireUser, (req, res) => res.json(all('SELECT * FROM rooms WHERE user_id=? ORDER BY created_at DESC', req.user.id).map(roomOut)));
r.post('/rooms', requireUser, (req, res) => {
  const c = own('characters', req.body.character_id, req.user.id); if (!c) return res.status(400).json({ error: 'character_required' });
  const id = rid();
  run('INSERT INTO rooms(id,user_id,character_id,name,config,created_at) VALUES(?,?,?,?,?,?)', id, req.user.id, c.id, String(req.body.name || c.name).slice(0, 80), JSON.stringify({ lang: c.lang }), now());
  res.json(roomOut(get('SELECT * FROM rooms WHERE id=?', id)));
});
r.get('/rooms/:id', requireUser, (req, res) => { const x = own('rooms', req.params.id, req.user.id); x ? res.json(roomOut(x)) : res.status(404).end(); });
r.put('/rooms/:id', requireUser, (req, res) => {
  const x = own('rooms', req.params.id, req.user.id); if (!x) return res.status(404).end();
  const prev = merge(DEFAULT_CONFIG, J(x.config, {}));
  const cfg = merge(prev, req.body.config || {});
  cfg.ingest = prev.ingest; // the bridge key can only be set through /rooms/:id/ingest (risk acknowledgement)
  // a room can only use one of the user's own digital humans
  if (req.body.character_id != null && !own('characters', req.body.character_id, req.user.id)) return res.status(400).json({ error: 'character_required' });
  run('UPDATE rooms SET name=?, character_id=?, config=? WHERE id=?', String(req.body.name ?? x.name).slice(0, 80), req.body.character_id ?? x.character_id, JSON.stringify(cfg), x.id);
  getRoom(x.id).reload();
  res.json(roomOut(get('SELECT * FROM rooms WHERE id=?', x.id)));
});
r.delete('/rooms/:id', requireUser, (req, res) => { const x = own('rooms', req.params.id, req.user.id); if (x) { dropRoom(x.id); run('DELETE FROM rooms WHERE id=?', x.id); } res.json({ ok: true }); });
r.post('/rooms/:id/start', requireUser, (req, res) => {
  const x = own('rooms', req.params.id, req.user.id); if (!x) return res.status(404).end();
  if (balance(req.user.id) < settingNum('credits_per_live_minute')) return res.status(402).json({ error: 'insufficient_credits' });
  getRoom(x.id).start(); res.json({ ok: true });
});
r.post('/rooms/:id/stop', requireUser, (req, res) => { const x = own('rooms', req.params.id, req.user.id); if (x) getRoom(x.id).stop(); res.json({ ok: true }); });
r.post('/rooms/:id/events', requireUser, (req, res) => {
  const x = own('rooms', req.params.id, req.user.id); if (!x) return res.status(404).end();
  const b = req.body || {};
  res.json(getRoom(x.id).push({ type: b.type || 'comment', name: b.name, text: b.text, gift: b.gift, value: Number(b.value) || 0, action: b.action, platform: b.platform || 'console' }));
});
// ---- comment bridge (third-party danmaku tools). The user must acknowledge that the platform gives no guarantee
// about risk control, throttling or bans; the acknowledgement is kept in the audit log. ----
const setIngest = (x, ingest) => { const c = merge(DEFAULT_CONFIG, J(x.config, {})); c.ingest = ingest; run('UPDATE rooms SET config=? WHERE id=?', JSON.stringify(c), x.id); getRoom(x.id).reload(); };
r.post('/rooms/:id/ingest', requireUser, (req, res) => {
  const x = own('rooms', req.params.id, req.user.id); if (!x) return res.status(404).end();
  const cur = merge(DEFAULT_CONFIG, J(x.config, {})).ingest;
  if (req.body?.ack !== true && !cur.ack_at) return res.status(400).json({ error: 'ack_required' });
  const ingest = { key: crypto.randomBytes(16).toString('hex'), ack_at: cur.ack_at || now() };
  setIngest(x, ingest);
  audit(req, cur.key ? 'ingest.rotate' : 'ingest.enable', x.id, { ack_at: ingest.ack_at, disclaimer: 'third_party_no_guarantee' });
  res.json(ingest);
});
r.delete('/rooms/:id/ingest', requireUser, (req, res) => {
  const x = own('rooms', req.params.id, req.user.id); if (!x) return res.status(404).end();
  const cur = merge(DEFAULT_CONFIG, J(x.config, {})).ingest;
  setIngest(x, { key: '', ack_at: cur.ack_at }); audit(req, 'ingest.disable', x.id); res.json({ ok: true });
});
const ingestCors = (req, res, next) => { res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' }); req.method === 'OPTIONS' ? res.status(204).end() : next(); };
const ingestHandler = (req, res) => {
  const x = get('SELECT id, config FROM rooms WHERE id=?', req.params.id);
  const key = x && merge(DEFAULT_CONFIG, J(x.config, {})).ingest.key;
  const given = Buffer.from(String(req.params.key || '')), want = Buffer.from(String(key || ''));
  if (!key || given.length !== want.length || !crypto.timingSafeEqual(given, want)) return res.status(404).json({ error: 'not_found' });
  const room = getRoom(x.id);
  if (!room.live) return res.status(409).json({ error: 'not_live' });
  const body = typeof req.body === 'string' ? ingest.parseText(req.body) : req.body;
  const evs = ingest.normalize(req.method === 'GET' ? null : body, req.query, room.config.platform && room.config.platform !== 'site' ? room.config.platform : 'other');
  if (!evs.length) return res.status(400).json({ error: 'no_events' });
  const n = ingest.allow(x.id, evs.length);
  let accepted = 0;
  for (const e of evs.slice(0, n)) {
    if (e.type === 'like') { room.feed({ type: 'event', event: { type: 'like', name: e.name, platform: e.platform } }); accepted++; continue; }
    if (room.push(e).ok) accepted++;
  }
  res.json({ ok: true, accepted, dropped: evs.length - accepted });
};
r.options('/ingest/:id/:key', ingestCors);
r.get('/ingest/:id/:key', ingestCors, ingestHandler);
r.post('/ingest/:id/:key', ingestCors, express.text({ type: ['text/*'], limit: '256kb' }), express.urlencoded({ extended: false, limit: '256kb' }), ingestHandler);
r.post('/rooms/:id/interrupt', requireUser, (req, res) => { const x = own('rooms', req.params.id, req.user.id); if (x) getRoom(x.id).interrupt(); res.json({ ok: true }); });
r.post('/rooms/:id/test-understand', requireUser, (req, res) => {
  const x = own('rooms', req.params.id, req.user.id); if (!x) return res.status(404).end();
  const room = getRoom(x.id);
  res.json(nlu.understand(String(req.body.text || ''), { terms: room.terms, commands: room.config.commands }));
});
r.get('/rooms/:id/stats', requireUser, (req, res) => {
  const x = own('rooms', req.params.id, req.user.id); if (!x) return res.status(404).end();
  const since = now() - 24 * 3600e3;
  res.json({
    events: all('SELECT type, COUNT(*) n FROM events WHERE room_id=? AND created_at>? GROUP BY type', x.id, since),
    decisions: all('SELECT decision, COUNT(*) n FROM events WHERE room_id=? AND created_at>? GROUP BY decision', x.id, since),
    latency: get('SELECT AVG(latency_ms) avg, COUNT(*) n FROM utterances WHERE room_id=? AND created_at>? AND latency_ms IS NOT NULL', x.id, since),
    viewers: get('SELECT COUNT(*) n FROM viewers WHERE room_id=?', x.id).n,
    recent: all('SELECT kind,text,cite,latency_ms,created_at FROM utterances WHERE room_id=? ORDER BY id DESC LIMIT 20', x.id),
  });
});

// ---------------- customer-service widgets ----------------
r.get('/widgets', requireUser, (req, res) => res.json(all('SELECT w.*, c.name character_name FROM widgets w LEFT JOIN characters c ON c.id=w.character_id WHERE w.user_id=? ORDER BY w.created_at DESC', req.user.id)));
r.post('/widgets', requireUser, (req, res) => {
  const c = own('characters', req.body.character_id, req.user.id); if (!c) return res.status(400).json({ error: 'character_required' });
  const id = rid();
  run('INSERT INTO widgets(id,user_id,character_id,name,domains,created_at) VALUES(?,?,?,?,?,?)', id, req.user.id, c.id, String(req.body.name || c.name).slice(0, 80), String(req.body.domains || '').slice(0, 1000), now());
  res.json(get('SELECT * FROM widgets WHERE id=?', id));
});
r.delete('/widgets/:id', requireUser, (req, res) => { run('DELETE FROM widgets WHERE id=? AND user_id=?', req.params.id, req.user.id); res.json({ ok: true }); });
r.get('/widgets/:id/messages', requireUser, (req, res) => { const w = own('widgets', req.params.id, req.user.id); if (!w) return res.status(404).end(); res.json(all('SELECT * FROM cs_messages WHERE widget_id=? ORDER BY id DESC LIMIT 200', w.id)); });

// ---------------- billing ----------------
r.get('/billing', requireUser, (req, res) => res.json({
  balance: balance(req.user.id), credits_per_usd: settingNum('credits_per_usd'),
  prices: { live_minute: settingNum('credits_per_live_minute'), cs_message: settingNum('credits_per_cs_message'), action_clip: settingNum('credits_per_action_clip'), video_job: settingNum('credits_per_video_job'), talking_minute: settingNum('credits_per_talking_minute') },
  chains: Object.entries(J(setting('wallets'), {})).filter(([, a]) => a).map(([k]) => k),
  ledger: all('SELECT * FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 100', req.user.id),
  orders: all('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 50', req.user.id),
}));
r.post('/orders', requireUser, (req, res) => {
  const amount = Math.round(Number(req.body.amount) * 100) / 100;
  const wallets = J(setting('wallets'), {});
  const chain = String(req.body.chain || '');
  if (!(amount >= 1) || !wallets[chain]) return res.status(400).json({ error: 'invalid_order' });
  const x = run('INSERT INTO orders(user_id,amount,credits,chain,address,created_at) VALUES(?,?,?,?,?,?)', req.user.id, amount, Math.floor(amount * settingNum('credits_per_usd')), chain, wallets[chain], now());
  res.json(get('SELECT * FROM orders WHERE id=?', Number(x.lastInsertRowid)));
});
// Transaction ids are 64 hex chars on every chain we take (TRON / BTC without 0x, EVM with 0x). Returns '' if malformed.
function normTxHash(chain, v) {
  const h = String(v || '').trim().toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{64}$/.test(h)) return '';
  return /BEP20|ERC20|ETH|BNB/i.test(String(chain)) ? '0x' + h : h;
}
r.put('/orders/:id', requireUser, (req, res) => {
  const o = own('orders', req.params.id, req.user.id); if (!o || o.status !== 'pending') return res.status(400).end();
  const tx = normTxHash(o.chain, req.body.tx_hash);
  if (!tx) return res.status(400).json({ error: 'bad_tx_hash' });
  // one on-chain payment can only back one order (compare without 0x and case, the way explorers do)
  if (get("SELECT id FROM orders WHERE id<>? AND tx_hash<>'' AND lower(replace(tx_hash,'0x',''))=?", o.id, tx.replace(/^0x/, ''))) return res.status(409).json({ error: 'tx_used' });
  run("UPDATE orders SET tx_hash=?, status='submitted' WHERE id=? AND status='pending'", tx, o.id);
  res.json({ ok: true });
});

// ---------------- public (viewers) ----------------
r.get('/gifts', (req, res) => res.json(all('SELECT * FROM gifts ORDER BY sort, id')));
r.get('/public/rooms/:id', (req, res) => { const room = getRoom(req.params.id); room ? res.json(room.stageInfo()) : res.status(404).end(); });
r.post('/public/rooms/:id/gift', (req, res) => {
  const u = userFromReq(req); if (!u) return res.status(401).json({ error: 'login_required' });
  const room = getRoom(req.params.id); const g = get('SELECT * FROM gifts WHERE id=?', req.body.gift_id);
  if (!room || !g || !room.live) return res.status(400).json({ error: 'invalid' });
  if (balance(u.id) < g.credits) return res.status(402).json({ error: 'insufficient_credits' });
  addCredits(u.id, -g.credits, 'gift', room.id + ':' + g.name);
  room.push({ type: 'gift', name: u.name, gift: `${g.emoji} ${g.name}`, value: g.credits, platform: 'site' });
  res.json({ ok: true, balance: balance(u.id) });
});
r.get('/public/widgets/:id', (req, res) => {
  const w = get('SELECT * FROM widgets WHERE id=?', req.params.id); if (!w) return res.status(404).end();
  const c = get('SELECT id,name,lang FROM characters WHERE id=?', w.character_id) || {};
  const img = primaryImage(c.id);
  const idle = all("SELECT file FROM clips WHERE character_id=? AND tag='idle' AND status='ready' AND file<>''", c.id || 0).map((x) => '/media/uploads/' + x.file);
  res.json({ id: w.id, name: w.name, character: c.name, lang: c.lang, image: img ? '/media/uploads/' + img.file : '', idle });
});
r.post('/public/widgets/:id/message', wrap(async (req, res) => {
  const w = get('SELECT * FROM widgets WHERE id=?', req.params.id); if (!w) return res.status(404).end();
  const domains = String(w.domains || '').split(/[\s,]+/).filter(Boolean);
  const origin = req.headers.origin || req.headers.referer || '';
  // allowed sites: exact host or a sub-domain of it ("example.com" allows shop.example.com, not evil-example.com / example.com.evil.net)
  let oh = ''; try { oh = new URL(origin).hostname.toLowerCase(); } catch { /* none */ }
  const hostOk = (d) => { d = d.toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '').replace(/^\*\./, ''); return !!d && (oh === d || oh.endsWith('.' + d)); };
  if (domains.length && origin && !domains.some(hostOk) && oh !== String(req.headers.host || '').split(':')[0].toLowerCase()) return res.status(403).json({ error: 'domain_not_allowed' });
  const visitor = String(req.body.visitor || 'v').slice(0, 40);
  // per visitor, per IP and per widget: a fresh visitor id alone no longer resets the limit, and one widget can only
  // burn its owner's credits so fast (CS_PER_IP_MIN / CS_PER_WIDGET_MIN to tune)
  const ipKey = 'cs:ip:' + w.id + ':' + (req.ip || ''), wKey = 'cs:w:' + w.id, vKey = 'cs:v:' + w.id + ':' + visitor;
  if (rate.count(vKey, 60000) >= 12 || rate.count(ipKey, 60000) >= (Number(process.env.CS_PER_IP_MIN) || 20)
    || rate.count(wKey, 60000) >= (Number(process.env.CS_PER_WIDGET_MIN) || 120)) return res.status(429).json({ error: 'slow_down' });
  rate.hit(vKey); rate.hit(ipKey); rate.hit(wKey);
  const cost = settingNum('credits_per_cs_message');
  const text = nlu.understand(String(req.body.text || '').slice(0, 500)).corrected;
  if (!text) return res.status(400).end();
  // the site owner pays per answer: charge before calling the model, refund if it fails
  const idem = `cs:${w.id}:${crypto.randomBytes(6).toString('hex')}`;
  try { spend(w.user_id, cost, 'cs_message', w.id, idem); } catch { return res.status(402).json({ error: 'service_unavailable' }); }
  try {
  const ch = get('SELECT * FROM characters WHERE id=?', w.character_id);
  const history = all('SELECT role,text FROM cs_messages WHERE widget_id=? AND visitor=? ORDER BY id DESC LIMIT 8', w.id, visitor).reverse().map((m) => ({ role: m.role === 'visitor' ? 'user' : 'assistant', content: m.text }));
  run('INSERT INTO cs_messages(widget_id,visitor,role,text,created_at) VALUES(?,?,?,?,?)', w.id, visitor, 'visitor', text, now());
  const lang = req.body.lang && req.body.lang !== 'auto' ? req.body.lang : nlu.detectLang(text) || ch.lang;
  const kbIds = J(ch.kb_ids, []);
  const policy = kbIds.length ? (get('SELECT policy FROM kbs WHERE id=?', kbIds[0]) || {}).policy || 'kb_first' : 'free';
  const out = [];
  const csCh = { ...ch, persona: (ch.persona || '') + ' You are now a customer-service assistant on a website, answering one visitor. Be precise and helpful.' };
  for await (const s of brain.generate({ ch: csCh, lang, task: 'answer|' + visitor, userText: text, history, kbIds, policy, actionTags: [], userId: w.user_id })) {
    const cite = (s.cites || []).map((n) => s.material && s.material[n - 1] && s.material[n - 1].title).filter(Boolean)[0] || '';
    out.push({ text: s.text, cite, audio: req.body.voice ? await up.tts(s.text, { voice: ch.voice, userId: w.user_id }) : null });
  }
  const reply = out.map((s) => s.text).join(' ');
  run('INSERT INTO cs_messages(widget_id,visitor,role,text,created_at) VALUES(?,?,?,?,?)', w.id, visitor, 'bot', reply, now());
  res.json({ sentences: out, lang });
  } catch (e) { if (cost) addCredits(w.user_id, cost, 'refund', w.id, 'refund:' + idem); throw e; }
}));

module.exports = r;
module.exports.normTxHash = normTxHash;
