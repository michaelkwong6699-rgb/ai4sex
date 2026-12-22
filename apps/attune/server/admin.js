// Admin backend API: upstreams, users/CRM, finance, announcements, gifts, settings, audit
const express = require('express');
const { all, get, run, now, J, balance, addCredits, setting, PRICING, resolutions } = require('./db');
const { requireAdmin, encrypt, audit, hashPass } = require('./auth');
const up = require('./engine/upstream');

const r = express.Router();
r.use(requireAdmin);
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => res.status(500).json({ error: String(e.message || e) }));

// ---------------- dashboard ----------------
r.get('/stats', (req, res) => {
  const d30 = now() - 30 * 864e5;
  const revenue = get("SELECT COALESCE(SUM(amount),0) v FROM orders WHERE status='confirmed' AND confirmed_at>?", d30).v;
  const cost = get('SELECT COALESCE(SUM(cost),0) v FROM upstream_calls WHERE created_at>?', d30).v;
  const days = all(`SELECT strftime('%Y-%m-%d', confirmed_at/1000, 'unixepoch') d, SUM(amount) v FROM orders WHERE status='confirmed' AND confirmed_at>? GROUP BY d ORDER BY d`, d30);
  const costDays = all(`SELECT strftime('%Y-%m-%d', created_at/1000, 'unixepoch') d, SUM(cost) v FROM upstream_calls WHERE created_at>? GROUP BY d ORDER BY d`, d30);
  res.json({
    users: get("SELECT COUNT(*) n FROM users WHERE role='customer'").n,
    new_users_7d: get("SELECT COUNT(*) n FROM users WHERE role='customer' AND created_at>?", now() - 7 * 864e5).n,
    active_7d: get("SELECT COUNT(*) n FROM users WHERE role='customer' AND last_seen>?", now() - 7 * 864e5).n,
    live_rooms: get("SELECT COUNT(*) n FROM rooms WHERE status='live'").n,
    rooms: get('SELECT COUNT(*) n FROM rooms').n,
    revenue_30d: revenue, upstream_cost_30d: cost, margin_30d: revenue - cost,
    pending_orders: get("SELECT COUNT(*) n FROM orders WHERE status IN ('pending','submitted')").n,
    by_lang: all("SELECT lang k, COUNT(*) n FROM users WHERE role='customer' GROUP BY lang ORDER BY n DESC"),
    by_region: all("SELECT COALESCE(NULLIF(region,''),'—') k, COUNT(*) n FROM users WHERE role='customer' GROUP BY k ORDER BY n DESC LIMIT 12"),
    by_source: all("SELECT COALESCE(NULLIF(source,''),'—') k, COUNT(*) n FROM users WHERE role='customer' GROUP BY k ORDER BY n DESC LIMIT 12"),
    spend_by_reason: all('SELECT reason k, -SUM(delta) n FROM ledger WHERE delta<0 AND created_at>? GROUP BY reason ORDER BY n DESC', d30),
    days, cost_days: costDays,
  });
});

// ---------------- upstreams ----------------
const upOut = (u) => ({ ...u, secret_enc: undefined, has_key: !!u.secret_enc, extra: J(u.extra, {}),
  stats: get('SELECT COUNT(*) calls, COALESCE(SUM(cost),0) cost, AVG(latency_ms) latency, SUM(ok) ok FROM upstream_calls WHERE upstream_id=? AND created_at>?', u.id, now() - 7 * 864e5) });
r.get('/upstreams', (req, res) => res.json(all('SELECT * FROM upstreams ORDER BY capability, priority, id').map(upOut)));
r.post('/upstreams', (req, res) => {
  const b = req.body || {};
  if (!up.CAPS.includes(b.capability)) return res.status(400).json({ error: 'bad_capability' });
  const key = String(b.api_key || '');
  const x = run('INSERT INTO upstreams(capability,adapter,name,base_url,model,extra,secret_enc,last4,priority,enabled,unit,unit_cost,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    b.capability, b.adapter || 'openai_compat', b.name || b.capability, b.base_url || '', b.model || '', JSON.stringify(b.extra || {}), encrypt(key), key.slice(-4),
    Number(b.priority) || 10, b.enabled === false ? 0 : 1, b.unit || (['video', 'talking', 'image', 'music', 'lora'].includes(b.capability) ? 'call' : 'k_chars'), Number(b.unit_cost) || 0, now());
  audit(req, 'upstream.create', x.lastInsertRowid, { name: b.name, capability: b.capability });
  res.json(upOut(get('SELECT * FROM upstreams WHERE id=?', Number(x.lastInsertRowid))));
});
r.put('/upstreams/:id', (req, res) => {
  const u = get('SELECT * FROM upstreams WHERE id=?', req.params.id); if (!u) return res.status(404).end();
  const b = { ...u, extra: J(u.extra, {}), ...req.body };
  run('UPDATE upstreams SET name=?,base_url=?,model=?,extra=?,priority=?,enabled=?,unit=?,unit_cost=? WHERE id=?',
    b.name, b.base_url, b.model, JSON.stringify(b.extra || {}), Number(b.priority) || 10, b.enabled ? 1 : 0, b.unit, Number(b.unit_cost) || 0, u.id);
  if (req.body.api_key) run('UPDATE upstreams SET secret_enc=?, last4=? WHERE id=?', encrypt(req.body.api_key), String(req.body.api_key).slice(-4), u.id);
  audit(req, 'upstream.update', u.id, { fields: Object.keys(req.body).map((k) => (k === 'api_key' ? 'api_key(rotated)' : k)) });
  res.json(upOut(get('SELECT * FROM upstreams WHERE id=?', u.id)));
});
r.delete('/upstreams/:id', (req, res) => { run('DELETE FROM upstreams WHERE id=?', req.params.id); audit(req, 'upstream.delete', req.params.id); res.json({ ok: true }); });
r.post('/upstreams/:id/test', wrap(async (req, res) => { const u = get('SELECT * FROM upstreams WHERE id=?', req.params.id); if (!u) return res.status(404).end(); res.json(await up.testUpstream(u)); }));

// ---------------- users / CRM ----------------
r.get('/users', (req, res) => {
  const q = '%' + String(req.query.q || '').slice(0, 100) + '%';
  const page = Math.max(0, Math.floor(Number(req.query.page) || 0));
  const rows = all(`SELECT id,email,name,role,status,lang,region,plan,tags,source,created_at,last_seen FROM users WHERE (email LIKE ? OR name LIKE ?) ORDER BY id DESC LIMIT 300 OFFSET ?`, q, q, page * 300);
  const ids = JSON.stringify(rows.map((u) => u.id)); // two totals for the whole page instead of three queries per user
  const credits = new Map(all('SELECT user_id, SUM(delta) bal, SUM(CASE WHEN delta<0 THEN -delta ELSE 0 END) spent FROM ledger WHERE user_id IN (SELECT value FROM json_each(?)) GROUP BY user_id', ids).map((x) => [x.user_id, x]));
  const orders = new Map(all("SELECT user_id, SUM(amount) v FROM orders WHERE status='confirmed' AND user_id IN (SELECT value FROM json_each(?)) GROUP BY user_id", ids).map((x) => [x.user_id, x.v]));
  res.json(rows.map((u) => {
    const { bal = 0, spent = 0 } = credits.get(u.id) || {}; const paid = orders.get(u.id) || 0;
    const inactiveDays = (now() - (u.last_seen || u.created_at)) / 864e5;
    const segment = paid >= 100 ? 'vip' : inactiveDays > 30 ? 'dormant' : inactiveDays > 14 && paid > 0 ? 'at_risk' : now() - u.created_at < 7 * 864e5 ? 'new' : 'active';
    return { ...u, tags: J(u.tags, []), balance: bal, spent, paid, segment };
  }));
});
r.get('/users/:id', (req, res) => {
  const u = get('SELECT id,email,name,role,status,lang,region,plan,tags,source,created_at,last_seen FROM users WHERE id=?', req.params.id); if (!u) return res.status(404).end();
  res.json({ ...u, tags: J(u.tags, []), balance: balance(u.id),
    orders: all('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 50', u.id),
    ledger: all('SELECT * FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 50', u.id),
    rooms: all('SELECT id,name,status,created_at FROM rooms WHERE user_id=?', u.id),
    characters: get('SELECT COUNT(*) n FROM characters WHERE user_id=?', u.id).n,
    notes: all('SELECT n.*, a.name author FROM crm_notes n LEFT JOIN users a ON a.id=n.author_id WHERE n.user_id=? ORDER BY n.id DESC', u.id) });
});
r.put('/users/:id', (req, res) => {
  const u = get('SELECT * FROM users WHERE id=?', req.params.id); if (!u) return res.status(404).end();
  const b = req.body || {};
  if (u.id === req.user.id && (b.status && b.status !== 'active' || b.role && b.role !== 'admin')) return res.status(400).json({ error: 'cannot_change_self' });
  // validate everything before changing anything
  if ((b.status != null && !['active', 'frozen', 'banned'].includes(b.status)) || (b.role != null && !['customer', 'admin'].includes(b.role))
    || (b.tags != null && (!Array.isArray(b.tags) || b.tags.length > 30 || b.tags.some((x) => typeof x !== 'string' || x.length > 40)))
    || (b.password && (typeof b.password !== 'string' || b.password.length < 8 || b.password.length > 200))) return res.status(400).json({ error: 'invalid_input' });
  run('UPDATE users SET status=?, role=?, plan=?, region=?, tags=?, name=? WHERE id=?', b.status ?? u.status, b.role ?? u.role, String(b.plan ?? u.plan).slice(0, 30), String(b.region ?? u.region ?? '').slice(0, 60),
    JSON.stringify(b.tags ?? J(u.tags, [])), String(b.name ?? u.name ?? '').slice(0, 60), u.id);
  if (b.password) { run('UPDATE users SET pass=? WHERE id=?', hashPass(String(b.password)), u.id); if (u.id !== req.user.id) run('DELETE FROM sessions WHERE user_id=?', u.id); }
  if (b.status && b.status !== 'active') {
    run('DELETE FROM sessions WHERE user_id=?', u.id);
    const { getRoom } = require('./engine/room');
    for (const x of all("SELECT id FROM rooms WHERE user_id=? AND status='live'", u.id)) getRoom(x.id).stop('account_' + b.status);
  }
  audit(req, 'user.update', u.id, { ...b, password: b.password ? '***' : undefined });
  res.json({ ok: true });
});
r.post('/users/:id/credits', (req, res) => {
  const delta = Math.round(Number(req.body.delta));
  if (!delta || !req.body.reason) return res.status(400).json({ error: 'delta_and_reason_required' });
  if (Math.abs(delta) > 10_000_000) return res.status(400).json({ error: 'invalid_input' });
  if (!get('SELECT id FROM users WHERE id=?', Number(req.params.id))) return res.status(404).json({ error: 'not_found' });
  addCredits(Number(req.params.id), delta, 'admin_adjust', String(req.body.reason).slice(0, 200));
  audit(req, 'credits.adjust', req.params.id, { delta, reason: req.body.reason });
  res.json({ ok: true, balance: balance(Number(req.params.id)) });
});
r.post('/users/:id/notes', (req, res) => {
  if (!get('SELECT id FROM users WHERE id=?', Number(req.params.id))) return res.status(404).json({ error: 'not_found' });
  const c = String(req.body.content || '').trim(); if (!c) return res.status(400).json({ error: 'invalid_input' });
  run('INSERT INTO crm_notes(user_id,author_id,content,created_at) VALUES(?,?,?,?)', Number(req.params.id), req.user.id, c.slice(0, 2000), now());
  audit(req, 'crm.note', req.params.id); res.json({ ok: true });
});

// ---------------- finance ----------------
r.get('/orders', (req, res) => {
  const st = req.query.status;
  res.json(all(`SELECT o.*, u.email, u.name FROM orders o JOIN users u ON u.id=o.user_id ${st ? 'WHERE o.status=?' : ''} ORDER BY o.id DESC LIMIT 300`, ...(st ? [st] : [])));
});
r.post('/orders/:id/confirm', (req, res) => {
  const o = get('SELECT * FROM orders WHERE id=?', req.params.id);
  if (!o || !['pending', 'submitted'].includes(o.status)) return res.status(400).json({ error: 'invalid_state' });
  const received = req.body.received != null ? Number(req.body.received) : o.amount;
  if (!(received > 0) || received > o.amount * 100) return res.status(400).json({ error: 'invalid_input' });
  const credits = Math.floor(received / o.amount * o.credits);
  run("UPDATE orders SET status='confirmed', confirmed_at=?, amount=?, credits=?, note=? WHERE id=?", now(), received, credits, String(req.body.note || ''), o.id);
  addCredits(o.user_id, credits, 'topup', 'order:' + o.id, 'order:' + o.id);
  audit(req, 'order.confirm', o.id, { received, credits, tx: o.tx_hash });
  res.json({ ok: true });
});
r.post('/orders/:id/reject', (req, res) => { run("UPDATE orders SET status='rejected', note=? WHERE id=? AND status IN ('pending','submitted')", String(req.body.note || ''), req.params.id); audit(req, 'order.reject', req.params.id, req.body); res.json({ ok: true }); });
r.get('/ledger', (req, res) => res.json(all('SELECT l.*, u.email FROM ledger l JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 500')));
r.get('/finance/report', (req, res) => {
  const from = Number(req.query.from) || now() - 30 * 864e5;
  res.json({
    revenue: get("SELECT COALESCE(SUM(amount),0) v, COUNT(*) n FROM orders WHERE status='confirmed' AND confirmed_at>?", from),
    by_chain: all("SELECT chain k, SUM(amount) v, COUNT(*) n FROM orders WHERE status='confirmed' AND confirmed_at>? GROUP BY chain", from),
    cost_by_upstream: all('SELECT u.name k, u.capability cap, SUM(c.cost) v, COUNT(*) n FROM upstream_calls c JOIN upstreams u ON u.id=c.upstream_id WHERE c.created_at>? GROUP BY c.upstream_id ORDER BY v DESC', from),
    credits_sold: get("SELECT COALESCE(SUM(delta),0) v FROM ledger WHERE reason='topup' AND created_at>?", from).v,
    credits_used: -get('SELECT COALESCE(SUM(delta),0) v FROM ledger WHERE delta<0 AND created_at>?', from).v,
    top_customers: all("SELECT u.email k, SUM(o.amount) v FROM orders o JOIN users u ON u.id=o.user_id WHERE o.status='confirmed' AND o.confirmed_at>? GROUP BY o.user_id ORDER BY v DESC LIMIT 10", from),
  });
});
r.get('/finance/export.csv', (req, res) => {
  const rows = all("SELECT o.id, u.email, o.amount, o.credits, o.chain, o.tx_hash, o.status, datetime(o.created_at/1000,'unixepoch') created, datetime(o.confirmed_at/1000,'unixepoch') confirmed FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.id DESC");
  const cols = ['id', 'email', 'amount', 'credits', 'chain', 'tx_hash', 'status', 'created', 'confirmed'];
  res.type('text/csv').attachment('orders.csv').send('﻿' + [cols.join(','), ...rows.map((x) => cols.map((c) => `"${String(x[c] ?? '').replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`).join(','))].join('\n'));
});

// ---------------- announcements ----------------
r.get('/announcements', (req, res) => res.json(all('SELECT a.*, (SELECT COUNT(*) FROM ann_reads r WHERE r.ann_id=a.id) reads FROM announcements a ORDER BY id DESC').map((a) => ({ ...a, i18n: J(a.i18n, {}), target: J(a.target, {}) }))));
r.post('/announcements', (req, res) => {
  const b = req.body || {};
  const x = run('INSERT INTO announcements(type,i18n,target,pinned,publish_at,expire_at,created_at) VALUES(?,?,?,?,?,?,?)', b.type || 'notice', JSON.stringify(b.i18n || {}), JSON.stringify(b.target || {}), b.pinned ? 1 : 0, b.publish_at || now(), b.expire_at || null, now());
  audit(req, 'announcement.create', x.lastInsertRowid, { type: b.type });
  res.json({ ok: true });
});
r.put('/announcements/:id', (req, res) => {
  const b = req.body || {};
  const cur = get('SELECT * FROM announcements WHERE id=?', req.params.id); if (!cur) return res.status(404).json({ error: 'not_found' });
  if (!b.type) b.type = cur.type;
  run('UPDATE announcements SET type=?, i18n=?, target=?, pinned=?, publish_at=?, expire_at=? WHERE id=?', b.type, JSON.stringify(b.i18n || {}), JSON.stringify(b.target || {}), b.pinned ? 1 : 0, b.publish_at || null, b.expire_at || null, req.params.id);
  audit(req, 'announcement.update', req.params.id); res.json({ ok: true });
});
r.delete('/announcements/:id', (req, res) => { run('DELETE FROM announcements WHERE id=?', req.params.id); audit(req, 'announcement.delete', req.params.id); res.json({ ok: true }); });

// ---------------- pricing & model catalogue ----------------
r.get('/pricing', (req, res) => res.json({
  items: PRICING.map((x) => ({ ...x, value: setting(x.key) })), resolutions: resolutions(),
  models: all('SELECT m.*, u.name upstream_name, u.capability upstream_cap FROM models m LEFT JOIN upstreams u ON u.id=m.upstream_id ORDER BY m.kind, m.sort, m.id'),
  upstreams: all('SELECT id,name,capability,model FROM upstreams ORDER BY capability, priority'),
}));
r.put('/pricing', (req, res) => {
  const keys = new Set(PRICING.map((x) => x.key));
  if (Array.isArray(req.body.resolutions)) {
    const list = resolutions().map((r) => { const x = req.body.resolutions.find((y) => y.id === r.id) || r; return { id: r.id, on: x.on === undefined ? r.on : x.on ? 1 : 0, mult: Math.max(1, Number(x.mult) || r.mult) }; });
    if (!list.some((r) => r.on)) return res.status(400).json({ error: 'resolution_required' });
    run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', 'resolutions', JSON.stringify(list));
  }
  const mb = req.body?.upload_max_mb; if (mb !== undefined && !(Number(mb) >= 1 && Number(mb) <= 2048)) return res.status(400).json({ error: 'invalid_upload_limit' });
  const ai = req.body?.asset_max_images, am = req.body?.asset_upload_max_mb;
  if ((ai !== undefined && !(Number(ai) >= 1 && Number(ai) <= 14)) || (am !== undefined && !(Number(am) >= 1 && Number(am) <= 500))) return res.status(400).json({ error: 'invalid_upload_limit' });
  for (const [k, v] of Object.entries(req.body || {})) if (keys.has(k) && Number(v) >= 0) run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, String(Number(v)));
  audit(req, 'pricing.update', '', req.body); res.json({ ok: true });
});
// kind: text (director writing), video (shots), image (actor / set assistant sheets). prompt_style / prompt_guide: how prompts are rewritten for a video model
const PSTYLES = require('./engine/promptGuides').STYLES;
const modelFields = (b) => [['text', 'video', 'image'].includes(b.kind) ? b.kind : 'video', String(b.name || '').slice(0, 60), b.upstream_id ? Number(b.upstream_id) : null, String(b.model || '').slice(0, 120),
  Math.max(0, Number(b.max_sec) || 0), Math.max(0, Number(b.credits) || 0), b.enabled ? 1 : 0, Number(b.sort) || 0, String(b.note || '').slice(0, 200),
  PSTYLES.includes(b.prompt_style) ? b.prompt_style : 'generic', String(b.prompt_guide || '').slice(0, 4000)];
r.post('/models', (req, res) => { run('INSERT INTO models(kind,name,upstream_id,model,max_sec,credits,enabled,sort,note,prompt_style,prompt_guide,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', ...modelFields(req.body), now()); audit(req, 'model.create', req.body.name, req.body); res.json({ ok: true }); });
r.put('/models/:id', (req, res) => { run('UPDATE models SET kind=?,name=?,upstream_id=?,model=?,max_sec=?,credits=?,enabled=?,sort=?,note=?,prompt_style=?,prompt_guide=? WHERE id=?', ...modelFields(req.body), req.params.id); audit(req, 'model.update', req.params.id, req.body); res.json({ ok: true }); });
r.get('/prompt-guides', (req, res) => res.json(Object.fromEntries(Object.entries(require('./engine/promptGuides').GUIDES).map(([k, v]) => [k, { label: v.label, guide: v.guide }]))));
r.delete('/models/:id', (req, res) => { run('DELETE FROM models WHERE id=?', req.params.id); audit(req, 'model.delete', req.params.id); res.json({ ok: true }); });

// ---------------- gifts / settings / audit ----------------
r.get('/gifts', (req, res) => res.json(all('SELECT * FROM gifts ORDER BY sort, id')));
const giftOk = (b) => typeof b?.name === 'string' && b.name.trim() && b.name.length <= 40;
r.post('/gifts', (req, res) => { if (!giftOk(req.body)) return res.status(400).json({ error: 'invalid' }); run('INSERT INTO gifts(name,emoji,credits,sort) VALUES(?,?,?,?)', req.body.name, req.body.emoji || '🎁', Number(req.body.credits) || 1, Number(req.body.sort) || 0); audit(req, 'gift.create', req.body.name); res.json({ ok: true }); });
r.put('/gifts/:id', (req, res) => { if (!giftOk(req.body)) return res.status(400).json({ error: 'invalid' }); run('UPDATE gifts SET name=?, emoji=?, credits=?, sort=? WHERE id=?', req.body.name, req.body.emoji, Number(req.body.credits) || 1, Number(req.body.sort) || 0, req.params.id); audit(req, 'gift.update', req.params.id, req.body); res.json({ ok: true }); });
r.delete('/gifts/:id', (req, res) => { run('DELETE FROM gifts WHERE id=?', req.params.id); audit(req, 'gift.delete', req.params.id); res.json({ ok: true }); });
r.get('/settings', (req, res) => res.json(Object.fromEntries(all('SELECT key,value FROM settings').map((s) => [s.key, s.value]))));
r.put('/settings', (req, res) => {
  for (const [k, v] of Object.entries(req.body || {})) run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, typeof v === 'string' ? v : JSON.stringify(v));
  audit(req, 'settings.update', '', Object.keys(req.body || {}));
  res.json({ ok: true });
});
r.get('/audit', (req, res) => res.json(all('SELECT a.*, u.email actor FROM audit a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 500')));

module.exports = r;
