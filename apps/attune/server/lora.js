// LoRA 技能 — LoRA skills for image editing and video, run on fal.ai's hosted endpoints.
// None of the other upstreams (Seedream, Seedance, MiniMax official API, GPT Image, Grok) accept LoRAs, so this needs one
// upstream with capability "lora" (fal.ai, base URL https://queue.fal.run, "Authorization: Key …").
// The default list (server/data/lora-skills.json) holds the 25 most-downloaded LoRAs on Hugging Face (30-day downloads, 2026-11-21)
// after filtering: Apache-2.0 / MIT licence, not sexual, not face swap, not speed-only, runnable on a fal.ai endpoint.
// Admins can switch skills on/off, reorder, price them and add their own LoRA (Hugging Face .safetensors URL).
const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db, all, get, run, now, J, setting, settingNum, balance, addCredits, spend, DATA_DIR } = require('./db');
const { requireUser, requireAdmin, audit, decrypt } = require('./auth');
const U = require('./uploads');

const UP = path.join(DATA_DIR, 'uploads');
const SEED = J(fs.readFileSync(path.join(__dirname, 'data', 'lora-skills.json'), 'utf8'), { skills: [], endpoints: {}, groups: {} });
const N = (zh, en, ja, ko) => ({ zh, en, ja, ko });
const ENDPOINTS = {
  'fal-ai/qwen-image-edit-2511/lora': { kind: 'image', label: 'Qwen Image Edit 2511 + LoRA', max_loras: 3, images: 'image_urls', max_images: 3 },
  'fal-ai/qwen-image-edit-2509-lora': { kind: 'image', label: 'Qwen Image Edit 2509 + LoRA', max_loras: 3, images: 'image_urls', max_images: 3 },
  // fal.ai defaults H3 to 2K ($0.1625/s); 768P ($0.075/s) is enough for 9:16 short drama — set explicitly
  'minimax/h3/image-to-video/lora': { kind: 'video', label: 'MiniMax H3 video + LoRA', max_loras: 3, images: 'image_url', max_images: 1, extra: { resolution: '768P', duration: 5 }, durations: [5], dur: (s) => ({ duration: s }), cost: 'h3' },
  'fal-ai/wan/v2.2-a14b/image-to-video/lora': { kind: 'video', label: 'Wan 2.2 image-to-video + LoRA', max_loras: 3, images: 'image_url', max_images: 1, transformer: true, extra: { num_frames: 81, frames_per_second: 16 }, durations: [5, 10], dur: (s) => ({ num_frames: Math.min(161, s * 16 + 1), frames_per_second: 16 }), cost: 'wan' },
  // text-only bases, added for user LoRAs (all tagged "commercial use" on fal.ai)
  'fal-ai/qwen-image': { kind: 'image', label: 'Qwen-Image text-to-image + LoRA', max_loras: 3, images: null, max_images: 0, extra: { image_size: 'portrait_16_9' } },
  'fal-ai/lora': { kind: 'image', label: 'SDXL 1.0 + LoRA', max_loras: 3, images: null, max_images: 0, extra: { model_name: 'stabilityai/stable-diffusion-xl-base-1.0', image_size: 'portrait_16_9' } },
  'fal-ai/wan/v2.2-a14b/text-to-video/lora': { kind: 'video', label: 'Wan 2.2 text-to-video + LoRA', max_loras: 3, images: null, max_images: 0, transformer: true, extra: { aspect_ratio: '9:16', resolution: '720p', num_frames: 81, frames_per_second: 16 }, durations: [5, 10], dur: (s) => ({ num_frames: Math.min(161, s * 16 + 1), frames_per_second: 16 }), cost: 'wan' },
};
// base models a LoRA can be trained for → the fal.ai endpoint that runs it. hf = Hugging Face base_model ids, civ = Civitai baseModel names
const BASES = [
  { id: 'qwen-edit-2511', endpoint: 'fal-ai/qwen-image-edit-2511/lora', hf: /^Qwen\/Qwen-Image-Edit-2511$/i, civ: null, label: N('Qwen 图像编辑 2511', 'Qwen Image Edit 2511', 'Qwen 画像編集 2511', 'Qwen 이미지 편집 2511') },
  { id: 'qwen-edit-2509', endpoint: 'fal-ai/qwen-image-edit-2509-lora', hf: /^Qwen\/Qwen-Image-Edit-2509$/i, civ: null, label: N('Qwen 图像编辑 2509', 'Qwen Image Edit 2509', 'Qwen 画像編集 2509', 'Qwen 이미지 편집 2509') },
  { id: 'qwen-image', endpoint: 'fal-ai/qwen-image', hf: /^Qwen\/Qwen-Image$/i, civ: /^Qwen$/i, label: N('Qwen-Image 文生图', 'Qwen-Image text-to-image', 'Qwen-Image テキスト→画像', 'Qwen-Image 텍스트→이미지') },
  { id: 'sdxl', endpoint: 'fal-ai/lora', hf: /^stabilityai\/stable-diffusion-xl-base-1\.0$/i, civ: /^SDXL 1\.0$/i, label: N('SDXL 1.0 文生图', 'SDXL 1.0 text-to-image', 'SDXL 1.0 テキスト→画像', 'SDXL 1.0 텍스트→이미지') },
  { id: 'h3', endpoint: 'minimax/h3/image-to-video/lora', hf: /minimax.*h3/i, civ: /minimax[\s_-]*h3/i, label: N('MiniMax H3 图生视频', 'MiniMax H3 image-to-video', 'MiniMax H3 画像→動画', 'MiniMax H3 이미지→영상') },
  { id: 'wan22-i2v', endpoint: 'fal-ai/wan/v2.2-a14b/image-to-video/lora', hf: /^Wan-AI\/Wan2\.2-I2V-A14B/i, civ: /^Wan Video 2\.2 I2V-A14B$/i, label: N('Wan 2.2 图生视频', 'Wan 2.2 image-to-video', 'Wan 2.2 画像→動画', 'Wan 2.2 이미지→영상') },
  { id: 'wan22-t2v', endpoint: 'fal-ai/wan/v2.2-a14b/text-to-video/lora', hf: /^Wan-AI\/Wan2\.2-T2V-A14B/i, civ: /^Wan Video 2\.2 T2V-A14B$/i, label: N('Wan 2.2 文生视频', 'Wan 2.2 text-to-video', 'Wan 2.2 テキスト→動画', 'Wan 2.2 텍스트→영상') },
];
const baseOfEndpoint = (ep) => (BASES.find((b) => b.endpoint === ep) || {}).id || '';
// ---------- cost-based video pricing ----------
// fal.ai list prices (USD per second of video, checked 2026-11-23); admins can override them in the LoRA page
const FAL_PRICES = { wan: 0.1, h3_480P: 0.0625, h3_768P: 0.075, h3_2K: 0.1625, h3_4K: 0.2 };
const falPrices = () => ({ ...FAL_PRICES, ...J(setting('lora_fal_prices'), {}) });
const durationsOf = (endpoint) => (ENDPOINTS[endpoint] || {}).durations || [];
const pickSeconds = (endpoint, s) => { const ds = durationsOf(endpoint); return ds.includes(Number(s)) ? Number(s) : ds[0] || 0; };
function costUsd(endpoint, seconds) {
  const ep = ENDPOINTS[endpoint] || {}; const P = falPrices(); const sec = pickSeconds(endpoint, seconds);
  if (ep.cost === 'wan') return (Math.min(161, sec * 16 + 1) / 16) * Number(P.wan || 0);
  if (ep.cost === 'h3') return sec * Number(P['h3_' + (ep.extra?.resolution || '768P')] || 0);
  return 0;
}
// is this run priced from the fal.ai cost? user-added video LoRAs: when mode = cost; built-in video skills: also needs lora_cost_builtin
const costPriced = (endpoint, userLora) => (ENDPOINTS[endpoint] || {}).kind === 'video' && !!(ENDPOINTS[endpoint] || {}).cost && setting('lora_video_price_mode') !== 'fixed' && (userLora || setting('lora_cost_builtin') === '1');
const costCredits = (endpoint, seconds) => Math.max(1, Math.ceil(costUsd(endpoint, seconds) * settingNum('credits_per_usd') * (Number(setting('lora_cost_multiplier')) || 1) - 1e-9));
// prices for every length the endpoint offers: { 5: 31, 10: 61 } plus the fal.ai cost for the breakdown
function priceTable(endpoint, userLora, fixed) {
  const ds = durationsOf(endpoint);
  if (!costPriced(endpoint, userLora)) return { pricing: 'fixed', durations: ds, prices: Object.fromEntries((ds.length ? ds : [0]).map((d) => [d, fixed])) };
  return { pricing: 'cost', durations: ds, multiplier: Number(setting('lora_cost_multiplier')) || 1,
    prices: Object.fromEntries(ds.map((d) => [d, costCredits(endpoint, d)])), cost_usd: Object.fromEntries(ds.map((d) => [d, Math.round(costUsd(endpoint, d) * 10000) / 10000])) };
}
// labels for the fixed prompt choices some skills offer (camera angle, camera move)
const OPTION_LABELS = {
  azimuth: N('方向', 'Direction', '方向', '방향'), elevation: N('高度', 'Height', '高さ', '높이'), distance: N('景别', 'Shot size', 'ショットサイズ', '샷 크기'), move: N('运镜', 'Camera move', 'カメラワーク', '카메라 무빙'),
  'front view': N('正面', 'Front', '正面', '정면'), 'right side view': N('右侧', 'Right side', '右側', '오른쪽'), 'back view': N('背面', 'Back', '背面', '뒷면'), 'left side view': N('左侧', 'Left side', '左側', '왼쪽'),
  'eye-level shot': N('平视', 'Eye level', '目線', '눈높이'), 'high-angle shot': N('俯拍', 'High angle', 'ハイアングル', '하이 앵글'), 'low-angle shot': N('仰拍', 'Low angle', 'ローアングル', '로우 앵글'),
  'close-up': N('特写', 'Close-up', 'クローズアップ', '클로즈업'), 'medium shot': N('中景', 'Medium shot', 'ミディアム', '미디엄 샷'), 'wide shot': N('远景', 'Wide shot', 'ロング', '와이드 샷'),
  'slow push-in': N('缓慢推近', 'Slow push-in', 'ゆっくりプッシュイン', '천천히 푸시인'), 'pull-back': N('拉远', 'Pull back', 'プルバック', '풀백'), 'handheld tracking shot': N('手持跟拍', 'Handheld tracking', '手持ち追従', '핸드헬드 트래킹'),
  'slow orbit': N('缓慢环绕', 'Slow orbit', 'ゆっくり周回', '천천히 오빗'), 'aerial drone shot': N('航拍', 'Aerial drone', '空撮', '드론 항공'), 'crane reveal': N('升降揭示', 'Crane reveal', 'クレーン', '크레인 리빌'),
  'push-in then pull-back': N('先推后拉', 'Push in, then pull back', 'イン→アウト', '푸시인 후 풀백'),
};

db.exec(`CREATE TABLE IF NOT EXISTS lora_skills (id TEXT PRIMARY KEY, def TEXT, enabled INTEGER DEFAULT 1, sort INTEGER DEFAULT 0, credits INTEGER, custom INTEGER DEFAULT 0, updated_at INTEGER)`);
for (const [k, v] of [['lora_image_credits', String(SEED.default_credits?.image ?? 8)], ['lora_video_credits', '80'], ['lora_video_price_mode', 'cost'], ['lora_cost_multiplier', '3'], ['lora_cost_builtin', '0'], ['lora_fal_prices', '{}']]) run('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)', k, v);
SEED.skills.forEach((s) => run('INSERT OR IGNORE INTO lora_skills(id,def,enabled,sort,credits,custom,updated_at) VALUES(?,?,1,?,NULL,0,?)', s.id, JSON.stringify(s), s.rank || 99, now()));

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => { const st = typeof e.code === 'number' ? e.code : e.status || 500; if (st >= 500) console.error(e); res.status(st).json({ error: String(e.message || e) }); });
const pub = () => String(setting('public_url') || '').replace(/\/$/, '');
const err = (code, msg) => Object.assign(new Error(msg), { code });
const upstream = () => get("SELECT * FROM upstreams WHERE capability='lora' AND enabled=1 ORDER BY priority, id LIMIT 1");
const priceOf = (row, def) => (row.credits != null ? Number(row.credits) : def.category === 'video' ? settingNum('lora_video_credits') : settingNum('lora_image_credits'));
const skillOut = (row, admin) => {
  const d = J(row.def, {});
  const o = { id: row.id, rank: d.rank || null, downloads_30d: d.downloads_30d || null, category: d.category, group: d.group || {}, name: d.name || {}, desc: d.desc || {},
    inputs: d.inputs || [], text_hint: d.text_hint || null, text_required: !!d.text_required, options: d.options || null, price: priceOf(row, d),
    license: d.license || '', attribution: d.attribution || null, repo_url: d.repo_url || '', model: (ENDPOINTS[d.endpoint] || {}).label || d.endpoint, base: baseOfEndpoint(d.endpoint), custom: !!row.custom };
  const pt = priceTable(d.endpoint, false, o.price); Object.assign(o, pt); if (pt.pricing === 'cost') o.price = pt.prices[pt.durations[0]];
  if (admin) Object.assign(o, { enabled: !!row.enabled, sort: row.sort, credits: row.credits, def: d });
  return o;
};

// ---------- fal.ai queue ----------
const falHeaders = (u) => {
  const key = decrypt(u.secret_enc); const x = J(u.extra, {});
  const h = { 'Content-Type': 'application/json' };
  if (key) { const scheme = x.auth_scheme ?? 'Key'; h[x.auth_header || 'Authorization'] = scheme ? `${scheme} ${key}` : key; }
  return h;
};
const logCall = (u, userId, ok, ms) => {
  run('INSERT INTO upstream_calls(upstream_id,user_id,capability,units,cost,latency_ms,ok,created_at) VALUES(?,?,?,?,?,?,?,?)', u.id, userId || null, 'lora', ok ? 1 : 0, ok ? u.unit_cost || 0 : 0, ms, ok ? 1 : 0, now());
  run('UPDATE upstreams SET health=?, last_latency=? WHERE id=?', ok ? 'ok' : 'error', ms, u.id);
};
// request body for each endpoint family
function buildInput(d, { prompt, images, seconds }) {
  const ep = ENDPOINTS[d.endpoint] || { kind: d.category, images: 'image_urls' };
  const loras = (d.loras || []).map((l) => ({ path: l.path, scale: Number(l.scale) || 1, ...(ep.transformer && l.transformer ? { transformer: l.transformer } : {}) }));
  if (d.companion?.path) loras.push({ path: d.companion.path, scale: Number(d.companion.scale) || 0.3 });
  const body = { ...(ep.extra || {}), ...(ep.dur && seconds ? ep.dur(seconds) : {}), prompt, loras: loras.slice(0, ep.max_loras || 3) };
  if (ep.images === 'image_urls') body.image_urls = images;
  else if (ep.images === 'image_url' && images[0]) body.image_url = images[0];
  return body;
}
async function falSubmit(u, endpoint, body, userId) {
  const t0 = Date.now();
  const res = await fetch(`${String(u.base_url || 'https://queue.fal.run').replace(/\/+$/, '')}/${endpoint}`, { method: 'POST', headers: falHeaders(u), body: JSON.stringify(body), signal: AbortSignal.timeout(120000) });
  const data = await res.json().catch(() => ({}));
  logCall(u, userId, res.ok, Date.now() - t0);
  if (!res.ok || !data.request_id) throw new Error('submit failed: ' + JSON.stringify(data).slice(0, 240));
  return { upstream_id: u.id, request_id: data.request_id, status_url: data.status_url, response_url: data.response_url };
}
// fal returns status_url / response_url with the submit; build them when missing (app id = first two path parts)
const falUrls = (u, endpoint, id) => { const app = endpoint.split('/').slice(0, 2).join('/'); const b = String(u.base_url || 'https://queue.fal.run').replace(/\/+$/, ''); return { status_url: `${b}/${app}/requests/${id}/status`, response_url: `${b}/${app}/requests/${id}` }; };
async function falPoll(j) {
  const u = get('SELECT * FROM upstreams WHERE id=?', j.upstream_id); if (!u) return { status: 'failed', error: 'upstream removed' };
  const urls = j.status_url ? j : { ...j, ...falUrls(u, j.endpoint, j.request_id) };
  const st = await fetch(urls.status_url, { headers: falHeaders(u), signal: AbortSignal.timeout(60000) });
  const s = await st.json().catch(() => ({}));
  const status = String(s.status || '').toUpperCase();
  if (status !== 'COMPLETED') return st.ok ? { status: 'running' } : { status: st.status >= 400 && st.status < 500 && st.status !== 429 ? 'failed' : 'running', error: JSON.stringify(s).slice(0, 200) };
  const rr = await fetch(urls.response_url, { headers: falHeaders(u), signal: AbortSignal.timeout(60000) });
  const out = await rr.json().catch(() => ({}));
  if (!rr.ok) return { status: 'failed', error: JSON.stringify(out.detail || out).slice(0, 300) };
  const url = out.images?.[0]?.url || out.image?.url || out.video?.url || out.videos?.[0]?.url;
  return url ? { status: 'ready', url } : { status: 'failed', error: 'no output in result: ' + JSON.stringify(out).slice(0, 200) };
}

// ---------- prompt ----------
function buildPrompt(d, text, opts = {}) {
  let p = String(d.prompt_template || '{text}');
  const val = String(text || '').trim() || d.text_default || '';
  for (const [k, list] of Object.entries(d.options || {})) {
    const v = list.includes(opts[k]) ? opts[k] : list[0];
    p = p.split(`{${k}}`).join(v);
  }
  p = p.split('{text}').join(val);
  return p.replace(/\s+,/g, ',').replace(/,\s*,/g, ',').replace(/[,:]\s*$/, '').replace(/\s{2,}/g, ' ').trim();
}

// ---------- customer API (/api/lora) ----------
const r = express.Router();
r.use(requireUser);
r.get('/skills', (req, res) => res.json({ available: !!upstream(), groups: SEED.groups || {}, option_labels: OPTION_LABELS,
  skills: all('SELECT * FROM lora_skills WHERE enabled=1 ORDER BY sort, id').map((x) => skillOut(x))
    .concat(setting('lora_user_enabled') === '1' ? all("SELECT * FROM lora_user WHERE status='approved' AND (user_id=? OR public=1) ORDER BY created_at DESC", req.user.id).map((x) => ({ ...ulSkillOut(x), mine: x.user_id === req.user.id })) : []),
  bases: BASES.map((b) => ({ id: b.id, label: b.label, category: ENDPOINTS[b.endpoint].kind })) }));
const upload = multer({
  storage: multer.diskStorage({ destination: UP, filename: (q, f, cb) => cb(null, crypto.randomBytes(10).toString('hex') + path.extname(f.originalname).toLowerCase().slice(0, 6)) }),
  limits: { fileSize: 2048 * 1024 * 1024, files: 3 },
  fileFilter: (q, f, cb) => (/\.(jpe?g|png|webp)$/i.test(f.originalname) && /^image\/(jpeg|png|webp)$/.test(f.mimetype) ? cb(null, true) : cb(Object.assign(new Error('file_type'), { status: 400 }))),
});
r.post('/run', U.guard(upload.array('images', 3)), wrap(async (req, res) => {
  const files = req.files || []; const drop = () => files.forEach((f) => fs.rmSync(f.path, { force: true }));
  try {
    const sid = String(req.body.skill_id || '');
    const ul = sid.startsWith('ul-') && setting('lora_user_enabled') === '1' ? usableUl(sid, req.user.id) : null;
    const row = ul ? { id: ul.id, credits: userPrice(ul.endpoint) } : get('SELECT * FROM lora_skills WHERE id=? AND enabled=1', sid);
    if (!row) throw err(404, 'not_found');
    const d = ul ? ulDef(ul) : J(row.def, {});
    if (ul) d.loras = d.loras.map((l) => ({ ...l, path: withToken(l.path) }));
    const u = upstream(); if (!u) throw err(400, 'no_lora_upstream');
    const need = (d.inputs || []).length;
    if (files.length !== need) throw err(400, need ? 'images_required' : 'invalid');
    if (files.length && !pub()) throw err(400, 'public_url_required');
    const text = String(req.body.text || '').slice(0, 1500);
    if (d.text_required && !text.trim()) throw err(400, 'text_required');
    let opts = {}; try { opts = JSON.parse(req.body.options || '{}') || {}; } catch { /* ignore */ }
    const prompt = buildPrompt(d, text, opts);
    const seconds = pickSeconds(d.endpoint, req.body.seconds);
    const cost = costPriced(d.endpoint, !!ul) ? costCredits(d.endpoint, seconds) : priceOf(row, d);
    if (cost && balance(req.user.id) < cost) throw err(402, 'insufficient_credits');
    const kind = d.category === 'video' ? 'lora_video' : 'lora_image';
    const title = `${(d.name || {}).zh || (d.name || {}).en || row.id}${text ? ' · ' + text.slice(0, 60) : ''}`;
    const x = run('INSERT INTO jobs(user_id,kind,title,params,status,cost,created_at) VALUES(?,?,?,?,?,?,?)', req.user.id, kind, title.slice(0, 120),
      JSON.stringify({ skill_id: row.id, skill: d.name, text, options: opts, prompt, inputs: files.map((f) => f.filename), seconds: seconds || undefined, cost_usd: costPriced(d.endpoint, !!ul) ? Math.round(costUsd(d.endpoint, seconds) * 10000) / 10000 : undefined }), 'queued', cost, now());
    const id = Number(x.lastInsertRowid);
    // pay first (atomic), then call fal.ai; a failed submit is refunded
    try { spend(req.user.id, cost, 'lora_skill', 'job:' + id, 'job:' + id); } catch (e) { run('DELETE FROM jobs WHERE id=?', id); throw e; }
    try {
      const sub = await falSubmit(u, d.endpoint, buildInput(d, { prompt, seconds, images: files.map((f) => pub() + '/media/uploads/' + f.filename) }), req.user.id);
      run("UPDATE jobs SET status='running', upstream=? WHERE id=?", JSON.stringify({ ...sub, endpoint: d.endpoint }), id);
    } catch (e) {
      run("UPDATE jobs SET status='failed', error=?, finished_at=? WHERE id=?", String(e.message).slice(0, 300), now(), id);
      if (cost) addCredits(req.user.id, cost, 'refund', 'job:' + id, 'refund:job:' + id);
    }
    const j = get('SELECT * FROM jobs WHERE id=?', id);
    res.json({ ...j, params: J(j.params, {}), upstream: undefined });
  } catch (e) { drop(); throw e; }
}));

// poll LoRA jobs (the generic job poller skips kind lora_*)
async function pollOnce() {
  for (const j of all("SELECT * FROM jobs WHERE status='running' AND kind LIKE 'lora_%'")) {
    let s = { status: 'running' };
    try { s = await falPoll(J(j.upstream, {})); } catch { /* retry next round */ }
    try {
      const limit = (j.kind === 'lora_video' ? 60 : 30) * 60000;
      if (s.status === 'ready' && s.url) {
        const resp = await fetch(s.url, { signal: AbortSignal.timeout(300000) }); if (!resp.ok) throw new Error('download ' + resp.status);
        const buf = Buffer.from(await resp.arrayBuffer()); if (buf.length < 100) throw new Error('empty result');
        const ext = j.kind === 'lora_video' ? '.mp4' : buf[0] === 0x89 ? '.png' : buf[0] === 0xff ? '.jpg' : buf.slice(8, 12).toString() === 'WEBP' ? '.webp' : '.png';
        const name = crypto.randomBytes(10).toString('hex') + ext;
        fs.writeFileSync(path.join(UP, name), buf);
        run("UPDATE jobs SET status='done', result_file=?, finished_at=? WHERE id=? AND status='running'", name, now(), j.id);
      } else if (s.status === 'failed' || now() - j.created_at > limit) {
        if (run("UPDATE jobs SET status='failed', error=?, finished_at=? WHERE id=? AND status='running'", String(s.error || 'timeout').slice(0, 300), now(), j.id).changes && j.cost)
          addCredits(j.user_id, j.cost, 'refund', 'job:' + j.id, 'refund:job:' + j.id);
      }
    } catch { /* retry next round */ }
  }
}
setInterval(pollOnce, Number(process.env.JOB_POLL_MS) || 15000).unref();

// ---------- admin API (/api/admin/lora) ----------
const admin = express.Router();
admin.use(requireAdmin);
admin.get('/', (req, res) => res.json({ upstream: (() => { const u = upstream(); return u ? { id: u.id, name: u.name } : null; })(), endpoints: ENDPOINTS, groups: SEED.groups || {},
  defaults: { image: settingNum('lora_image_credits'), video: settingNum('lora_video_credits') }, ranking: SEED.ranking, snapshot: SEED.snapshot,
  skills: all('SELECT * FROM lora_skills ORDER BY sort, id').map((x) => skillOut(x, true)) }));
admin.put('/:id', (req, res) => {
  const row = get('SELECT * FROM lora_skills WHERE id=?', req.params.id); if (!row) return res.status(404).json({ error: 'not_found' });
  const b = req.body || {};
  const credits = b.credits === '' || b.credits === null ? null : b.credits === undefined ? row.credits : Math.max(0, Math.round(Number(b.credits) || 0));
  let def = row.def;
  if (b.def && typeof b.def === 'object') def = JSON.stringify(cleanDef(b.def, J(row.def, {})));
  run('UPDATE lora_skills SET enabled=?, sort=?, credits=?, def=?, updated_at=? WHERE id=?', b.enabled === undefined ? row.enabled : b.enabled ? 1 : 0, Number(b.sort ?? row.sort) || 0, credits, def, now(), row.id);
  audit(req, 'lora.update', row.id, { enabled: b.enabled, credits }); res.json({ ok: true });
});
admin.post('/:id/reset', (req, res) => {
  const s = SEED.skills.find((x) => x.id === req.params.id); if (!s) return res.status(404).json({ error: 'not_found' });
  run('UPDATE lora_skills SET def=?, updated_at=? WHERE id=?', JSON.stringify(s), now(), s.id); audit(req, 'lora.reset', s.id); res.json({ ok: true });
});
// custom LoRA: one .safetensors URL (Hugging Face resolve link or any https URL fal.ai can download)
function cleanDef(b, cur = {}) {
  const s = (x, n) => String(x ?? '').slice(0, n);
  const loc = (o, n) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).map(([k, v]) => [k.slice(0, 5), s(v, n)]).filter(([, v]) => v));
  const endpoint = ENDPOINTS[b.endpoint] ? b.endpoint : cur.endpoint;
  if (!endpoint) throw err(400, 'invalid_endpoint');
  const ep = ENDPOINTS[endpoint];
  const loras = (Array.isArray(b.loras) ? b.loras : cur.loras || []).slice(0, ep.max_loras).map((l) => ({ path: s(l.path, 500).trim(), scale: Math.max(0, Math.min(4, Number(l.scale) || 1)), ...(ep.transformer && ['high', 'low'].includes(l.transformer) ? { transformer: l.transformer } : {}) }));
  if (!loras.length || loras.some((l) => !/^https:\/\/\S+$/i.test(l.path))) throw err(400, 'invalid_lora_url');
  const nIn = Math.max(0, Math.min(ep.max_images, Number(b.n_inputs ?? (cur.inputs || []).length) || 0));
  const inputs = ep.kind === 'image' ? Array.from({ length: Math.max(1, nIn) }, (_, i) => (cur.inputs || [])[i] || { role: i ? 'reference' : 'source', label: i ? N('参考图', 'Reference image', '参考画像', '참고 이미지') : N('原图', 'Source image', '元画像', '원본 이미지') })
    : nIn ? [(cur.inputs || [])[0] || { role: 'first_frame', label: N('首帧图', 'First frame', '最初のフレーム', '첫 프레임') }] : [];
  return { ...cur, category: ep.kind, endpoint, loras, name: Object.keys(loc(b.name, 60)).length ? loc(b.name, 60) : cur.name || { en: 'Custom LoRA' }, desc: b.desc ? loc(b.desc, 300) : cur.desc || {},
    group: b.group ? loc(b.group, 30) : cur.group || N('自定义', 'Custom', 'カスタム', '사용자 지정'), prompt_template: s(b.prompt_template ?? cur.prompt_template ?? '{text}', 1000) || '{text}',
    text_hint: (b.text_hint && Object.keys(loc(b.text_hint, 120)).length ? loc(b.text_hint, 120) : cur.text_hint) || (/\{text\}/.test(String(b.prompt_template ?? cur.prompt_template ?? '{text}')) ? N('描述你想要的效果', 'Describe what you want', '内容を入力', '원하는 내용을 입력') : null), text_required: b.text_required === undefined ? !!cur.text_required : !!b.text_required,
    inputs, license: s(b.license ?? cur.license, 40), attribution: b.attribution !== undefined ? s(b.attribution, 200) || null : cur.attribution || null,
    repo_url: s(b.repo_url ?? cur.repo_url, 300), options: cur.options || null, companion: cur.companion };
}
admin.post('/', wrap(async (req, res) => {
  const def = cleanDef(req.body || {});
  const id = 'custom-' + crypto.randomBytes(4).toString('hex');
  const sort = ((get('SELECT MAX(sort) m FROM lora_skills') || {}).m || 0) + 1;
  run('INSERT INTO lora_skills(id,def,enabled,sort,credits,custom,updated_at) VALUES(?,?,?,?,?,1,?)', id, JSON.stringify(def), req.body.enabled === false ? 0 : 1, sort,
    req.body.credits === '' || req.body.credits == null ? null : Math.max(0, Math.round(Number(req.body.credits) || 0)), now());
  audit(req, 'lora.create', id, { endpoint: def.endpoint }); res.json(skillOut(get('SELECT * FROM lora_skills WHERE id=?', id), true));
}));
admin.delete('/:id', (req, res) => {
  const row = get('SELECT * FROM lora_skills WHERE id=?', req.params.id); if (!row) return res.status(404).json({ error: 'not_found' });
  if (!row.custom) return res.status(400).json({ error: 'builtin_skill' }); // built-in skills are switched off instead
  run('DELETE FROM lora_skills WHERE id=?', row.id); audit(req, 'lora.delete', row.id); res.json({ ok: true });
});

// ---------- user-added LoRAs (我的 LoRA) ----------
// Users paste a Hugging Face or Civitai.com link (never civitai.red). The server reads the model's public metadata,
// keeps only LoRAs that allow commercial use on a generation service, are not marked adult / real-person / minor,
// and were trained for a base model one of our fal.ai endpoints runs. Admins can require review before use.
db.exec(`CREATE TABLE IF NOT EXISTS lora_user (id TEXT PRIMARY KEY, user_id INTEGER, source TEXT, source_url TEXT, name TEXT, author TEXT, license TEXT,
  base TEXT, endpoint TEXT, file_url TEXT, trigger TEXT, scale REAL DEFAULT 1, status TEXT DEFAULT 'pending', reason TEXT DEFAULT '', public INTEGER DEFAULT 0,
  meta TEXT DEFAULT '{}', created_at INTEGER, updated_at INTEGER)`);
for (const [k, v] of [['lora_user_enabled', '1'], ['lora_user_review', '1'], ['lora_user_image_credits', '5'], ['lora_user_video_credits', '5'], ['lora_user_max', '20'], ['civitai_token', '']])
  run('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)', k, v);
const HF = () => (process.env.HF_API_BASE || 'https://huggingface.co').replace(/\/+$/, '');
const CIV = () => (process.env.CIVITAI_API_BASE || 'https://civitai.com').replace(/\/+$/, '');
// licences that allow running the LoRA in a paid generation service
const OK_LICENSES = new Set(['apache-2.0', 'mit', 'cc0-1.0', 'cc-by-4.0', 'cc-by-sa-4.0', 'cc-by-3.0', 'openrail', 'openrail++', 'creativeml-openrail-m', 'bigscience-openrail-m', 'bsd-2-clause', 'bsd-3-clause', 'unlicense', 'artistic-2.0', 'mpl-2.0']);
// words that mark adult, fetish, real-person or minor content — checked on name, tags, trigger words and description
const BLOCK = [
  /nsfw|porn|hentai|r18\b/i,
  /\b(?:nsfw|nude|nudes|naked|nudity|porn|porno|pornographic|xxx|sex|sexual|sexy|hentai|ecchi|lewd|erotic|erotica|explicit|r18|r-18)\b/i,
  /\b(?:boob|boobs|breast|breasts|nipple|nipples|areola|cleavage|topless|bottomless|lingerie|upskirt|panties|tits|titty|titties|tiddy|tiddies|ass|butt|booty|thicc)\b/i,
  /\b(?:penis|dick|cock|vagina|pussy|genital|genitals|anus|anal|cum|orgasm|creampie|bukkake|blowjob|handjob|footjob|ahegao|futa|futanari)\b/i,
  /\b(?:bdsm|bondage|fetish|kink|kinky|jiggle|bulge|inflation)\b/i,
  /\b(?:loli|lolicon|shota|shotacon|underage|child|children|kid|kids|minor|teen|teens|teenager)\b/i,
  /\b(?:celebrity|celeb|deepfake|likeness|lookalike)\b/i,
  /色情|裸体|裸露|全裸|性爱|做爱|成人向|乳房|乳头|阴部|阴茎|阴道|胸部特写|萝莉|正太|未成年|明星脸/,
];
const blocked = (text) => { const t = String(text || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' '); return BLOCK.some((re) => re.test(t)); };
const stripHtml = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&\w+;/g, ' ').slice(0, 4000);
const userPrice = (endpoint) => ((ENDPOINTS[endpoint] || {}).kind === 'video' ? settingNum('lora_user_video_credits') : settingNum('lora_user_image_credits'));

function parseSource(raw) {
  let u; try { u = new URL(String(raw || '').trim()); } catch { throw err(400, 'invalid_url'); }
  if (u.protocol !== 'https:') throw err(400, 'invalid_url');
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'civitai.com') {
    const m = u.pathname.match(/^\/models\/(\d+)/); if (!m) throw err(400, 'invalid_url');
    return { source: 'civitai', model_id: m[1], version_id: u.searchParams.get('modelVersionId') || '', page: `https://civitai.com/models/${m[1]}` };
  }
  if (host === 'huggingface.co') {
    const m = u.pathname.match(/^\/([\w.-]+)\/([\w.-]+)(?:\/(?:resolve|blob)\/[^/]+\/(.+\.safetensors))?/);
    if (!m || ['datasets', 'spaces', 'docs', 'models', 'api'].includes(m[1])) throw err(400, 'invalid_url');
    return { source: 'hf', repo: `${m[1]}/${m[2]}`, file: m[3] ? decodeURIComponent(m[3]) : '', page: `https://huggingface.co/${m[1]}/${m[2]}` };
  }
  throw err(400, 'source_not_allowed'); // includes civitai.red and every other site
}
async function getJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) }).catch(() => null);
  if (!res) throw err(502, 'source_unreachable');
  if (res.status === 404) throw err(404, 'source_not_found');
  if (!res.ok) throw err(502, 'source_unreachable');
  return res.json();
}
// returns { info, problems[] } — problems block adding
async function inspect(raw) {
  const src = parseSource(raw);
  const problems = []; let info;
  if (src.source === 'hf') {
    const m = await getJson(`${HF()}/api/models/${src.repo}`);
    const tags = (m.tags || []).map(String);
    const lic = String(m.cardData?.license || (tags.find((x) => x.startsWith('license:')) || '').slice(8) || '').toLowerCase();
    const bases = [].concat(m.cardData?.base_model || [], tags.filter((x) => x.startsWith('base_model:')).map((x) => x.replace(/^base_model:(adapter:|finetune:|lora:|merge:|quantized:)?/, ''))).map(String);
    const files = (m.siblings || []).map((x) => x.rfilename).filter((f) => /\.safetensors$/i.test(f));
    const trigger = String(m.cardData?.instance_prompt || '').slice(0, 200);
    if (m.private || m.disabled) problems.push('not_public');
    if (m.gated) problems.push('gated');
    if (tags.includes('not-for-all-audiences')) problems.push('adult');
    if (!lic || lic === 'other' || lic === 'unknown') problems.push('license_unclear'); else if (!OK_LICENSES.has(lic)) problems.push('license_no_commercial');
    if (!files.length) problems.push('no_file');
    if (src.file && !files.includes(src.file)) problems.push('no_file');
    if (blocked([m.id, tags.join(' '), trigger, m.cardData?.pipeline_tag].join(' '))) problems.push('adult');
    const ends = BASES.filter((b) => b.hf && bases.some((x) => b.hf.test(x)));
    if (!ends.length) problems.push('base_unsupported');
    info = { source: 'hf', page: src.page, name: String(m.id || src.repo).split('/').pop(), author: String(m.author || src.repo.split('/')[0]), license: lic || '—', base_names: bases.slice(0, 4),
      bases: ends.map((b) => b.id), files: src.file ? [src.file] : files.slice(0, 30), trigger, repo: src.repo };
  } else {
    const m = await getJson(`${CIV()}/api/v1/models/${src.model_id}`);
    const v = (m.modelVersions || []).find((x) => String(x.id) === String(src.version_id)) || (m.modelVersions || [])[0] || {};
    const acu = [].concat(m.allowCommercialUse ?? []).join(',').split(/[,\s]+/).filter(Boolean);
    const file = (v.files || []).find((f) => f.primary && /safetensor/i.test(f.metadata?.format || f.name || '')) || (v.files || []).find((f) => /safetensor/i.test(f.metadata?.format || f.name || ''));
    if (!/^(LORA|LoCon|DoRA)$/i.test(String(m.type || ''))) problems.push('not_lora');
    if (m.nsfw || (Number(m.nsfwLevel) & ~3) || (Number(v.nsfwLevel) & ~3)) problems.push('adult');
    if (m.poi) problems.push('real_person');
    if (m.minor) problems.push('adult');
    if (m.mode) problems.push('not_public');
    if (!acu.some((x) => /^(Rent|Sell)$/i.test(x))) problems.push('license_no_commercial');
    if (!file || !v.downloadUrl) problems.push('no_file');
    else if ([file.pickleScanResult, file.virusScanResult].some((x) => x && x !== 'Success')) problems.push('unsafe_file');
    if (blocked([m.name, (m.tags || []).join(' '), (v.trainedWords || []).join(' '), stripHtml(m.description)].join(' '))) problems.push('adult');
    const ends = BASES.filter((b) => b.civ && b.civ.test(String(v.baseModel || '')));
    if (!ends.length) problems.push('base_unsupported');
    info = { source: 'civitai', page: src.page + (v.id ? `?modelVersionId=${v.id}` : ''), name: String(m.name || 'LoRA').slice(0, 80), author: String(m.creator?.username || ''), license: acu.join(', ') || 'None',
      base_names: [String(v.baseModel || '—')], bases: ends.map((b) => b.id), files: file ? [file.name] : [], trigger: (v.trainedWords || []).join(', ').slice(0, 200), version_id: v.id, download: v.downloadUrl };
  }
  return { info, problems: [...new Set(problems)] };
}
const ulOut = (x, admin) => ({ id: x.id, source: x.source, source_url: x.source_url, name: x.name, author: x.author, license: x.license, base: x.base, endpoint: x.endpoint,
  model: (ENDPOINTS[x.endpoint] || {}).label || x.endpoint, category: (ENDPOINTS[x.endpoint] || {}).kind, trigger: x.trigger, scale: x.scale, status: x.status, reason: x.reason,
  public: !!x.public, price: (() => { const pt = priceTable(x.endpoint, true, userPrice(x.endpoint)); return pt.prices[pt.durations[0] ?? 0] ?? userPrice(x.endpoint); })(), pricing: costPriced(x.endpoint, true) ? 'cost' : 'fixed', created_at: x.created_at, ...(admin ? { user_id: x.user_id, email: x.email, file_url: x.file_url } : {}) });
// a user LoRA as a runnable skill definition
function ulDef(x) {
  const ep = ENDPOINTS[x.endpoint] || {};
  const inputs = ep.images ? [{ role: ep.kind === 'video' ? 'first_frame' : 'source', label: ep.kind === 'video' ? N('首帧图', 'First frame', '最初のフレーム', '첫 프레임') : N('原图', 'Source image', '元画像', '원본 이미지') }] : [];
  return { category: ep.kind, endpoint: x.endpoint, name: { zh: x.name, en: x.name }, desc: { zh: `${x.author ? x.author + ' · ' : ''}${x.license}`, en: `${x.author ? x.author + ' · ' : ''}${x.license}` },
    group: N('我的 LoRA', 'My LoRAs', 'マイ LoRA', '내 LoRA'), loras: [{ path: x.file_url, scale: Number(x.scale) || 1, ...(ep.transformer ? { transformer: 'high' } : {}) }],
    prompt_template: x.trigger ? `${x.trigger}, {text}` : '{text}', text_required: !ep.images, text_hint: N('描述你想要的画面', 'Describe what you want', '内容を入力', '원하는 내용을 입력'),
    inputs, license: x.license, repo_url: x.source_url };
}
const ulSkillOut = (x) => { const d = ulDef(x); return { id: x.id, rank: null, category: d.category, group: d.group, name: d.name, desc: d.desc, inputs: d.inputs, text_hint: d.text_hint, text_required: d.text_required,
  options: null, price: userPrice(x.endpoint), license: x.license, attribution: x.author || null, repo_url: x.source_url, model: (ENDPOINTS[x.endpoint] || {}).label, base: x.base, custom: true, user_lora: true, mine: true,
  ...(() => { const pt = priceTable(x.endpoint, true, userPrice(x.endpoint)); return { ...pt, price: pt.prices[pt.durations[0] ?? 0] ?? userPrice(x.endpoint) }; })() }; };
const usableUl = (id, uid) => get("SELECT * FROM lora_user WHERE id=? AND status='approved' AND (user_id=? OR public=1)", String(id || ''), uid);
// civitai downloads may need an API token; it is added only when the job is sent to fal.ai
const withToken = (url) => { const tk = setting('civitai_token'); return tk && /^https:\/\/civitai\.com\/api\/download\//.test(url) ? url + (url.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(tk) : url; };

r.post('/mine/check', wrap(async (req, res) => {
  if (setting('lora_user_enabled') !== '1') throw err(403, 'user_lora_off');
  res.json(await inspect(req.body?.url));
}));
r.get('/mine', (req, res) => res.json({ enabled: setting('lora_user_enabled') === '1', review: setting('lora_user_review') === '1', max: settingNum('lora_user_max'),
  bases: BASES.map((b) => ({ id: b.id, label: b.label, category: ENDPOINTS[b.endpoint].kind })),
  prices: { image: settingNum('lora_user_image_credits'), video: settingNum('lora_user_video_credits') }, video_pricing: setting('lora_video_price_mode') === 'fixed' ? 'fixed' : 'cost', multiplier: Number(setting('lora_cost_multiplier')) || 1,
  items: all('SELECT * FROM lora_user WHERE user_id=? ORDER BY created_at DESC', req.user.id).map((x) => ulOut(x)) }));
r.post('/mine', wrap(async (req, res) => {
  if (setting('lora_user_enabled') !== '1') throw err(403, 'user_lora_off');
  if ((get('SELECT COUNT(*) n FROM lora_user WHERE user_id=?', req.user.id).n || 0) >= settingNum('lora_user_max')) throw err(400, 'user_lora_limit');
  const { info, problems } = await inspect(req.body?.url);
  if (problems.length) return res.status(400).json({ error: problems[0], problems, info });
  const base = info.bases.includes(req.body?.base) ? req.body.base : info.bases[0];
  const b = BASES.find((x) => x.id === base);
  let file_url;
  if (info.source === 'hf') {
    const f = info.files.includes(req.body?.file) ? req.body.file : info.files.length === 1 ? info.files[0] : '';
    if (!f) throw err(400, 'choose_file');
    file_url = `https://huggingface.co/${info.repo}/resolve/main/${f.split('/').map(encodeURIComponent).join('/')}`;
  } else file_url = String(info.download);
  if (get('SELECT id FROM lora_user WHERE user_id=? AND file_url=? AND endpoint=?', req.user.id, file_url, b.endpoint)) throw err(400, 'user_lora_exists');
  const id = 'ul-' + crypto.randomBytes(5).toString('hex');
  const name = String(req.body?.name || '').trim().slice(0, 60) || info.name;
  const scale = Math.max(0.1, Math.min(2, Number(req.body?.scale) || 1));
  const status = setting('lora_user_review') === '1' ? 'pending' : 'approved';
  run('INSERT INTO lora_user(id,user_id,source,source_url,name,author,license,base,endpoint,file_url,trigger,scale,status,meta,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, req.user.id, info.source, info.page, name, info.author, info.license, base, b.endpoint, file_url, info.trigger, scale, status, JSON.stringify({ base_names: info.base_names }), now(), now());
  audit(req, 'lora_user.add', id, { source: info.source, page: info.page, status });
  res.json(ulOut(get('SELECT * FROM lora_user WHERE id=?', id)));
}));
r.delete('/mine/:id', (req, res) => {
  const x = get('SELECT * FROM lora_user WHERE id=? AND user_id=?', req.params.id, req.user.id); if (!x) return res.status(404).json({ error: 'not_found' });
  run('DELETE FROM lora_user WHERE id=?', x.id); res.json({ ok: true });
});

admin.get('/user/settings', (req, res) => res.json({ ...Object.fromEntries(['lora_user_enabled', 'lora_user_review', 'lora_user_image_credits', 'lora_user_video_credits', 'lora_user_max', 'lora_video_price_mode', 'lora_cost_multiplier', 'lora_cost_builtin', 'credits_per_usd'].map((k) => [k, setting(k)])),
  civitai_token_set: !!setting('civitai_token'), fal_prices: falPrices(), fal_defaults: FAL_PRICES,
  examples: ['fal-ai/wan/v2.2-a14b/image-to-video/lora', 'minimax/h3/image-to-video/lora'].map((e) => ({ model: ENDPOINTS[e].label, durations: durationsOf(e), cost_usd: durationsOf(e).map((d) => Math.round(costUsd(e, d) * 10000) / 10000), credits: durationsOf(e).map((d) => costCredits(e, d)) })) }));
admin.put('/user/settings', (req, res) => {
  const b = req.body || {};
  for (const k of ['lora_user_enabled', 'lora_user_review']) if (b[k] !== undefined) run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', k, b[k] ? '1' : '0');
  for (const k of ['lora_user_image_credits', 'lora_user_video_credits', 'lora_user_max']) if (b[k] !== undefined && b[k] !== '') run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', k, String(Math.max(0, Math.min(100000, Math.round(Number(b[k]) || 0)))));
  if (typeof b.civitai_token === 'string') run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', 'civitai_token', b.civitai_token.trim().slice(0, 200));
  if (b.lora_video_price_mode !== undefined) run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', 'lora_video_price_mode', b.lora_video_price_mode === 'fixed' ? 'fixed' : 'cost');
  if (b.lora_cost_builtin !== undefined) run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', 'lora_cost_builtin', b.lora_cost_builtin ? '1' : '0');
  if (b.lora_cost_multiplier !== undefined && b.lora_cost_multiplier !== '') run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', 'lora_cost_multiplier', String(Math.max(0.1, Math.min(100, Math.round((Number(b.lora_cost_multiplier) || 1) * 100) / 100))));
  if (b.fal_prices && typeof b.fal_prices === 'object') {
    const cur = J(setting('lora_fal_prices'), {});
    for (const k of Object.keys(FAL_PRICES)) if (b.fal_prices[k] !== undefined && b.fal_prices[k] !== '') { const v = Number(b.fal_prices[k]); if (v >= 0 && v < 10) cur[k] = v; }
    run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', 'lora_fal_prices', JSON.stringify(cur));
  }
  audit(req, 'lora_user.settings', '', { ...b, civitai_token: b.civitai_token ? '***' : undefined }); res.json({ ok: true });
});
admin.get('/user', (req, res) => {
  const st = ['pending', 'approved', 'rejected', 'disabled'].includes(req.query.status) ? req.query.status : '';
  res.json({ items: all(`SELECT l.*, u.email FROM lora_user l LEFT JOIN users u ON u.id=l.user_id ${st ? 'WHERE l.status=?' : ''} ORDER BY l.status='pending' DESC, l.created_at DESC LIMIT 500`, ...(st ? [st] : [])).map((x) => ulOut(x, true)),
    counts: all('SELECT status, COUNT(*) n FROM lora_user GROUP BY status') });
});
admin.put('/user/:id', (req, res) => {
  const x = get('SELECT * FROM lora_user WHERE id=?', req.params.id); if (!x) return res.status(404).json({ error: 'not_found' });
  const b = req.body || {};
  const status = ['approved', 'rejected', 'disabled', 'pending'].includes(b.status) ? b.status : x.status;
  run('UPDATE lora_user SET status=?, reason=?, public=?, name=?, scale=?, updated_at=? WHERE id=?', status, b.reason !== undefined ? String(b.reason).slice(0, 200) : x.reason,
    b.public === undefined ? x.public : b.public && status === 'approved' ? 1 : 0, b.name ? String(b.name).slice(0, 60) : x.name, b.scale !== undefined ? Math.max(0.1, Math.min(2, Number(b.scale) || 1)) : x.scale, now(), x.id);
  if (status !== 'approved') run('UPDATE lora_user SET public=0 WHERE id=?', x.id);
  audit(req, 'lora_user.update', x.id, { status, public: b.public }); res.json(ulOut(get('SELECT * FROM lora_user WHERE id=?', x.id), true));
});
admin.delete('/user/:id', (req, res) => { const r2 = run('DELETE FROM lora_user WHERE id=?', req.params.id); audit(req, 'lora_user.delete', req.params.id); res.json({ ok: !!r2.changes }); });

module.exports = { customer: r, admin, _internal: { buildPrompt, buildInput, falPoll, falSubmit, pollOnce, ENDPOINTS, BASES, inspect, parseSource, blocked, costUsd, costCredits, priceTable } };
