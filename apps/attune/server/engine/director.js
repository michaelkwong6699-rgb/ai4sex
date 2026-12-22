// Director studio engine: novel -> adaptation plan -> screenplay -> storyboard (shots sized for the chosen video model).
// The craft rules for vertical short drama live in the prompts below and in the post-processing that enforces them.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PG = require('./promptGuides');
const { all, get, run, now, J, settingNum, balance, addCredits, DATA_DIR } = require('../db');
const up = require('./upstream');
const culture = require('./culture');

const DIR = path.join(DATA_DIR, 'director');
fs.mkdirSync(DIR, { recursive: true });

const LANG_NAMES = { zh: 'Simplified Chinese', en: 'English', ms: 'Malay', id: 'Indonesian', vi: 'Vietnamese', th: 'Thai', ja: 'Japanese', ko: 'Korean', es: 'Spanish', fr: 'French' };
const SHOT_SIZES = ['els', 'ls', 'fs', 'ms', 'mcu', 'cu', 'ecu', 'ots', 'pov', 'insert'];
const ANGLES = ['eye', 'high', 'low', 'overhead', 'dutch'];
const MOVES = ['static', 'push', 'pull', 'pan', 'tilt', 'track', 'follow', 'crane', 'handheld', 'orbit'];
const TRANSITIONS = ['cut', 'match', 'jump', 'dissolve', 'fade', 'whip'];
const MAX_REFS = 9;

// ---------------- source text & length maths ----------------
const sourcePath = (p) => path.join(DIR, `p${p.id}.txt`);
const readSource = (p) => { try { return fs.readFileSync(sourcePath(p), 'utf8'); } catch { return ''; } };
// "Length units": CJK characters count 1 each, other words count 1.7 (≈ CJK characters per translated word).
function lengthUnits(text) {
  const cjk = (text.match(/[぀-ヿ㐀-鿿가-힯]/g) || []).length;
  const words = (text.replace(/[぀-ヿ㐀-鿿가-힯]/g, ' ').match(/[\p{L}\p{N}]+/gu) || []).length;
  return Math.round(cjk + words * 1.7);
}
// Industry rule of thumb for vertical micro-drama: a 1M-character web novel becomes ~80 x 90 s episodes (~1 screen minute per 8-10k chars).
const PACES = { tight: 10000, standard: 6000, faithful: 3000 };
function recommend(units) {
  return Object.entries(PACES).map(([pace, perMin]) => {
    const totalSec = Math.max(60, Math.round((units / perMin) * 60));
    let epSec = totalSec <= 300 ? totalSec : 90; // short story -> one short film; otherwise 90 s episodes
    let episodes = Math.max(1, Math.round(totalSec / epSec));
    if (episodes > 120) { episodes = 120; epSec = Math.min(180, Math.round(totalSec / 120)); }
    return { pace, episodes, ep_seconds: epSec, total_minutes: Math.round((episodes * epSec) / 6) / 10, chars_per_minute: perMin };
  });
}
const compression = (units, episodes, epSec) => Math.round(units / Math.max(1, (episodes * epSec) / 60));

function chunk(text, size = 6000) {
  const paras = text.split(/\n+/); const out = []; let cur = '';
  for (const p of paras) {
    if (cur.length + p.length > size && cur) { out.push(cur); cur = ''; }
    if (p.length > size) { for (let i = 0; i < p.length; i += size) out.push(p.slice(i, i + size)); continue; }
    cur += (cur ? '\n' : '') + p;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

// ---------------- models & credits ----------------
function textModel(id) {
  const m = id && get("SELECT * FROM models WHERE id=? AND kind='text' AND enabled=1", id);
  return m || get("SELECT * FROM models WHERE kind='text' AND enabled=1 ORDER BY sort, id LIMIT 1") || { id: 0, name: 'default', credits: 100, upstream_id: null };
}
function videoModel(id) {
  const m = id && get("SELECT * FROM models WHERE id=? AND kind='video' AND enabled=1", id);
  return m || get("SELECT * FROM models WHERE kind='video' AND enabled=1 ORDER BY sort, id LIMIT 1");
}
// Text-model credits = task price x model multiplier (%)
const textCost = (key, p, n = 1) => Math.ceil(settingNum(key) * n * ((textModel(J(p.settings, {}).text_model_id).credits || 100) / 100));
function charge(userId, cost, reason, ref) {
  if (!cost) return null;
  if (balance(userId) < cost) { const e = new Error('insufficient_credits'); e.code = 402; throw e; }
  const idem = `${reason}:${ref}:${crypto.randomBytes(4).toString('hex')}`;
  addCredits(userId, -cost, reason, ref, idem);
  const refund = () => addCredits(userId, cost, 'refund', ref, 'refund:' + idem);
  refund.info = { userId, cost, ref, idem }; // kept in the task state so a restart can still refund
  return refund;
}

// ---------------- LLM helpers ----------------
function parseJSON(text) {
  const s = String(text || '').replace(/```(?:json)?/gi, '');
  const a = s.search(/[[{]/); if (a < 0) throw new Error('bad_json');
  const close = s[a] === '{' ? '}' : ']';
  const b = s.lastIndexOf(close); if (b <= a) throw new Error('bad_json');
  return JSON.parse(s.slice(a, b + 1));
}
async function askJSON(p, system, user, maxTokens = 4000) {
  const m = textModel(J(p.settings, {}).text_model_id);
  const opts = { userId: p.user_id, upstreamId: m.upstream_id || undefined, max_tokens: maxTokens, temperature: 0.7 };
  const msgs = [{ role: 'system', content: system }, { role: 'user', content: user }];
  let last;
  for (let i = 0; i < 2; i++) {
    const out = await up.llmText(i ? [...msgs, { role: 'user', content: 'Your previous reply was not valid JSON. Reply again with the JSON object only.' }] : msgs, opts);
    try { return parseJSON(out); } catch (e) { last = e; }
  }
  throw last;
}
const ROLE = 'You are a senior showrunner, screenwriter and director of vertical short dramas (micro-dramas) for global platforms such as Douyin, Kuaishou, ReelShort, DramaBox and TikTok. You adapt novels into tight, emotional, cliffhanger-driven episodes and you know screenplay format, shot grammar and AI video production. Output strict JSON only — no markdown, no comments.';
const langRule = (s) => `Write ALL human-readable text in ${LANG_NAMES[s.lang] || 'Simplified Chinese'}. Keep JSON keys and enum values in English. The field "prompt" is always in English.`;

// ---------------- project state helpers ----------------
const load = (id) => get('SELECT * FROM dr_projects WHERE id=?', id);
const save = (id, fields) => {
  const keys = Object.keys(fields);
  run(`UPDATE dr_projects SET ${keys.map((k) => k + '=?').join(', ')}, updated_at=? WHERE id=?`, ...keys.map((k) => (typeof fields[k] === 'string' ? fields[k] : JSON.stringify(fields[k]))), now(), id);
};
// The AI needs a while and the user may edit meanwhile: put a result into the current state, never into the copy read before the call.
function updateEpisode(id, no, fn) {
  const p = load(id); const eps = J(p && p.episodes, []); const ep = eps.find((e) => e.no === no);
  if (!ep) throw Object.assign(new Error('not_found'), { code: 404 });
  fn(ep); save(id, { episodes: eps });
}
const setBusy = (id, b) => save(id, { busy: b || {} });
// Run one background task per project; progress is stored so the UI can poll and the user can leave the page.
function assertIdle(p) { const b = J((load(p.id) || p).busy, {}); if (b.task && !b.error) { const e = new Error('busy'); e.code = 409; throw e; } }
// After a restart, a task that was running is gone: mark it interrupted (the user can retry) and refund what it charged.
for (const p of all("SELECT id, busy FROM dr_projects WHERE busy LIKE '%\"task\"%'")) {
  const b = J(p.busy, {}); if (!b.task || b.error) continue;
  const c = b.charged; if (c && c.cost) addCredits(c.userId, c.cost, 'refund', c.ref, 'refund:' + c.idem);
  save(p.id, { busy: { task: b.task, error: 'interrupted' } });
}
function runTask(p, task, total, fn, refund) {
  assertIdle(p);
  // charged = what to give back if the server stops now. Tasks billed per episode report each charge with tick.charged();
  // it is forgotten as soon as that episode is finished.
  let charged = refund && refund.info; let state = { task, done: 0, total };
  const write = (more) => { state = { ...state, ...more }; setBusy(p.id, { ...state, started: now(), charged }); };
  write();
  const tick = (done, label) => { if (!refund) charged = undefined; write({ done, label }); };
  tick.charged = (r) => { charged = r ? r.info : undefined; write(); };
  (async () => {
    try { await fn(tick); setBusy(p.id, {}); }
    catch (e) { console.error('director task', task, e); setBusy(p.id, { error: String(e.message || e.code || e).slice(0, 200), task }); }
  })();
}

// ---------------- 1. analyse the source ----------------
async function analyze(p, tick) {
  const s = J(p.settings, {}); const text = readSource(p);
  const parts = chunk(text);
  const summaries = [];
  if (parts.length > 1) {
    for (let i = 0; i < parts.length; i++) {
      const r = await askJSON(p, ROLE, `${langRule(s)}\nSummarise part ${i + 1}/${parts.length} of a novel for adaptation.\nJSON: {"summary":"<=180 words","events":["<=20 words each, in order"],"characters":[{"name":"","note":"who they are / what they do here"}],"locations":[""],"lines":["up to 3 memorable lines of dialogue, verbatim"]}\n\nTEXT:\n${parts[i]}`, 1500);
      summaries.push({ part: i, ...r });
      tick(i + 1, `${i + 1}/${parts.length}`);
    }
  }
  const material = parts.length > 1 ? summaries.map((x) => `[Part ${x.part}] ${x.summary}\nEvents: ${(x.events || []).join('; ')}`).join('\n\n').slice(0, 60000) : text;
  const a = await askJSON(p, ROLE, `${langRule(s)}\nAnalyse this ${parts.length > 1 ? 'novel (given as part summaries)' : 'story'} as a short-drama producer.
JSON: {"title":"","genre":"","logline":"one sentence: protagonist + want + obstacle + stakes","synopsis":"<=150 words","themes":[""],"tone":"","main_characters":[{"name":"","role":"protagonist|antagonist|love interest|support","arc":"<=25 words"}],"turning_points":["the 5-8 biggest reversals, in order"],"hooks":["moments strong enough to open an episode"],"cut_suggestions":"which subplots/characters to cut or merge for short drama","sensitive":["anything that may break platform rules: graphic violence, sex, minors, real people, politics"]}

MATERIAL:\n${material}`, 3000);
  const units = lengthUnits(text);
  save(p.id, { analysis: { ...a, units, parts: parts.length, summaries, recommendations: recommend(units), at: now() } });
}

// ---------------- 2. adaptation plan: bible + episode outline ----------------
function sourceDigest(p, maxChars = 30000) {
  const a = J(p.analysis, {}); const text = readSource(p);
  if (text.length <= maxChars) return text;
  const lines = (a.summaries || []).map((x) => `[Part ${x.part}] ${x.summary} Events: ${(x.events || []).join('; ')}`);
  return lines.join('\n').slice(0, maxChars);
}
const bibleBrief = (b) => JSON.stringify({ style: b.style, characters: (b.characters || []).map(({ id, name, role, look, costume, personality, voice }) => ({ id, name, role, look, costume, personality, voice })), locations: (b.locations || []).map(({ id, name, int_ext, description }) => ({ id, name, int_ext, description })) });
function craftRules(s) {
  const region = culture.promptBlock({ preset: s.region || 'global' }).split('\n')[0];
  return `SHORT-DRAMA CRAFT RULES:
- Episode 1 opens on conflict within the first 3 seconds (a slap, a betrayal, a reveal) — no slow exposition.
- Every episode ends on a cliffhanger or reversal that forces the next tap.
- Deliver a payoff ("爽点": humiliation repaid, secret revealed, status reversal) at least every 30-60 seconds of screen time.
- Clear goals and stakes; few characters on screen at once; merge or cut minor characters and subplots.
- Show, don't tell: emotion through action and short dialogue; voice-over only when it saves time.
- Vertical 9:16 framing favours faces and two-shots; avoid crowd scenes and expensive set pieces that AI video renders poorly.
- Never place minors in romantic, sexual or violent situations.
- Target audience culture (use for cultural sensitivity and taboos only; ignore live-streaming host instructions): ${region.replace(/^Audience & etiquette:\s*/, '')}`;
}
// casting / heritage choice from the project settings (prompt library ids, 'mixed' or 'auto')
function castLine(s) {
  const rule = 'In every character "look", state heritage, skin tone and hair texture concretely so every shot renders the same person; portray every background realistically and respectfully, never as a stereotype or caricature.';
  if (s.cast === 'mixed') return 'a deliberately diverse, multicultural cast whose mix fits the story world (different heritages, skin tones and hair textures among the main characters). ' + rule;
  const p = s.cast && s.cast !== 'auto' ? require('../prompts').promptOf(s.cast, 'en') : '';
  if (p) return `main cast: ${p} (supporting characters may differ where the story calls for it). ` + rule;
  return 'choose heritages that fit the story setting and the target audience region. ' + rule;
}
async function plan(p, tick) {
  const s = J(p.settings, {}); const a = J(p.analysis, {});
  const N = Math.max(1, Math.min(200, Number(s.episodes) || 1)); const S = Number(s.ep_seconds) || 90;
  const digest = sourceDigest(p);
  const bible = await askJSON(p, ROLE, `${langRule(s)}
Create the production bible for adapting this story into ${N} episode(s) of about ${S} seconds each (aspect ${s.aspect || '9:16'}).
Genre/style requested: ${s.genre || a.genre || 'keep the source genre'}. Tone: ${s.tone || a.tone || 'source tone'}.
Director's adaptation notes from the client (follow them, they override the source): ${s.notes || 'none'}
Casting & heritage: ${castLine(s)}
${craftRules(s)}
JSON: {"title":"","logline":"","synopsis":"<=150 words","style":{"visual":"look, era, colour palette, lighting — concrete, reusable in every video prompt","music":"","pace":""},
"characters":[{"id":"c1","name":"","role":"lead|support|minor","age":"","gender":"","look":"face, hair, build, distinctive marks — concrete and visual, consistent across all shots","costume":"default outfit","personality":"","voice":"pitch, tempo, accent","arc":""}],
"locations":[{"id":"s1","name":"","int_ext":"INT|EXT","time":"DAY|NIGHT|DUSK|DAWN","description":"concrete visual description"}],
"acts":[{"from_ep":1,"to_ep":1,"summary":"what happens in this stretch"}]}
At most 12 characters and 20 recurring locations.

SOURCE:\n${digest}`, 6000);
  bible.characters = (bible.characters || []).map((c, i) => ({ ...c, id: c.id || 'c' + (i + 1) }));
  bible.locations = (bible.locations || []).map((l, i) => ({ ...l, id: l.id || 's' + (i + 1) }));
  save(p.id, { bible });
  tick(1, 'bible');
  const episodes = [];
  const BATCH = 12;
  for (let from = 1; from <= N; from += BATCH) {
    const to = Math.min(N, from + BATCH - 1);
    const r = await askJSON(p, ROLE, `${langRule(s)}
Write the episode outline for episodes ${from}-${to} of ${N} (each ≈ ${S} s).
${craftRules(s)}
- Mark exactly one episode in the whole series as the paywall ("paywall": true) — the strongest cliffhanger around 10-15% into the series (for ${N} episodes: around episode ${Math.max(1, Math.round(N * 0.12))}). ${from > 1 ? 'Only mark it if it falls in this range.' : ''}
- Client notes: ${s.notes || 'none'}
BIBLE: ${bibleBrief(bible)}
ACTS: ${JSON.stringify(bible.acts || [])}
PREVIOUS EPISODES: ${episodes.slice(-6).map((e) => `${e.no}. ${e.title}: ${e.summary} (ends: ${e.cliffhanger})`).join('\n') || 'none'}
JSON: {"episodes":[{"no":${from},"title":"","summary":"<=70 words","hook":"what we see/hear in the first 3 seconds","beats":["3-6 beats"],"cliffhanger":"","paywall":false,"characters":["c1"],"locations":["s1"]}]}

SOURCE:\n${sourceDigest(p, 20000)}`, 5000);
    for (const e of r.episodes || []) if (e.no >= from && e.no <= to && !episodes.find((x) => x.no === e.no)) episodes.push(newEp(e, S));
    tick(1 + Math.ceil(to / BATCH), `${to}/${N}`);
  }
  for (let no = 1; no <= N; no++) if (!episodes.find((e) => e.no === no)) episodes.push(newEp({ no, title: '#' + no, summary: '' }, S));
  episodes.sort((x, y) => x.no - y.no);
  save(p.id, { episodes });
}
const newEp = (e, S) => ({ no: Number(e.no), title: e.title || '', summary: e.summary || '', hook: e.hook || '', beats: e.beats || [], cliffhanger: e.cliffhanger || '', paywall: !!e.paywall,
  characters: e.characters || [], locations: e.locations || [], target_seconds: S, script: null, shots: [] });

// Append N more episodes from a direction note ("续写")
async function extend(p, tick, count, note) {
  const s = J(p.settings, {}); const bible = J(p.bible, {}); const eps = J(p.episodes, []);
  const from = eps.length + 1; const to = eps.length + count; const S = Number(s.ep_seconds) || 90;
  const r = await askJSON(p, ROLE, `${langRule(s)}
Continue the series: write outlines for NEW episodes ${from}-${to} (each ≈ ${S} s), continuing from where the story stands.
Direction from the client for these new episodes: ${note || 'escalate the conflict naturally'}
${craftRules(s)}
BIBLE: ${bibleBrief(bible)}
STORY SO FAR: ${eps.slice(-10).map((e) => `${e.no}. ${e.title}: ${e.summary} (ends: ${e.cliffhanger})`).join('\n')}
If new characters or locations are needed, add them to "new_characters"/"new_locations" with new ids (c${(bible.characters || []).length + 1}…, s${(bible.locations || []).length + 1}…).
JSON: {"episodes":[{"no":${from},"title":"","summary":"","hook":"","beats":[],"cliffhanger":"","paywall":false,"characters":[],"locations":[]}],"new_characters":[],"new_locations":[]}`, 5000);
  const cur = load(p.id); if (!cur) throw new Error('not_found'); // the user may have edited while the AI was writing
  const cb = J(cur.bible, {}); const now_ = J(cur.episodes, []);
  cb.characters = [...(cb.characters || []), ...(r.new_characters || [])];
  cb.locations = [...(cb.locations || []), ...(r.new_locations || [])];
  eps.length = 0; eps.push(...now_);
  for (const e of r.episodes || []) if (e.no >= from && e.no <= to && !eps.find((x) => x.no === e.no)) eps.push(newEp(e, S));
  for (let no = from; no <= to; no++) if (!eps.find((e) => e.no === no)) eps.push(newEp({ no, title: '#' + no }, S));
  eps.sort((x, y) => x.no - y.no);
  save(p.id, { bible: cb, episodes: eps });
  tick(1);
}

// ---------------- 3. screenplay per episode ----------------
const SPEECH = { zh: '4 Chinese characters per second', ja: '6 kana/kanji per second', ko: '5 syllables per second', en: '2.5 words per second' };
async function script(p, no, note) {
  const s = J(p.settings, {}); const bible = J(p.bible, {}); const eps = J(p.episodes, []);
  const ep = eps.find((e) => e.no === no); if (!ep) throw new Error('not_found');
  const prev = eps.find((e) => e.no === no - 1); const next = eps.find((e) => e.no === no + 1);
  const r = await askJSON(p, ROLE, `${langRule(s)}
Write the screenplay for episode ${no} "${ep.title}" — target ${ep.target_seconds} seconds of screen time.
${craftRules(s)}
SCREENPLAY RULES:
- Scene headings: INT/EXT + location + DAY/NIGHT; use the bible location ids.
- Total dialogue must fit the duration (speaking rate about ${SPEECH[s.lang] || '2.5 words per second'}); leave ~30% of the time for silent action and reactions.
- Short lines (max ~2 sentences each). Parentheticals only for essential delivery notes.
- No camera directions — that is the storyboard's job.
- Start with the episode hook; end exactly on the cliffhanger.
${note ? 'REVISION NOTES from the client (apply them): ' + note : ''}
BIBLE: ${bibleBrief(bible)}
THIS EPISODE: ${JSON.stringify({ title: ep.title, summary: ep.summary, hook: ep.hook, beats: ep.beats, cliffhanger: ep.cliffhanger })}
PREVIOUS EPISODE ENDED: ${prev ? prev.cliffhanger || prev.summary : 'series start'}
NEXT EPISODE: ${next ? next.summary : 'series end'}
${ep.script && note ? 'CURRENT DRAFT: ' + JSON.stringify(ep.script).slice(0, 12000) : ''}
JSON: {"scenes":[{"location_id":"s1","heading":"INT. ... - NIGHT","characters":["c1"],"blocks":[{"t":"action","text":""},{"t":"dialogue","char":"c1","paren":"","text":"","vo":false}]}]}

SOURCE (for flavour and lines worth keeping):\n${sourceDigest(p, 12000)}`, 5000);
  const text = { scenes: (r.scenes || []).map((sc, i) => ({ id: String(i + 1), ...sc, blocks: (sc.blocks || []).filter((b) => b && b.text) })), at: now() };
  updateEpisode(p.id, no, (e) => { e.script = text; e.shots = e.shots || []; });
}

// ---------------- 4. storyboard per episode ----------------
const shotId = () => crypto.randomBytes(4).toString('hex');
async function storyboard(p, no, vm) {
  const s = J(p.settings, {}); const bible = J(p.bible, {}); const eps = J(p.episodes, []);
  const ep = eps.find((e) => e.no === no); if (!ep || !ep.script) throw new Error('script_required');
  const MAX = Math.max(3, Number(vm?.max_sec) || 15);
  const r = await askJSON(p, ROLE, `${langRule(s)}
Break episode ${no} into a shot list (storyboard) for AI video generation. Target total ≈ ${ep.target_seconds} s. Aspect ${s.aspect || '9:16'}.
HARD LIMIT: every shot is at most ${MAX} seconds (the video model's maximum clip length) and at least 2 seconds.
DIRECTING RULES:
- Rhythm: most drama shots 3-6 s; dialogue exchanges as shot/reverse-shot; hold longer only for a continuous action or an emotional beat.
- The first shot is the hook; the last shot lands the cliffhanger (often a close-up reaction or a reveal).
- Establish each new location once with a wide shot (els/ls), then go closer; emotional peaks in cu/ecu.
- Respect the 180-degree rule and eyelines; keep screen direction consistent within a scene.
- A shot's dialogue must be speakable within its duration (≈ ${SPEECH[s.lang] || '2.5 words per second'}).
- Few characters per shot (ideally 1-2) for consistent AI likeness.
- "prompt": a self-contained English prompt for an image/reference-to-video model: who (character name + their look and costume from the bible), what they do second by second, facial expression, setting (location description), lighting and colour (from style.visual), camera size/angle/movement, ${s.aspect || '9:16'} vertical framing, cinematic, realistic. No text overlays, no subtitles.
Enums — size: ${SHOT_SIZES.join('|')}; angle: ${ANGLES.join('|')}; move: ${MOVES.join('|')}; transition: ${TRANSITIONS.join('|')}.
BIBLE: ${bibleBrief(bible)}
SCREENPLAY: ${JSON.stringify(ep.script.scenes).slice(0, 16000)}
JSON: {"shots":[{"scene":"1","location_id":"s1","characters":["c1"],"size":"ms","angle":"eye","move":"static","duration":4,"visual":"what the audience sees","dialogue":[{"char":"c1","text":""}],"sound":"sfx / music cue","transition":"cut","prompt":""}]}`, 7000);
  const shots = [];
  for (const x of r.shots || []) {
    const base = {
      scene: String(x.scene || ''), location_id: x.location_id || '', characters: Array.isArray(x.characters) ? x.characters.slice(0, 4) : [],
      size: SHOT_SIZES.includes(x.size) ? x.size : 'ms', angle: ANGLES.includes(x.angle) ? x.angle : 'eye', move: MOVES.includes(x.move) ? x.move : 'static',
      visual: x.visual || '', dialogue: Array.isArray(x.dialogue) ? x.dialogue.filter((d) => d && d.text) : [], sound: x.sound || '',
      transition: TRANSITIONS.includes(x.transition) ? x.transition : 'cut', prompt: x.prompt || x.visual || '', refs: null,
    };
    let d = Math.max(2, Number(x.duration) || 4);
    // Enforce the model limit: split an over-long shot into continuous parts.
    const n = Math.ceil(d / MAX);
    for (let i = 0; i < n; i++) shots.push({ ...base, id: shotId(), duration: Math.round(Math.min(MAX, d / n) * 2) / 2, part: n > 1 ? `${i + 1}/${n}` : '', dialogue: i === 0 ? base.dialogue : [] });
  }
  updateEpisode(p.id, no, (e) => { e.shots = shots; e.storyboard_model = vm ? vm.id : null; e.storyboard_at = now(); });
}

// ---------------- 5. reference images & shot video ----------------
// Pick up to 9 reference images for a shot: primary image of each character in it, the location, then extra angles.
function refsFor(p, shot) {
  if (Array.isArray(shot.refs) && shot.refs.length) return shot.refs.slice(0, MAX_REFS);
  const refs = all('SELECT * FROM dr_refs WHERE project_id=? ORDER BY is_primary DESC, id', p.id);
  const ents = [...(shot.characters || []), shot.location_id].filter(Boolean);
  const out = [];
  for (const e of ents) { const r = refs.find((x) => x.entity === e); if (r) out.push(r.id); }
  for (const e of ents) for (const r of refs.filter((x) => x.entity === e)) if (!out.includes(r.id)) out.push(r.id);
  return out.slice(0, MAX_REFS);
}
// The references actually sent for a shot, tagged the way the model wants them named (@Image1 / Image 1 / reference image 1).
// Images and videos are counted separately (Seedance, Wan); library assets ("lib:<id>") count as images.
const isVid = (f) => /\.(mp4|mov|m4v|webm)$/i.test(String(f || ''));
function refTags(p, shot, vm) {
  const b = J(p.bible, {});
  const name = (e) => { const c = (b.characters || []).find((x) => x.id === e); if (c) return `${c.name} (character)`; const l = (b.locations || []).find((x) => x.id === e); return l ? `${l.name} (location)` : e; };
  let ni = 0, nv = 0;
  return refsFor(p, shot).map((id) => get('SELECT entity,file FROM dr_refs WHERE id=?', id)).filter(Boolean)
    .map((r) => { const v = isVid(r.file); return `${PG.refTag(vm, v ? ++nv : ++ni, v ? 'video' : 'image')} = ${name(r.entity)}`; });
}
// prompt text for one model: the version optimised for that model when there is one, else the generic prompt
const promptFor = (shot, vm) => (vm && shot.prompts?.[vm.id]?.text) || shot.prompt;
function shotPrompt(p, shot, vm) {
  const b = J(p.bible, {}); const s = J(p.settings, {});
  const cast = (shot.characters || []).map((id) => (b.characters || []).find((c) => c.id === id)).filter(Boolean);
  const loc = (b.locations || []).find((l) => l.id === shot.location_id);
  const tags = refTags(p, shot, vm);
  if (vm && shot.prompts?.[vm.id]?.text) { // already written for this model: only add the reference map, pose and frame
    const parts = [shot.prompts[vm.id].text];
    if (tags.length) parts.push('References: ' + tags.join('; '));
    if (shot.pose?.id) parts.push('Match the body pose shown in the pose reference image (a mannequin figure); keep the characters\' real appearance from their own reference images.');
    parts.push(`${s.aspect || '9:16'} frame, no on-screen text.`);
    return parts.join('\n').slice(0, 3800);
  }
  const parts = [shot.prompt];
  if (tags.length) parts.push('References: ' + tags.join('; '));
  if (cast.length) parts.push('Characters (match the reference images exactly): ' + cast.map((c) => `${c.name} — ${c.look || ''}; wearing ${c.costume || ''}`).join(' | '));
  if (loc) parts.push(`Setting: ${loc.name}, ${loc.description || ''}`);
  if (b.style?.visual) parts.push('Look: ' + b.style.visual);
  if (shot.dialogue?.length) parts.push('Spoken lines: ' + shot.dialogue.map((d) => `${(cast.find((c) => c.id === d.char) || {}).name || ''}: "${d.text}"`).join(' '));
  if (shot.pose?.id) parts.push('Match the body pose shown in the pose reference image (a mannequin figure); keep the characters\' real appearance from their own reference images.');
  parts.push(`${s.aspect || '9:16'} frame, consistent faces and costumes, no on-screen text.`);
  return parts.join('\n').slice(0, 3800);
}
// ---------------- 4b. rewrite shot prompts for one video model ----------------
// The storyboard writes one generic prompt per shot; each model family has its own prompt grammar
// (Seedance @Image tags, Wan "Image 1", MiniMax plain-language camera). The result is kept per model in shot.prompts[model_id].
async function optimizePrompts(p, no, vm, shotIds) {
  const b = J(p.bible, {}); const eps = J(p.episodes, []);
  const ep = eps.find((e) => e.no === no); if (!ep || !ep.shots?.length) throw Object.assign(new Error('storyboard_required'), { code: 400 });
  const shots = ep.shots.filter((x) => !shotIds || shotIds.includes(x.id));
  if (!shots.length) throw Object.assign(new Error('not_found'), { code: 404 });
  const cname = (id) => (b.characters || []).find((c) => c.id === id)?.name || id;
  const brief = shots.map((x) => ({ id: x.id, duration: x.duration, size: x.size, angle: x.angle, move: x.move, visual: x.visual, sound: x.sound,
    characters: (x.characters || []).map(cname), location: (b.locations || []).find((l) => l.id === x.location_id)?.name || '',
    dialogue: (x.dialogue || []).map((d) => ({ speaker: cname(d.char), text: d.text })), references: refTags(p, x, vm), current_prompt: x.prompt }));
  const r = await askJSON(p, ROLE, `OPTIMIZE PROMPTS FOR ${vm.name} (STYLE: ${vm.prompt_style || 'generic'})
Rewrite the video-generation prompt of every shot below so that it gets the best result from this model. Follow the GUIDE strictly.
Keep each shot's story content, characters, dialogue (original language) and duration; do not add new events, characters or text overlays.
Each prompt must stand alone (no "same as previous shot"). Name references exactly with the tags given in "references".
GUIDE:
${PG.guideOf(vm)}
LOOK: ${b.style?.visual || ''}
CHARACTERS: ${(b.characters || []).map((c) => `${c.name} — ${c.look || ''}; costume: ${c.costume || ''}`).join(' | ')}
LOCATIONS: ${(b.locations || []).map((l) => `${l.name} — ${l.description || ''}`).join(' | ')}
ASPECT: ${J(p.settings, {}).aspect || '9:16'}
SHOTS: ${JSON.stringify(brief).slice(0, 16000)}
JSON: {"shots":[{"id":"","prompt":""}]}`, 6000);
  const fresh = J(load(p.id).episodes, []); const fep = fresh.find((e) => e.no === no);
  let n = 0;
  for (const x of r.shots || []) {
    const sh = (fep.shots || []).find((y) => y.id === x.id);
    if (!sh || !shots.some((y) => y.id === x.id) || !String(x.prompt || '').trim()) continue;
    sh.prompts = { ...(sh.prompts || {}), [vm.id]: { text: String(x.prompt).trim().slice(0, 3000), at: now() } }; n++;
  }
  if (!n) throw Object.assign(new Error('optimize_failed'), { code: 502 });
  save(p.id, { episodes: fresh });
  return n;
}

// Shot price = seconds (rounded up) x model credits/s x resolution multiplier
const shotCost = (vm, shot, resMult = 100) => Math.ceil(Math.ceil(Number(shot.duration) || 1) * (Number(vm.credits) || 0) * resMult / 100);

module.exports = { updateEpisode, optimizePrompts, promptFor, refTags, askJSON, assertIdle, DIR, sourcePath, readSource, lengthUnits, recommend, compression, load, save, runTask, analyze, plan, extend, script, storyboard,
  refsFor, shotPrompt, shotCost, textModel, videoModel, textCost, charge, chunk, MAX_REFS, SHOT_SIZES, ANGLES, MOVES, TRANSITIONS };
