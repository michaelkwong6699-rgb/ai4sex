// 提示词库 — Attune's own prompt library: people & heritage (multi-ethnic, multicultural), expressions, action,
// wardrobe (incl. traditional dress from many cultures), camera & light, scenes & festivals, genre templates.
// All text is original to Attune. server/data/prompt-library.json is the built-in set; it is written into
// prompt_items on start-up whenever its version changes (admin edits, switches and order are kept).
// Users pick chips in the director, AI studio, actor / set assistant and LoRA skills; each chip inserts its
// English or Chinese prompt fragment. Admins can edit, hide, reorder, add their own and restore defaults.
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db, all, get, run, now, J, setting } = require('./db');
const { requireUser, requireAdmin, audit } = require('./auth');

const SEED = J(fs.readFileSync(path.join(__dirname, 'data', 'prompt-library.json'), 'utf8'), { version: '', categories: [], groups: [], items: [] });
const CAT_IDS = new Set(SEED.categories.map((c) => c.id));
const GROUP_KEYS = new Set(SEED.groups.map((g) => g.cat + '/' + g.id));
const SEED_BY_ID = new Map(SEED.items.map((it) => [it.id, it]));

db.exec(`CREATE TABLE IF NOT EXISTS prompt_items (
  id TEXT PRIMARY KEY, cat TEXT, grp TEXT, name TEXT, en TEXT, zh TEXT, sort INTEGER DEFAULT 0,
  enabled INTEGER DEFAULT 1, builtin INTEGER DEFAULT 0, edited INTEGER DEFAULT 0, created_at INTEGER, updated_at INTEGER)`);
db.exec('CREATE INDEX IF NOT EXISTS prompt_items_cat ON prompt_items(cat, grp, sort)');

function seed() {
  if (setting('promptlib_version') === SEED.version) return;
  const t = now();
  db.exec('BEGIN');
  try {
    for (const it of SEED.items) {
      const cur = get('SELECT edited FROM prompt_items WHERE id=?', it.id);
      if (!cur) run('INSERT INTO prompt_items(id,cat,grp,name,en,zh,sort,enabled,builtin,edited,created_at,updated_at) VALUES(?,?,?,?,?,?,?,1,1,0,?,?)', it.id, it.cat, it.grp, JSON.stringify(it.name), it.en, it.zh, it.sort, t, t);
      else if (!cur.edited) run('UPDATE prompt_items SET cat=?, grp=?, name=?, en=?, zh=?, builtin=1, updated_at=? WHERE id=?', it.cat, it.grp, JSON.stringify(it.name), it.en, it.zh, t, it.id);
    }
    run("INSERT OR REPLACE INTO settings(key,value) VALUES('promptlib_version',?)", SEED.version);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
seed();

const out = (r, admin) => ({ id: r.id, cat: r.cat, grp: r.grp, name: J(r.name, {}), en: r.en, zh: r.zh,
  ...(admin ? { enabled: !!r.enabled, builtin: !!r.builtin, edited: !!r.edited, sort: r.sort } : {}) });
const meta = () => ({ version: SEED.version, categories: SEED.categories, groups: SEED.groups });
// look up one item's prompt (used by the director for the cast heritage setting)
const promptOf = (id, lang = 'en') => { const r = get('SELECT en, zh FROM prompt_items WHERE id=? AND enabled=1', String(id || '')); return r ? (lang === 'zh' ? r.zh : r.en) : ''; };

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
function clean(b, cur = {}) {
  const name = typeof b.name === 'object' && b.name ? b.name : cur.name || {};
  const nm = {}; for (const l of ['zh', 'en', 'ja', 'ko', 'ms', 'id', 'vi', 'th', 'es', 'fr']) { const v = str(name[l], 60); if (v) nm[l] = v; }
  const f = { cat: str(b.cat, 20) || cur.cat, grp: str(b.grp, 20) || cur.grp, name: nm, en: b.en !== undefined ? str(b.en, 600) : cur.en, zh: b.zh !== undefined ? str(b.zh, 400) : cur.zh };
  if (!CAT_IDS.has(f.cat) || !GROUP_KEYS.has(f.cat + '/' + f.grp)) return { error: 'invalid_group' };
  if (!nm.zh && !nm.en) return { error: 'name_required' };
  if (!f.en && !f.zh) return { error: 'prompt_required' };
  return { f };
}

// ---------- customer ----------
const customer = express.Router();
customer.use(requireUser);
customer.get('/', (req, res) => {
  res.set('Cache-Control', 'private, max-age=300');
  res.json({ ...meta(), items: all('SELECT * FROM prompt_items WHERE enabled=1 ORDER BY sort, id').map((r) => out(r)) });
});

// ---------- admin ----------
const admin = express.Router();
admin.use(requireAdmin);
admin.get('/', (req, res) => {
  const counts = all('SELECT cat, COUNT(*) n, SUM(enabled) on_ FROM prompt_items GROUP BY cat');
  res.json({ ...meta(), counts, items: all('SELECT * FROM prompt_items ORDER BY sort, id').map((r) => out(r, true)) });
});
admin.post('/', wrap(async (req, res) => {
  const { f, error } = clean(req.body || {}); if (error) return res.status(400).json({ error });
  const id = 'u-' + crypto.randomBytes(5).toString('hex');
  const sort = (get('SELECT MAX(sort) m FROM prompt_items WHERE cat=? AND grp=?', f.cat, f.grp)?.m || 0) + 1;
  run('INSERT INTO prompt_items(id,cat,grp,name,en,zh,sort,enabled,builtin,edited,created_at,updated_at) VALUES(?,?,?,?,?,?,?,1,0,1,?,?)', id, f.cat, f.grp, JSON.stringify(f.name), f.en, f.zh, sort, now(), now());
  audit(req, 'prompt.create', id, { cat: f.cat, grp: f.grp });
  res.json(out(get('SELECT * FROM prompt_items WHERE id=?', id), true));
}));
admin.put('/:id', wrap(async (req, res) => {
  const row = get('SELECT * FROM prompt_items WHERE id=?', req.params.id); if (!row) return res.status(404).json({ error: 'not_found' });
  const b = req.body || {};
  if (b.name !== undefined || b.en !== undefined || b.zh !== undefined || b.cat !== undefined || b.grp !== undefined) {
    const { f, error } = clean(b, { ...row, name: J(row.name, {}) }); if (error) return res.status(400).json({ error });
    run('UPDATE prompt_items SET cat=?, grp=?, name=?, en=?, zh=?, edited=1, updated_at=? WHERE id=?', f.cat, f.grp, JSON.stringify(f.name), f.en, f.zh, now(), row.id);
  }
  if (b.enabled !== undefined) run('UPDATE prompt_items SET enabled=?, updated_at=? WHERE id=?', b.enabled ? 1 : 0, now(), row.id);
  if (b.sort !== undefined && Number.isFinite(Number(b.sort))) run('UPDATE prompt_items SET sort=?, updated_at=? WHERE id=?', Math.round(Number(b.sort)), now(), row.id);
  audit(req, 'prompt.update', row.id, { enabled: b.enabled });
  res.json(out(get('SELECT * FROM prompt_items WHERE id=?', row.id), true));
}));
admin.post('/:id/reset', (req, res) => {
  const s = SEED_BY_ID.get(req.params.id); if (!s) return res.status(404).json({ error: 'not_found' });
  run('UPDATE prompt_items SET cat=?, grp=?, name=?, en=?, zh=?, sort=?, edited=0, updated_at=? WHERE id=?', s.cat, s.grp, JSON.stringify(s.name), s.en, s.zh, s.sort, now(), s.id);
  audit(req, 'prompt.reset', s.id); res.json(out(get('SELECT * FROM prompt_items WHERE id=?', s.id), true));
});
admin.delete('/:id', (req, res) => {
  const row = get('SELECT * FROM prompt_items WHERE id=?', req.params.id); if (!row) return res.status(404).json({ error: 'not_found' });
  if (row.builtin) return res.status(400).json({ error: 'builtin_hide_only' });
  run('DELETE FROM prompt_items WHERE id=?', row.id); audit(req, 'prompt.delete', row.id); res.json({ ok: true });
});
admin.post('/bulk', (req, res) => {
  const b = req.body || {}; const cat = str(b.cat, 20); const grp = str(b.grp, 20);
  if (!CAT_IDS.has(cat)) return res.status(400).json({ error: 'invalid_group' });
  const r = grp ? run('UPDATE prompt_items SET enabled=?, updated_at=? WHERE cat=? AND grp=?', b.enabled ? 1 : 0, now(), cat, grp)
    : run('UPDATE prompt_items SET enabled=?, updated_at=? WHERE cat=?', b.enabled ? 1 : 0, now(), cat);
  audit(req, 'prompt.bulk', cat + (grp ? '/' + grp : ''), { enabled: !!b.enabled }); res.json({ changed: r.changes });
});

module.exports = { customer, admin, promptOf, _internal: { seed, SEED } };
