// Upstream router: every AI capability (LLM, TTS, video generation) is configured in the
// admin backend. Calls go primary -> fallback by priority; each call is metered for cost.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { all, get, run, now, J, DATA_DIR } = require('../db');
const { decrypt } = require('../auth');

const CAPS = ['llm', 'tts', 'video', 'talking', 'image', 'music', 'lora']; // lora: fal.ai queue (server/lora.js)

function candidates(cap) {
  return all('SELECT * FROM upstreams WHERE capability=? AND enabled=1 ORDER BY priority ASC, id ASC', cap);
}
const hasCap = (cap) => candidates(cap).length > 0;

function logCall(u, userId, units, ms, ok) {
  run('INSERT INTO upstream_calls(upstream_id,user_id,capability,units,cost,latency_ms,ok,created_at) VALUES(?,?,?,?,?,?,?,?)',
    u.id, userId || null, u.capability, units, ok ? units * (u.unit_cost || 0) : 0, ms, ok ? 1 : 0, now());
  run('UPDATE upstreams SET health=?, last_latency=? WHERE id=?', ok ? 'ok' : 'error', ms, u.id);
}

const join = (base, p) => String(base || '').replace(/\/+$/, '') + p;
// extra.auth_header / extra.auth_scheme: vendors that do not use "Authorization: Bearer <key>" (e.g. auth_header "xi-api-key", auth_scheme "")
const authHeaders = (u) => {
  const key = decrypt(u.secret_enc);
  const h = { 'Content-Type': 'application/json' };
  const extra = J(u.extra, {});
  if (key) { const scheme = extra.auth_scheme ?? 'Bearer'; h[extra.auth_header || 'Authorization'] = scheme ? scheme + ' ' + key : key; }
  if (extra.headers && typeof extra.headers === 'object') Object.assign(h, extra.headers);
  return h;
};
const pick = (obj, p) => String(p || '').split('.').filter(Boolean).reduce((o, k) => (o == null ? o : o[k]), obj);

// A provider that never answers must not block a request or the poll loop for ever
const LLM_MS = 10 * 60000, TTS_MS = 60000, SUBMIT_MS = 2 * 60000, POLL_MS = 30000;

// ---------------- LLM (OpenAI-compatible chat/completions, streaming) ----------------
async function* llmStreamOne(u, messages, opts) {
  const res = await fetch(join(u.base_url, '/chat/completions'), {
    method: 'POST', headers: authHeaders(u), signal: opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(LLM_MS)]) : AbortSignal.timeout(LLM_MS),
    body: JSON.stringify({ model: u.model, messages, stream: true, temperature: opts.temperature ?? 0.8, max_tokens: opts.max_tokens || 400 }),
  });
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      try { const t = JSON.parse(data).choices?.[0]?.delta?.content; if (t) yield t; } catch { /* ignore keep-alive */ }
    }
  }
}

// Streams text from the first upstream that works. Falls back only if the primary fails before any output.
async function* llmStream(messages, opts = {}) {
  let list = candidates('llm');
  if (opts.upstreamId) { const u = get('SELECT * FROM upstreams WHERE id=? AND enabled=1', opts.upstreamId); if (u) list = [u, ...list.filter((x) => x.id !== u.id)]; }
  let lastErr;
  for (const u of list) {
    const t0 = Date.now();
    let chars = 0;
    try {
      for await (const piece of llmStreamOne(u, messages, opts)) { chars += piece.length; yield piece; }
      logCall(u, opts.userId, chars / 1000, Date.now() - t0, true);
      return;
    } catch (e) {
      logCall(u, opts.userId, 0, Date.now() - t0, false);
      lastErr = e;
      if (chars > 0) return; // already spoke part of the answer; don't restart
    }
  }
  if (lastErr) throw lastErr;
  throw new Error('no_llm');
}
async function llmText(messages, opts = {}) {
  let out = '';
  for await (const p of llmStream(messages, opts)) out += p;
  return out;
}

// ---------------- TTS ----------------
// Default: OpenAI-compatible /audio/speech returning audio bytes.
// Template mode (extra.body_template set) for other vendors, e.g. MiniMax T2A v2:
//   vars {{text}} {{voice}} {{speed}} {{model}}; the audio is read from extra.audio_path (JSON) decoded by
//   extra.audio_encoding = hex | base64 | url, or taken as raw bytes when audio_path is empty.
async function fetchBytes(url, ms) {
  const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error('download HTTP ' + res.status);
  return Buffer.from(await res.arrayBuffer());
}
async function ttsAudio(u, text, voice, speed) {
  const extra = J(u.extra, {});
  const v = voice || extra.voice || 'alloy';
  const body = extra.body_template ? fillTemplate(extra.body_template, { text, voice: v, speed: speed || 1, model: u.model })
    : JSON.stringify({ model: u.model, voice: v, input: text, response_format: 'mp3', speed: speed || 1 });
  const res = await fetch(join(u.base_url, extra.path || '/audio/speech'), { method: 'POST', headers: authHeaders(u), body, signal: AbortSignal.timeout(TTS_MS) });
  if (!res.ok) throw new Error('TTS HTTP ' + res.status);
  if (!extra.audio_path) return Buffer.from(await res.arrayBuffer());
  const data = await res.json();
  if (extra.error_path && String(pick(data, extra.error_path) ?? '0') !== String(extra.error_ok ?? '0')) throw new Error('TTS error ' + JSON.stringify(data).slice(0, 200));
  const a = pick(data, extra.audio_path);
  if (!a) throw new Error('TTS: no audio in response');
  const enc = extra.audio_encoding || 'base64';
  if (enc === 'url') return fetchBytes(a, TTS_MS);
  return Buffer.from(String(a), enc === 'hex' ? 'hex' : 'base64');
}
async function tts(text, { voice, speed, userId } = {}) {
  const list = candidates('tts');
  for (const u of list) {
    const t0 = Date.now();
    try {
      const buf = await ttsAudio(u, text, voice, speed);
      if (buf.length < 100) throw new Error('TTS: empty audio');
      const name = crypto.randomBytes(10).toString('hex') + '.mp3';
      fs.writeFileSync(path.join(DATA_DIR, 'audio', name), buf);
      logCall(u, userId, text.length / 1000, Date.now() - t0, true);
      return '/media/audio/' + name;
    } catch (e) {
      logCall(u, userId, 0, Date.now() - t0, false);
    }
  }
  return null; // caller falls back to browser speech
}

// ---------------- Music (background music for auto-edit) ----------------
// Same template contract as TTS: extra.path + extra.body_template ({{prompt}} {{seconds}} {{length_ms}} {{model}}),
// raw audio bytes back (ElevenLabs /v1/music) or a JSON field holding a URL / base64 / hex (fal.ai MiniMax Music).
async function music(prompt, seconds, { userId } = {}) {
  let lastErr = 'no_music_upstream';
  for (const u of candidates('music')) {
    const t0 = Date.now();
    try {
      const extra = J(u.extra, {});
      const sec = Math.max(10, Math.min(600, Math.ceil(seconds)));
      const body = fillTemplate(extra.body_template || '{"prompt":"{{prompt}}","music_length_ms":{{length_ms}},"model_id":"{{model}}","force_instrumental":true}',
        { prompt, seconds: sec, length_ms: sec * 1000, model: u.model });
      const res = await fetch(join(u.base_url, extra.path || '/music'), { method: 'POST', headers: authHeaders(u), body, signal: AbortSignal.timeout(10 * 60000) });
      if (!res.ok) throw new Error('music HTTP ' + res.status + ' ' + (await res.text()).slice(0, 200));
      let buf;
      if (!extra.audio_path) buf = Buffer.from(await res.arrayBuffer());
      else {
        const data = await res.json(); const a = pick(data, extra.audio_path);
        if (!a) throw new Error('music: no audio in response');
        const enc = extra.audio_encoding || 'url';
        buf = enc === 'url' ? await fetchBytes(a, 5 * 60000) : Buffer.from(String(a), enc === 'hex' ? 'hex' : 'base64');
      }
      if (buf.length < 1000) throw new Error('music: empty audio');
      logCall(u, userId, 1, Date.now() - t0, true);
      return buf;
    } catch (e) { lastErr = String(e.message || e); logCall(u, userId, 0, Date.now() - t0, false); }
  }
  const e = new Error(lastErr); e.code = lastErr === 'no_music_upstream' ? 400 : 502; throw e;
}

// ---------------- Video generation (generic async template adapter) ----------------
// extra: { submit_path, body_template, task_id_path, poll_path, status_path, success_values, fail_values, video_url_path }
// {{name}} inserts a value (quoted strings are JSON-escaped, arrays become JSON arrays).
// {{list:item}} / {{...list:item}} turn a URL list into objects using extra.items[item], where "$URL" marks the URL —
// e.g. Seedance / MiniMax H3 "content" arrays. The "..." form adds the items to an existing array (nothing when empty).
function fillTemplate(tpl, vars, items = {}) {
  tpl = tpl.replace(/\{\{(\.\.\.)?(\w+):(\w+)\}\}/g, (m, spread, k, it) => {
    const v = vars[k]; const list = (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);
    const one = items[it] || '"$URL"';
    const objs = list.map((url) => one.split('$URL').join(JSON.stringify(String(url)).slice(1, -1)));
    return spread ? objs.map((o) => ',' + o).join('') : '[' + objs.join(',') + ']';
  }).replace(/\[\s*,/g, '['); // a spread list at the start of an array (e.g. "media":[{{...image_url:first}}...])
  return tpl.replace(/"?\{\{(\w+)\}\}"?/g, (m, k) => {
    const v = vars[k];
    const quoted = m.startsWith('"') && m.endsWith('"');
    if (Array.isArray(v)) return JSON.stringify(v);
    return quoted ? JSON.stringify(String(v ?? '')) : String(v ?? '');
  });
}
const VIDEO_URL = /\.(mp4|mov|m4v|webm)(\?.*)?$/i;
const videoUsable = (tpl) => /\{\{(\.\.\.)?(reference_)?video_urls[:}]/.test(String(tpl || ''));
// true when the upstream that would serve this capability can take reference videos
function supportsVideoRefs(cap, upstreamId) {
  const u = (upstreamId && get('SELECT * FROM upstreams WHERE id=? AND enabled=1', upstreamId)) || candidates(cap)[0];
  return !!u && videoUsable(J(u.extra, {}).body_template);
}
// cap = 'video' (text / first-last frame / multi-reference) or 'talking' (audio + portrait -> talking-head video)
// Template vars: {{pose_url}} {{prompt}} {{image_url}} {{image_urls}} {{video_urls}} {{reference_video_urls}} {{last_frame_url}} {{audio_url}} {{aspect_ratio}} {{duration}} {{resolution}} {{seed}} {{model}}
async function templateSubmit(cap, vars, userId, opts = {}) {
  const u = (opts.upstreamId && get('SELECT * FROM upstreams WHERE id=? AND enabled=1', opts.upstreamId)) || candidates(cap)[0];
  if (!u) throw new Error(cap === 'talking' ? 'no_talking_upstream' : 'no_video_upstream');
  const x = J(u.extra, {});
  const def = cap === 'talking' ? '{"model":"{{model}}","image_url":"{{image_url}}","audio_url":"{{audio_url}}"}' : '{"model":"{{model}}","prompt":"{{prompt}}","image_url":"{{image_url}}","duration":{{duration}}}';
  const tpl = x.body_template || def;
  // references may mix still images / GIFs and videos: videos go to {{video_urls}} / {{reference_video_urls}};
  // an upstream whose template has no video slot simply gets the image references (callers check first when it matters)
  const allRefs = (vars.image_urls || []).filter(Boolean);
  const videoRefs = allRefs.filter((x) => VIDEO_URL.test(x));
  vars = { ...vars, image_urls: allRefs.filter((x) => !VIDEO_URL.test(x)), video_urls: videoUsable(tpl) ? videoRefs : [] };
  if (vars.pose_url && !tpl.includes('{{pose_url}}')) vars = { ...vars, image_urls: [...vars.image_urls.slice(0, 8), vars.pose_url] }; // pose as one of max 9 references
  const v = { duration: 5, aspect_ratio: '9:16', resolution: '720p', seed: 42, image_urls: [], video_urls: [], pose_url: '', image_url: '', last_frame_url: '', audio_url: '', ...vars, model: opts.model || u.model };
  // derived helpers for vendors that need them: vendor resolution names, whole-second duration within the vendor's range,
  // and reference images without the first frame (first/last-frame tasks cannot be mixed with references on some models)
  v.resolution = (x.resolution_map || {})[v.resolution] || v.resolution;
  v.duration_int = Math.min(Number(x.duration_max) || 600, Math.max(Number(x.duration_min) || 1, Math.round(Number(v.duration) || 5)));
  v.reference_urls = v.image_url ? (v.image_urls || []).filter((x2) => x2 === v.pose_url) : v.image_urls;
  v.reference_video_urls = v.image_url ? [] : v.video_urls;
  const body = fillTemplate(tpl, v, x.items || {});
  const t0 = Date.now();
  const res = await fetch(join(u.base_url, x.submit_path || (cap === 'talking' ? '/talking' : '/videos')), { method: 'POST', headers: authHeaders(u), body, signal: AbortSignal.timeout(SUBMIT_MS) });
  const data = await res.json().catch(() => ({}));
  logCall(u, userId, res.ok ? 1 : 0, Date.now() - t0, res.ok);
  if (!res.ok) throw new Error('submit failed: ' + JSON.stringify(data).slice(0, 200));
  const task = pick(data, x.task_id_path || 'id');
  if (task === undefined || task === null || task === '') throw new Error('submit failed: no task id in the answer: ' + JSON.stringify(data).slice(0, 200));
  return { upstream_id: u.id, task_id: task };
}
const videoSubmit = (vars, userId) => templateSubmit('video', vars, userId);
async function videoPoll(job) {
  const u = get('SELECT * FROM upstreams WHERE id=?', job.upstream_id);
  if (!u) return { status: 'failed', error: 'upstream removed' };
  const x = J(u.extra, {});
  const res = await fetch(join(u.base_url, (x.poll_path || '/videos/{{id}}').replace('{{id}}', job.task_id)), { headers: authHeaders(u), signal: AbortSignal.timeout(POLL_MS) });
  const data = await res.json().catch(() => ({}));
  const st = String(pick(data, x.status_path || 'status') || '').toLowerCase();
  const okVals = (x.success_values || 'succeeded,success,completed,done').split(',');
  const failVals = (x.fail_values || 'failed,error,cancelled').split(',');
  if (okVals.includes(st)) return { status: 'ready', url: pick(data, x.video_url_path || 'video_url') };
  if (failVals.includes(st)) return { status: 'failed', error: JSON.stringify(data).slice(0, 200) };
  return { status: 'generating' };
}

// ---------------- Image generation / image-to-image (pose references etc.) ----------------
// extra: { submit_path, body_template, image_url_path, b64_path, task_id_path, poll_path, status_path, success_values, fail_values }
// Works with synchronous APIs (image returned directly as URL or base64) and asynchronous ones (task id + polling).
// Template vars: {{prompt}} {{image_url}} {{image_urls}} (list, e.g. {{image_urls:item}}) {{image_data_url}} {{size}} {{aspect_ratio}} {{resolution}} {{seed}} {{model}}
// extra.body_template_text / submit_path_text: used when there is no input image (OpenAI and xAI use /images/generations then, /images/edits otherwise)
function imageFrom(data, x) {
  const url = pick(data, x.image_url_path || 'data.0.url');
  if (url) return { url };
  const b64 = pick(data, x.b64_path || 'data.0.b64_json');
  return b64 ? { b64 } : null;
}
async function imageSubmit(vars, userId, opts = {}) {
  const u = (opts.upstreamId && get("SELECT * FROM upstreams WHERE id=? AND enabled=1 AND capability='image'", opts.upstreamId)) || candidates('image')[0];
  if (!u) throw new Error('no_image_upstream');
  const x = J(u.extra, {});
  const urls = (Array.isArray(vars.image_urls) ? vars.image_urls : vars.image_url ? [vars.image_url] : []).filter(Boolean);
  const textOnly = !urls.length && !!x.body_template_text;
  const def = '{"model":"{{model}}","prompt":"{{prompt}}","image":"{{image_url}}","size":"{{size}}","response_format":"url","watermark":false}';
  const body = fillTemplate(textOnly ? x.body_template_text : x.body_template || def,
    { size: '1024x1024', aspect_ratio: '1:1', resolution: '2k', seed: Math.floor(Math.random() * 1e6), ...vars, image_urls: urls, image_url: vars.image_url || urls[0] || '', model: opts.model || u.model }, x.items || {});
  const t0 = Date.now();
  const res = await fetch(join(u.base_url, (textOnly && x.submit_path_text) || x.submit_path || '/images/generations'), { method: 'POST', headers: authHeaders(u), body, signal: AbortSignal.timeout(300000) });
  const data = await res.json().catch(() => ({}));
  logCall(u, userId, res.ok ? 1 : 0, Date.now() - t0, res.ok);
  if (!res.ok) throw new Error('image submit failed: ' + JSON.stringify(data).slice(0, 200));
  const direct = imageFrom(data, x);
  if (direct) return { status: 'ready', upstream_id: u.id, ...direct };
  const task = pick(data, x.task_id_path || 'id');
  if (!task) throw new Error('image: no result in response');
  return { status: 'running', upstream_id: u.id, task_id: task };
}
async function imagePoll(job) {
  const u = get('SELECT * FROM upstreams WHERE id=?', job.upstream_id);
  if (!u) return { status: 'failed', error: 'upstream removed' };
  const x = J(u.extra, {});
  const res = await fetch(join(u.base_url, (x.poll_path || '/images/{{id}}').replace('{{id}}', job.task_id)), { headers: authHeaders(u), signal: AbortSignal.timeout(POLL_MS) });
  const data = await res.json().catch(() => ({}));
  const st = String(pick(data, x.status_path || 'status') || '').toLowerCase();
  const okVals = (x.success_values || 'succeeded,success,completed,done').split(',');
  const failVals = (x.fail_values || 'failed,error,cancelled').split(',');
  if (okVals.includes(st)) { const r = imageFrom(data, x); return r ? { status: 'ready', ...r } : { status: 'failed', error: 'no image in result' }; }
  if (failVals.includes(st)) return { status: 'failed', error: JSON.stringify(data).slice(0, 200) };
  return { status: 'running' };
}

// ---------------- Admin "test" button ----------------
async function testUpstream(u) {
  const t0 = Date.now();
  try {
    if (u.capability === 'llm') {
      let out = '';
      for await (const p of llmStreamOne(u, [{ role: 'user', content: 'Reply with the single word: pong' }], { max_tokens: 10 })) out += p;
      return { ok: true, ms: Date.now() - t0, sample: out.slice(0, 80) };
    }
    if (u.capability === 'tts') {
      const x = J(u.extra, {});
      const res = await fetch(join(u.base_url, x.path || '/audio/speech'), { method: 'POST', headers: authHeaders(u),
        body: JSON.stringify({ model: u.model, voice: x.voice || 'alloy', input: 'Hello', response_format: 'mp3' }), signal: AbortSignal.timeout(TTS_MS) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return { ok: true, ms: Date.now() - t0, sample: (await res.arrayBuffer()).byteLength + ' bytes audio' };
    }
    const res = await fetch(u.base_url, { method: 'GET', headers: authHeaders(u), signal: AbortSignal.timeout(POLL_MS) });
    return { ok: res.status < 500, ms: Date.now() - t0, sample: 'HTTP ' + res.status };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, error: String(e.message || e).slice(0, 300) };
  } finally {
    run('UPDATE upstreams SET last_test_at=? WHERE id=?', now(), u.id);
  }
}

module.exports = { supportsVideoRefs, music, imageSubmit, imagePoll, CAPS, hasCap, llmStream, llmText, tts, videoSubmit, templateSubmit, videoPoll, testUpstream };
