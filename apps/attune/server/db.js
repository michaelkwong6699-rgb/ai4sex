// SQLite storage (Node 22 built-in). Single file at data/app.db
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'audio'), { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'app.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, pass TEXT NOT NULL,
  name TEXT, role TEXT NOT NULL DEFAULT 'customer', status TEXT NOT NULL DEFAULT 'active',
  lang TEXT DEFAULT 'zh', region TEXT DEFAULT '', plan TEXT DEFAULT 'free', tags TEXT DEFAULT '[]',
  source TEXT DEFAULT '', created_at INTEGER, last_seen INTEGER);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS characters (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, name TEXT, persona TEXT DEFAULT '',
  lang TEXT DEFAULT 'zh', voice TEXT DEFAULT '', kb_ids TEXT DEFAULT '[]', created_at INTEGER);
CREATE TABLE IF NOT EXISTS ref_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT, character_id INTEGER, file TEXT, view TEXT DEFAULT '', is_primary INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS clips (
  id INTEGER PRIMARY KEY AUTOINCREMENT, character_id INTEGER, tag TEXT, prompt TEXT DEFAULT '',
  file TEXT DEFAULT '', status TEXT DEFAULT 'ready', job TEXT DEFAULT '{}', weight INTEGER DEFAULT 1, created_at INTEGER);
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY, user_id INTEGER, character_id INTEGER, name TEXT, config TEXT DEFAULT '{}',
  status TEXT DEFAULT 'idle', created_at INTEGER, started_at INTEGER);
CREATE TABLE IF NOT EXISTS kbs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, name TEXT, policy TEXT DEFAULT 'kb_first', created_at INTEGER);
CREATE TABLE IF NOT EXISTS kb_docs (id INTEGER PRIMARY KEY AUTOINCREMENT, kb_id INTEGER, title TEXT, source TEXT, chars INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS kb_chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, kb_id INTEGER, doc_id INTEGER, idx INTEGER, text TEXT);
CREATE TABLE IF NOT EXISTS kb_gaps (id INTEGER PRIMARY KEY AUTOINCREMENT, kb_id INTEGER, question TEXT, count INTEGER DEFAULT 1, created_at INTEGER);
CREATE TABLE IF NOT EXISTS viewers (room_id TEXT, name TEXT, visits INTEGER DEFAULT 0, gifts INTEGER DEFAULT 0, last_seen INTEGER, PRIMARY KEY (room_id, name));
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT, platform TEXT, type TEXT, name TEXT, text TEXT, corrected TEXT, category TEXT, decision TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS utterances (id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT, kind TEXT, text TEXT, emotion TEXT, action TEXT, cite TEXT, latency_ms INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS upstreams (
  id INTEGER PRIMARY KEY AUTOINCREMENT, capability TEXT, adapter TEXT, name TEXT, base_url TEXT, model TEXT,
  extra TEXT DEFAULT '{}', secret_enc TEXT DEFAULT '', last4 TEXT DEFAULT '', priority INTEGER DEFAULT 10,
  enabled INTEGER DEFAULT 1, unit TEXT DEFAULT 'call', unit_cost REAL DEFAULT 0, health TEXT DEFAULT 'unknown',
  last_latency INTEGER, last_test_at INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS upstream_calls (id INTEGER PRIMARY KEY AUTOINCREMENT, upstream_id INTEGER, user_id INTEGER, capability TEXT, units REAL, cost REAL, latency_ms INTEGER, ok INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, delta INTEGER, reason TEXT, ref TEXT, idem TEXT UNIQUE, created_at INTEGER);
CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, amount REAL, credits INTEGER, chain TEXT, address TEXT, tx_hash TEXT DEFAULT '', status TEXT DEFAULT 'pending', note TEXT DEFAULT '', created_at INTEGER, confirmed_at INTEGER);
CREATE TABLE IF NOT EXISTS gifts (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, emoji TEXT, credits INTEGER, sort INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS announcements (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, i18n TEXT, target TEXT DEFAULT '{}', pinned INTEGER DEFAULT 0, publish_at INTEGER, expire_at INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS ann_reads (ann_id INTEGER, user_id INTEGER, PRIMARY KEY (ann_id, user_id));
CREATE TABLE IF NOT EXISTS crm_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, author_id INTEGER, content TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER, action TEXT, target TEXT, detail TEXT, ip TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS widgets (id TEXT PRIMARY KEY, user_id INTEGER, character_id INTEGER, name TEXT, domains TEXT DEFAULT '', created_at INTEGER);
CREATE TABLE IF NOT EXISTS cs_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, widget_id TEXT, visitor TEXT, role TEXT, text TEXT, created_at INTEGER);
`);

// ---- v0.2 migrations: richer action library, music library, generation jobs ----
for (const sql of [
  "ALTER TABLE clips ADD COLUMN name TEXT DEFAULT ''",
  "ALTER TABLE clips ADD COLUMN keywords TEXT DEFAULT ''",
  'ALTER TABLE clips ADD COLUMN enabled INTEGER DEFAULT 1',
  'ALTER TABLE clips ADD COLUMN original_audio INTEGER DEFAULT 0',
  'ALTER TABLE clips ADD COLUMN sort INTEGER DEFAULT 0',
]) { try { db.exec(sql); } catch { /* column exists */ } }
db.exec(`
CREATE TABLE IF NOT EXISTS songs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, name TEXT, file TEXT, duration REAL DEFAULT 0,
  lyrics TEXT DEFAULT '', keywords TEXT DEFAULT '', enabled INTEGER DEFAULT 1, created_at INTEGER);
CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, kind TEXT, title TEXT, params TEXT DEFAULT '{}',
  status TEXT DEFAULT 'queued', upstream TEXT DEFAULT '{}', result_file TEXT DEFAULT '', error TEXT DEFAULT '', cost INTEGER DEFAULT 0, created_at INTEGER, finished_at INTEGER);
`);

// ---- v0.3: model catalogue, director studio, recharge cards ----
db.exec(`
CREATE TABLE IF NOT EXISTS models (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, name TEXT, upstream_id INTEGER, model TEXT DEFAULT '',
  max_sec REAL DEFAULT 0, credits REAL DEFAULT 0, enabled INTEGER DEFAULT 1, sort INTEGER DEFAULT 0, note TEXT DEFAULT '', created_at INTEGER);
CREATE TABLE IF NOT EXISTS dr_projects (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, title TEXT, source_file TEXT DEFAULT '', source_chars INTEGER DEFAULT 0,
  settings TEXT DEFAULT '{}', analysis TEXT DEFAULT '{}', bible TEXT DEFAULT '{}', episodes TEXT DEFAULT '[]', busy TEXT DEFAULT '{}', created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS dr_refs (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER, entity TEXT, file TEXT, is_primary INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS card_batches (id INTEGER PRIMARY KEY AUTOINCREMENT, denom INTEGER, qty INTEGER, credits INTEGER, note TEXT DEFAULT '',
  expires_at INTEGER, created_by INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS cards (id INTEGER PRIMARY KEY AUTOINCREMENT, batch_id INTEGER, serial TEXT UNIQUE, code_hash TEXT UNIQUE, hint TEXT,
  denom INTEGER, credits INTEGER, status TEXT DEFAULT 'active', expires_at INTEGER, redeemed_by INTEGER, redeemed_at INTEGER, redeem_ip TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS poses (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, name TEXT, source TEXT, skeleton TEXT, mask TEXT, keypoints TEXT DEFAULT '[]', width INTEGER, height INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS card_attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, ip TEXT, hint TEXT, ok INTEGER, reason TEXT, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_card_attempts ON card_attempts(user_id, created_at);
`);

// v0.4b: pose references are generated by an image model (mannequin sketch / clay render)
for (const sql of ["ALTER TABLE poses ADD COLUMN lineart TEXT DEFAULT ''", "ALTER TABLE poses ADD COLUMN clay TEXT DEFAULT ''", "ALTER TABLE poses ADD COLUMN status TEXT DEFAULT 'done'", "ALTER TABLE poses ADD COLUMN jobs TEXT DEFAULT '{}'"]) { try { db.exec(sql); } catch { /* exists */ } }

const now = () => Date.now();
// undefined / objects from a malformed request body become NULL / text instead of a 500 "cannot be bound" error
const bind = (p) => p.map((v) => (v === undefined ? null : v !== null && typeof v === 'object' && !ArrayBuffer.isView(v) ? JSON.stringify(v) : typeof v === 'boolean' ? Number(v) : v));
// compiled statements are kept: compiling the SQL again on every call cost more than running it
const stmts = new Map();
function stmt(sql) {
  let s = stmts.get(sql);
  if (!s) { s = db.prepare(sql); if (stmts.size >= 1000) stmts.delete(stmts.keys().next().value); stmts.set(sql, s); }
  return s;
}
const all = (sql, ...p) => stmt(sql).all(...bind(p));
const get = (sql, ...p) => stmt(sql).get(...bind(p));
const run = (sql, ...p) => stmt(sql).run(...bind(p));
const J = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

const DEFAULT_SETTINGS = {
  site_name: '', // empty = localized brand name 知音 / Attune / アチューン / 어튠
  public_url: '',
  signup_bonus: '100',
  credits_per_usd: '20',
  credits_per_live_minute: '2',
  credits_per_cs_message: '1',
  credits_per_video_job: '20',
  credits_per_talking_minute: '10',
  credits_per_action_clip: '20',
  credits_per_pose_lineart: '4',
  credits_per_pose_clay: '6',
  // Output resolutions: which are offered and their price multiplier (%). Default: only 480p and 720p.
  resolutions: JSON.stringify([{ id: '480p', on: 1, mult: 100 }, { id: '720p', on: 1, mult: 150 }, { id: '1080p', on: 0, mult: 250 }, { id: '2k', on: 0, mult: 400 }, { id: '4k', on: 0, mult: 700 }]),
  dr_analyze_per_10k: '5',
  dr_plan: '20',
  dr_outline_ep: '2',
  dr_script_ep: '6',
  dr_storyboard_ep: '6',
  dr_rewrite_ep: '4',
  dr_autoedit_shot: '2', // auto-edit: credits per shot in the cut
  dr_autoedit_music: '10', // auto-edit: AI background music, per episode
  card_credits_1: '20', card_credits_5: '100', card_credits_10: '200', card_credits_20: '400', card_credits_50: '1000', card_credits_100: '2000',
  upload_max_mb: '60', // total size of one upload / one reference set (max 9 images, GIFs or videos)
  dr_prompt_opt_ep: '3', // director: rewrite every shot prompt of an episode for one video model
  dr_prompt_opt_shot: '1', // director: rewrite one shot prompt for one video model
  asset_max_images: '5', // actor / set assistant: prompt images per generation
  asset_upload_max_mb: '30', // actor / set assistant: total size of those images
  lora_image_credits: '8', // LoRA skills (fal.ai): default price of one image skill run (each skill can override)
  lora_video_credits: '80', // LoRA skills: default price of one video skill run
  support_contact: '',
  banned_words: '',
  wallets: JSON.stringify({ 'USDT-TRC20': '', 'USDT-BEP20': '', BNB: '', BTC: '', ETH: '' }),
};
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) run('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)', k, v);
run("UPDATE settings SET value='' WHERE key='site_name' AND value='LiveAvatar'"); // rename: old default → localized 知音 Attune
if (!get('SELECT id FROM gifts LIMIT 1')) {
  [['Heart', '❤️', 1], ['Rose', '🌹', 5], ['Cake', '🎂', 20], ['Rocket', '🚀', 100]].forEach((g, i) => run('INSERT INTO gifts(name,emoji,credits,sort) VALUES(?,?,?,?)', ...g, i));
}

// Every place that charges credits reads its price from here, so the admin can adjust all of them.
const PRICING = [
  ['general', 'signup_bonus'], ['general', 'credits_per_usd'],
  ['live', 'credits_per_live_minute'], ['live', 'credits_per_cs_message'],
  ['create', 'credits_per_action_clip'], ['create', 'credits_per_pose_lineart'], ['create', 'credits_per_pose_clay'], ['create', 'credits_per_video_job'], ['create', 'credits_per_talking_minute'], ['create', 'lora_image_credits'], ['create', 'lora_video_credits'],
  ['director', 'dr_analyze_per_10k'], ['director', 'dr_plan'], ['director', 'dr_outline_ep'], ['director', 'dr_script_ep'], ['director', 'dr_storyboard_ep'], ['director', 'dr_rewrite_ep'], ['director', 'dr_autoedit_shot'], ['director', 'dr_autoedit_music'],
  ['director', 'dr_prompt_opt_ep'], ['director', 'dr_prompt_opt_shot'],
  ['limits', 'upload_max_mb'], ['limits', 'asset_max_images'], ['limits', 'asset_upload_max_mb'],
  ['cards', 'card_credits_1'], ['cards', 'card_credits_5'], ['cards', 'card_credits_10'], ['cards', 'card_credits_20'], ['cards', 'card_credits_50'], ['cards', 'card_credits_100'],
].map(([group, key]) => ({ group, key }));
const CARD_DENOMS = [1, 5, 10, 20, 50, 100];
// Video models for the director. Shot-length limits as given by the operator; editable in the admin. Disabled until bound to an upstream.
if (!get('SELECT id FROM models LIMIT 1')) {
  // [name, vendor model id, max seconds per shot, credits per second] — model ids as published by BytePlus / MiniMax / Alibaba (Nov 2026)
  [['Seedance 2.5', 'dreamina-seedance-2-5-260628', 30, 4], ['Seedance 2.5 Flash', 'dreamina-seedance-2-5-flash-261115', 30, 2], ['MiniMax H3', 'MiniMax-H3', 15, 3], ['Wan 2.7', 'wan2.7-t2v', 15, 2]].forEach(([n, id, m, c], i) =>
    run("INSERT INTO models(kind,name,model,upstream_id,max_sec,credits,enabled,sort,created_at) VALUES('video',?,?,NULL,?,?,0,?,?)", n, id, m, c, i, now()));
}
run("UPDATE models SET max_sec=15 WHERE kind='video' AND name='Wan' AND max_sec=20"); // Wan 2.6/2.7 API: 2-15 s

// ---- v0.7: prompt style per video model, image models, actor / set assistant assets ----
for (const sql of ["ALTER TABLE models ADD COLUMN prompt_style TEXT DEFAULT 'generic'", "ALTER TABLE models ADD COLUMN prompt_guide TEXT DEFAULT ''"]) { try { db.exec(sql); } catch { /* exists */ } }
// how each video model wants its prompt written (server/engine/promptGuides.js); admins can change it per model
run("UPDATE models SET prompt_style='seedance' WHERE kind='video' AND prompt_style='generic' AND lower(name) LIKE '%seedance%'");
run("UPDATE models SET prompt_style='minimax' WHERE kind='video' AND prompt_style='generic' AND (lower(name) LIKE '%minimax%' OR lower(name) LIKE '%hailuo%')");
run("UPDATE models SET prompt_style='wan' WHERE kind='video' AND prompt_style='generic' AND lower(name) LIKE '%wan%'");
if (!get("SELECT id FROM models WHERE kind='video' AND model='wan3.0-video'")) // Wan 3.0 (Alibaba, Aug 2026): one model for text / image / reference-to-video, up to 30 s
  run("INSERT INTO models(kind,name,model,upstream_id,max_sec,credits,enabled,sort,prompt_style,created_at) VALUES('video','Wan 3.0','wan3.0-video',NULL,30,4,0,4,'wan',?)", now());
if (!get("SELECT id FROM models WHERE kind='image'")) // image models for the actor / set assistant; credits = price of one sheet
  [['Seedream 5.5', 'dola-seedream-5-5-261028', 8], ['GPT Image 2.5', 'gpt-image-2.5-sunburst', 20], ['Grok Imagine 2.0', 'grok-imagine-image-2.0', 6]].forEach(([n, id, c], i) =>
    run("INSERT INTO models(kind,name,model,upstream_id,max_sec,credits,enabled,sort,created_at) VALUES('image',?,?,NULL,0,?,0,?,?)", n, id, c, i, now()));
db.exec(`
CREATE TABLE IF NOT EXISTS assets (id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT, user_id INTEGER, kind TEXT, sub TEXT, title TEXT DEFAULT '', description TEXT DEFAULT '',
  tags TEXT DEFAULT '', file TEXT DEFAULT '', preview TEXT DEFAULT '', price REAL DEFAULT 0, enabled INTEGER DEFAULT 1, sort INTEGER DEFAULT 0, status TEXT DEFAULT 'done',
  params TEXT DEFAULT '{}', cost REAL DEFAULT 0, error TEXT DEFAULT '', job TEXT DEFAULT '{}', inputs TEXT DEFAULT '[]', created_at INTEGER, finished_at INTEGER);
CREATE INDEX IF NOT EXISTS assets_user ON assets(user_id, kind);
CREATE TABLE IF NOT EXISTS asset_unlocks (user_id INTEGER, asset_id INTEGER, cost REAL DEFAULT 0, created_at INTEGER, PRIMARY KEY (user_id, asset_id));
`);
// indexes for the per-user / per-room lookups every page makes (balance, history, room stats); without them
// each request scans the whole table once users and ledger rows pile up. CREATE INDEX IF NOT EXISTS is a no-op after the first start.
db.exec(`
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger(user_id, id);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_tx ON orders(tx_hash);
CREATE INDEX IF NOT EXISTS idx_jobs_user ON jobs(user_id, id);
CREATE INDEX IF NOT EXISTS idx_characters_user ON characters(user_id);
CREATE INDEX IF NOT EXISTS idx_ref_images_char ON ref_images(character_id);
CREATE INDEX IF NOT EXISTS idx_clips_char ON clips(character_id);
CREATE INDEX IF NOT EXISTS idx_rooms_user ON rooms(user_id);
CREATE INDEX IF NOT EXISTS idx_kbs_user ON kbs(user_id);
CREATE INDEX IF NOT EXISTS idx_kb_docs_kb ON kb_docs(kb_id);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_kb ON kb_chunks(kb_id, doc_id);
CREATE INDEX IF NOT EXISTS idx_kb_gaps_kb ON kb_gaps(kb_id);
CREATE INDEX IF NOT EXISTS idx_events_room ON events(room_id, created_at);
CREATE INDEX IF NOT EXISTS idx_utterances_room ON utterances(room_id, created_at);
CREATE INDEX IF NOT EXISTS idx_cs_messages_widget ON cs_messages(widget_id, visitor, id);
CREATE INDEX IF NOT EXISTS idx_upstream_calls_time ON upstream_calls(created_at);
CREATE INDEX IF NOT EXISTS idx_upstream_calls_up ON upstream_calls(upstream_id, created_at);
CREATE INDEX IF NOT EXISTS idx_songs_user ON songs(user_id);
CREATE INDEX IF NOT EXISTS idx_poses_user ON poses(user_id);
CREATE INDEX IF NOT EXISTS idx_dr_refs_project ON dr_refs(project_id);
CREATE INDEX IF NOT EXISTS idx_asset_unlocks_asset ON asset_unlocks(asset_id);
CREATE INDEX IF NOT EXISTS idx_audit_time ON audit(created_at);
`);
// secret for signed, short-lived links that let upstream models fetch library originals (users only ever see watermarked previews)
if (!get("SELECT value FROM settings WHERE key='lib_secret'")) run("INSERT INTO settings(key,value) VALUES('lib_secret',?)", require('crypto').randomBytes(24).toString('hex'));

// Built-in lists (server/data/*.json: prompt library, LoRA skills, gallery links) are not shipped with the public source.
// Without them the server still starts; the matching pages are simply empty until an admin adds entries.
function seedFile(name, fallback) {
  try { return { ...fallback, ...JSON.parse(fs.readFileSync(path.join(__dirname, 'data', name), 'utf8')) }; }
  catch (e) { console.warn(e.code === 'ENOENT' ? `[seed] server/data/${name} not found: starting without this built-in list` : `[seed] server/data/${name}: ${e.message}`); return fallback; }
}

const setting = (k) => (get('SELECT value FROM settings WHERE key=?', k) || {}).value ?? DEFAULT_SETTINGS[k];
const settingNum = (k) => Number(setting(k)) || 0;

const RES_IDS = ['480p', '720p', '1080p', '2k', '4k'];
function resolutions() {
  const saved = J(setting('resolutions'), []);
  return RES_IDS.map((id) => { const x = saved.find((r) => r.id === id) || {}; return { id, on: x.on ? 1 : 0, mult: Number(x.mult) > 0 ? Number(x.mult) : 100 }; });
}
// Validates a requested resolution: must be switched on by the admin. Falls back to the first enabled one.
function pickResolution(id) {
  const list = resolutions().filter((r) => r.on);
  const r = list.find((x) => x.id === id) || (id ? null : list[0]);
  if (!r) { const e = new Error('resolution_disabled'); e.code = 400; throw e; }
  return r;
}
// Rate limits kept in the database: they survive restarts and are shared by every process using this data folder.
db.exec('CREATE TABLE IF NOT EXISTS rate_hits (key TEXT NOT NULL, t INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS idx_rate_hits ON rate_hits(key, t);');
const rate = {
  count: (key, windowMs) => get('SELECT COUNT(*) n FROM rate_hits WHERE key=? AND t>?', key, Date.now() - windowMs).n,
  hit: (key) => { run('INSERT INTO rate_hits(key,t) VALUES(?,?)', key, Date.now()); },
  clear: (key) => { run('DELETE FROM rate_hits WHERE key=?', key); },
  // count and record in one step; false once `max` hits are already inside the window
  take: (key, windowMs, max) => { if (rate.count(key, windowMs) >= max) return false; rate.hit(key); return true; },
};
setInterval(() => run('DELETE FROM rate_hits WHERE t<?', Date.now() - 24 * 3600000), 10 * 60000).unref();
function balance(userId) { return (get('SELECT COALESCE(SUM(delta),0) b FROM ledger WHERE user_id=?', userId) || {}).b || 0; }
// Append-only credit ledger. idem prevents double charges.
function addCredits(userId, delta, reason, ref = '', idem = null) {
  try { run('INSERT INTO ledger(user_id,delta,reason,ref,idem,created_at) VALUES(?,?,?,?,?,?)', userId, Math.round(delta), reason, String(ref), idem, now()); return true; }
  catch (e) { if (String(e.message).includes('UNIQUE')) return false; throw e; }
}
// Charge credits only if the balance covers it. Check and write happen in one synchronous step (node:sqlite is
// synchronous and Node runs one request at a time between awaits), so parallel requests cannot both spend the same credits.
// Call it BEFORE any await (upstream call); refund with addCredits(user, cost, 'refund', ref, 'refund:' + idem) if the work fails.
// Goes through module.exports, so a build that swaps balance/addCredits (e.g. an outside ledger) charges and refunds there too.
function spend(userId, cost, reason, ref, idem) {
  cost = Math.round(Number(cost) || 0);
  if (cost <= 0) return true;
  const m = module.exports;
  if (m.balance(userId) < cost) { const e = new Error('insufficient_credits'); e.code = 402; throw e; }
  return m.addCredits(userId, -cost, reason, ref, idem);
}

// Give back what was charged under this idempotency key: nothing if it was never charged, never more than once.
function refundPaid(idem) {
  const paid = get('SELECT user_id, delta, ref FROM ledger WHERE idem=? AND delta<0', idem);
  return paid ? module.exports.addCredits(paid.user_id, -paid.delta, 'refund', paid.ref, 'refund:' + idem) : false;
}
// Failed work of the last day that was charged but never given back (the refund itself failed): try again.
function retryRefunds(table, prefix) {
  const time = table === 'jobs' ? 'finished_at' : 'created_at';
  const due = all(`SELECT '${prefix}'||x.id idem FROM ${table} x WHERE x.status='failed' AND x.${time}>?
    AND EXISTS (SELECT 1 FROM ledger WHERE idem='${prefix}'||x.id AND delta<0)
    AND NOT EXISTS (SELECT 1 FROM ledger WHERE idem='refund:${prefix}'||x.id)`, now() - 24 * 3600000);
  for (const d of due) refundPaid(d.idem);
  return due.length;
}

module.exports = { db, all, get, run, now, J, setting, settingNum, balance, addCredits, spend, refundPaid, retryRefunds, rate, seedFile, DATA_DIR, PRICING, CARD_DENOMS, resolutions, pickResolution };
// [Ai4Sex 桥接] 设置了 AI4SEX_BRIDGE_URL 时,积分改记到 Ai4Sex 的账本(见 bridge-credits.js)
if (process.env.AI4SEX_BRIDGE_URL) Object.assign(module.exports, require('./bridge-credits')(module.exports));
