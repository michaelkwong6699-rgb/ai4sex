// Storage housekeeping for DATA_DIR/uploads (/api/admin/storage):
//  · shot takes — every render of a director shot is kept as a "take"; the chosen (or newest finished) take is the active one
//  · retention — superseded takes, CapCut material packs, rough cuts and (optionally) all works older than N days are released
//  · safe garbage collection — a file is only deleted when NO row of ANY table still mentions it (its random hex name),
//    so a clip the user saved to a character, a song, an asset sheet etc. is never lost when a job or project goes away
//  · admin dashboard — disk use by category, orphans, top users, estimated object-storage cost
const express = require('express');
const fs = require('fs');
const path = require('path');
const { db, all, get, run, now, J, setting, settingNum, DATA_DIR } = require('./db');
const { requireAdmin, audit } = require('./auth');

const UP = path.join(DATA_DIR, 'uploads');
const TMP = path.join(DATA_DIR, 'tmp');
fs.mkdirSync(UP, { recursive: true }); fs.mkdirSync(TMP, { recursive: true });
const DAY = 86400000;
run('CREATE TABLE IF NOT EXISTS storage_trash (file TEXT PRIMARY KEY, reason TEXT, at INTEGER)');
run('CREATE TABLE IF NOT EXISTS storage_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, kind TEXT, files INTEGER, bytes INTEGER, detail TEXT)');
const DEFAULTS = {
  st_take_days: '7', // superseded shot takes (not the chosen / newest one) are released after N days; 0 = keep
  st_pack_days: '3', // auto-edit material packs (zip copies of the clips) after N days; the free episode download replaces them
  st_cut_days: '14', // rough cuts (free to rebuild) after N days
  st_work_days: '0', // ALL generated works (shot videos, finals, create history) after N days; 0 = keep forever
  st_orphan_auto: '1', // delete files that nothing refers to any more
  st_orphan_hours: '48', // ...but only when they are at least this old (protects uploads / renders in progress)
  st_price_gb: '0.015', // USD per GB-month used for the cost estimate (Cloudflare R2 standard)
};
for (const [k, v] of Object.entries(DEFAULTS)) run('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)', k, v);
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
const policy = () => ({
  take_days: clampN(settingNum('st_take_days'), 0, 3650), pack_days: clampN(settingNum('st_pack_days'), 0, 3650), cut_days: clampN(settingNum('st_cut_days'), 0, 3650),
  work_days: clampN(settingNum('st_work_days'), 0, 3650), orphan_auto: setting('st_orphan_auto') !== '0', orphan_hours: clampN(settingNum('st_orphan_hours') || 48, 1, 24 * 365),
  price_gb: Math.max(0, Number(setting('st_price_gb')) || 0),
});

// ---------- shot takes ----------
const okTake = (j) => j.status === 'done' && !!j.result_file;
// { [shot id]: { list: [job rows with parsed params .x], active: job, chosen: bool } } — user-deleted takes are left out
function shotTakes(p) {
  const chosen = {};
  for (const ep of J(p.episodes, [])) for (const s of ep.shots || []) if (s.take) chosen[s.id] = Number(s.take);
  const by = {};
  for (const j of all("SELECT id,status,result_file,error,cost,params,created_at,finished_at FROM jobs WHERE user_id=? AND kind='shot' AND json_extract(params,'$.project_id')=? ORDER BY id", p.user_id, p.id)) {
    const x = J(j.params, {}); if (x.purged === 'user') continue;
    (by[x.shot_id] ||= []).push({ ...j, x });
  }
  const out = {};
  for (const [sid, list] of Object.entries(by)) {
    const pick = list.find((j) => j.id === chosen[sid] && okTake(j)) || [...list].reverse().find(okTake) || list[list.length - 1];
    out[sid] = { list, active: pick, chosen: !!chosen[sid] && pick.id === chosen[sid] };
  }
  return out;
}
// when a take (or a final / pack / cut) will be released, for the UI
function expiresAt(kind, at, P = policy()) {
  const d = { take: P.take_days, pack: P.pack_days, cut: P.cut_days, work: P.work_days }[kind];
  return d > 0 && at ? at + d * DAY : null;
}

// ---------- references: every random hex name mentioned anywhere in the database ----------
const HEX = /[0-9a-f]{16,}/g;
const stem = (f) => String(f).split('.')[0];
const SYS_NAME = /^[0-9a-f]{16,40}(\.[a-z0-9]{1,6})?$/; // names the server generates (anything else is never auto-deleted)
function referenced() {
  const set = new Set();
  for (const { name } of all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('storage_trash','storage_log')")) {
    for (const row of db.prepare(`SELECT * FROM "${name.replace(/"/g, '')}"`).iterate()) {
      for (const v of Object.values(row)) if (typeof v === 'string' && v.length >= 16) { const m = v.match(HEX); if (m) for (const x of m) set.add(x); }
    }
  }
  return set;
}

// ---------- trash: files whose owner let go of them; deleted by the next GC unless something else still refers to them ----------
let soonTimer = null;
function trash(files, reason = '') {
  const list = (Array.isArray(files) ? files : [files]).map((f) => path.basename(String(f || ''))).filter((f) => f && !f.startsWith('lib:') && SYS_NAME.test(f));
  for (const f of list) run('INSERT OR REPLACE INTO storage_trash(file,reason,at) VALUES(?,?,?)', f, String(reason).slice(0, 40), now());
  return list.length;
}
function soon() { // debounced GC of the trash only (orphans wait for the scheduled sweep)
  if (soonTimer) return;
  soonTimer = setTimeout(() => { soonTimer = null; try { gc({ orphans: false }); } catch (e) { console.error('[storage]', e); } }, Number(process.env.STORAGE_GC_DELAY_MS) || 30000);
  soonTimer.unref?.();
}

const statOf = (f) => { try { const s = fs.statSync(path.join(UP, f)); return s.isFile() ? s : null; } catch { return null; } };
function gc({ dry = false, orphans = true, refs = null } = {}) {
  const P = policy(); refs = refs || referenced();
  let files = 0, bytes = 0, kept = 0; const sample = [];
  const drop = (f, why) => {
    const s = statOf(f); if (!s) return;
    if (!dry) fs.rmSync(path.join(UP, f), { force: true });
    files++; bytes += s.size; if (sample.length < 20) sample.push({ file: f, size: s.size, why });
  };
  const inTrash = new Set();
  for (const { file } of all('SELECT file FROM storage_trash')) {
    inTrash.add(file);
    if (refs.has(stem(file))) kept++; else drop(file, 'released');
    if (!dry) run('DELETE FROM storage_trash WHERE file=?', file);
  }
  if (orphans) {
    const minAge = Date.now() - P.orphan_hours * 3600000;
    for (const f of fs.readdirSync(UP)) {
      if (inTrash.has(f) || !SYS_NAME.test(f) || refs.has(stem(f))) continue;
      const s = statOf(f); if (s && s.mtimeMs < minAge) drop(f, 'orphan');
    }
  }
  if (!dry && files) run('INSERT INTO storage_log(at,kind,files,bytes,detail) VALUES(?,?,?,?,?)', now(), orphans ? 'gc' : 'trash', files, bytes, JSON.stringify({ kept }));
  return { files, bytes, kept, sample };
}

// ---------- retention sweep ----------
function sweep({ dry = false } = {}) {
  const P = policy(); const t = now(); const n = { takes: 0, packs: 0, cuts: 0, finals: 0, works: 0, leftovers: 0, bytes: 0 };
  const size = (f) => statOf(f)?.size || 0;
  const purgeJob = (j, why) => {
    n.bytes += size(j.result_file);
    if (dry) return;
    run("UPDATE jobs SET result_file='', params=json_set(CASE WHEN json_valid(params) THEN params ELSE '{}' END,'$.purged',?,'$.purged_at',?) WHERE id=?", why, t, j.id);
    trash(j.result_file, why);
  };
  const projects = new Map(all('SELECT id,user_id,episodes FROM dr_projects').map((p) => [p.id, p]));
  const active = new Set();
  for (const p of projects.values()) for (const v of Object.values(shotTakes(p))) if (okTake(v.active)) active.add(v.active.id);
  for (const j of all("SELECT id,params,result_file,created_at,finished_at FROM jobs WHERE kind='shot' AND status='done' AND result_file<>''")) {
    const x = J(j.params, {});
    if (!projects.has(Number(x.project_id))) { purgeJob(j, 'project_deleted'); n.leftovers++; continue; }
    if (!active.has(j.id)) { if (P.take_days && t - j.created_at > P.take_days * DAY) { purgeJob(j, 'superseded'); n.takes++; } }
    else if (P.work_days && t - (j.finished_at || j.created_at) > P.work_days * DAY) { purgeJob(j, 'expired'); n.works++; }
  }
  if (P.work_days) for (const j of all("SELECT id,result_file FROM jobs WHERE kind<>'shot' AND status='done' AND result_file<>'' AND COALESCE(finished_at,created_at)<?", t - P.work_days * DAY)) { purgeJob(j, 'expired'); n.works++; }
  for (const p of projects.values()) {
    const eps = J(p.episodes, []); let changed = false;
    for (const ep of eps) {
      const f = ep.final;
      if (f?.pack && P.pack_days && t - f.at > P.pack_days * DAY) { n.packs++; n.bytes += size(f.pack); if (!dry) { trash(f.pack, 'pack'); f.pack = ''; f.pack_url = ''; f.pack_purged = t; } changed = true; }
      if (f?.file && P.work_days && t - f.at > P.work_days * DAY) {
        n.finals++; n.bytes += size(f.file) + size(f.pack || '') + size(f.music?.file || '');
        if (!dry) { trash([f.file, f.pack, f.music?.file], 'final'); ep.final = { ...f, file: '', url: '', pack: '', pack_url: '', music: f.music ? { ...f.music, file: '' } : f.music, purged: t }; }
        changed = true;
      }
      if (ep.cut?.file && P.cut_days && t - ep.cut.at > P.cut_days * DAY) { n.cuts++; n.bytes += size(ep.cut.file); if (!dry) { trash(ep.cut.file, 'cut'); delete ep.cut; } changed = true; }
    }
    if (changed && !dry) run('UPDATE dr_projects SET episodes=? WHERE id=?', JSON.stringify(eps), p.id);
  }
  if (!dry && (n.takes || n.packs || n.cuts || n.finals || n.works || n.leftovers)) run('INSERT INTO storage_log(at,kind,files,bytes,detail) VALUES(?,?,?,?,?)', t, 'sweep', n.takes + n.packs + n.cuts + n.finals + n.works + n.leftovers, n.bytes, JSON.stringify(n));
  return n;
}
function housekeeping({ dry = false } = {}) {
  const s = sweep({ dry });
  const g = gc({ dry, orphans: dry ? true : policy().orphan_auto });
  return { sweep: s, gc: g };
}
// every 6 hours (first run 2 minutes after start)
const EVERY = Number(process.env.STORAGE_SWEEP_MS) || 6 * 3600000;
const tick = () => { try { housekeeping(); } catch (e) { console.error('[storage]', e); } };
setTimeout(() => { tick(); setInterval(tick, EVERY).unref(); }, Math.min(EVERY, Number(process.env.STORAGE_FIRST_MS) || 120000)).unref();

// ---------- dashboard ----------
function dirBytes(dir) {
  let n = 0, c = 0;
  const walk = (d) => { let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { try { n += fs.statSync(p).size; c++; } catch {} } } };
  walk(dir); return { bytes: n, files: c };
}
function stats() {
  const P = policy();
  const files = fs.readdirSync(UP).map((f) => [f, statOf(f)]).filter(([, s]) => s);
  const cat = new Map(); // stem -> category
  const mark = (f, c) => { if (f && !String(f).startsWith('lib:')) { const k = stem(path.basename(String(f))); if (!cat.has(k)) cat.set(k, c); } };
  const owner = new Map(); // stem -> user id
  for (const p of all('SELECT id,user_id,episodes FROM dr_projects')) {
    const takes = shotTakes(p);
    for (const v of Object.values(takes)) for (const j of v.list) if (j.result_file) { mark(j.result_file, j.id === v.active.id ? 'shot_active' : 'shot_old'); owner.set(stem(j.result_file), p.user_id); }
    for (const ep of J(p.episodes, [])) {
      if (ep.final?.file) { mark(ep.final.file, 'final'); owner.set(stem(ep.final.file), p.user_id); }
      if (ep.final?.pack) { mark(ep.final.pack, 'pack'); owner.set(stem(ep.final.pack), p.user_id); }
      if (ep.final?.music?.file) mark(ep.final.music.file, 'music');
      if (ep.cut?.file) { mark(ep.cut.file, 'cut'); owner.set(stem(ep.cut.file), p.user_id); }
    }
    for (const r of all('SELECT file FROM dr_refs WHERE project_id=?', p.id)) { mark(r.file, 'refs'); owner.set(stem(r.file), p.user_id); }
  }
  for (const j of all("SELECT user_id,result_file,kind FROM jobs WHERE result_file<>''")) { mark(j.result_file, j.kind === 'shot' ? 'shot_old' : 'works'); if (!owner.has(stem(j.result_file))) owner.set(stem(j.result_file), j.user_id); }
  const refs = referenced();
  const trashSet = new Set(all('SELECT file FROM storage_trash').map((x) => x.file));
  const minAge = Date.now() - P.orphan_hours * 3600000;
  const by = {}; const users = {}; let total = 0;
  for (const [f, s] of files) {
    const k = stem(f);
    const c = trashSet.has(f) ? 'trash' : cat.get(k) || (refs.has(k) ? 'other' : !SYS_NAME.test(f) ? 'unknown' : s.mtimeMs < minAge ? 'orphan' : 'recent');
    (by[c] ||= { files: 0, bytes: 0 }); by[c].files++; by[c].bytes += s.size; total += s.size;
    const u = owner.get(k); if (u) users[u] = (users[u] || 0) + s.size;
  }
  const top = Object.entries(users).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id, bytes]) => ({ id: Number(id), bytes, email: get('SELECT email FROM users WHERE id=?', Number(id))?.email || '' }));
  let disk = null; try { const s = fs.statfsSync(UP); disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize }; } catch {}
  const others = { reflib: dirBytes(path.join(DATA_DIR, 'reflib')), library: dirBytes(path.join(DATA_DIR, 'library')), audio: dirBytes(path.join(DATA_DIR, 'audio')),
    database: { bytes: ['app.db', 'app.db-wal'].reduce((n, f) => { try { return n + fs.statSync(path.join(DATA_DIR, f)).size; } catch { return n; } }, 0), files: 1 } };
  const gb = total / 1024 ** 3;
  return { policy: P, uploads: { bytes: total, files: files.length }, by, top, disk, others, est_month_usd: Math.round(gb * P.price_gb * 100) / 100,
    log: all('SELECT * FROM storage_log ORDER BY id DESC LIMIT 20').map((x) => ({ ...x, detail: J(x.detail, {}) })), trash: trashSet.size };
}

const admin = express.Router();
admin.use(requireAdmin);
admin.get('/', (req, res) => res.json(stats()));
admin.put('/settings', (req, res) => {
  const b = req.body || {};
  const map = { take_days: 'st_take_days', pack_days: 'st_pack_days', cut_days: 'st_cut_days', work_days: 'st_work_days', orphan_hours: 'st_orphan_hours' };
  for (const [k, key] of Object.entries(map)) if (b[k] !== undefined) run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', key, String(k === 'orphan_hours' ? clampN(b[k], 1, 8760) : clampN(b[k], 0, 3650)));
  if (b.orphan_auto !== undefined) run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', 'st_orphan_auto', b.orphan_auto ? '1' : '0');
  if (b.price_gb !== undefined) run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', 'st_price_gb', String(Math.max(0, Math.min(10, Number(b.price_gb) || 0))));
  audit(req, 'storage.settings', '', policy());
  res.json(stats());
});
admin.post('/scan', (req, res) => res.json(housekeeping({ dry: true }))); // dry run: what would be released now
admin.post('/run', (req, res) => { const r = housekeeping(); audit(req, 'storage.run', '', { files: r.gc.files, bytes: r.gc.bytes }); res.json({ ...r, stats: stats() }); });

module.exports = { admin, shotTakes, okTake, trash, soon, gc, sweep, housekeeping, expiresAt, policy, referenced, TMP, DAY };
