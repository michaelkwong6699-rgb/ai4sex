// Room runtime ("director"): queue -> priority pick -> speak sentence by sentence -> stage clients.
const { all, get, run, now, J, settingNum, balance, addCredits } = require('../db');
const nlu = require('./nlu');
const brain = require('./brain');
const kb = require('./kb');
const up = require('./upstream');
const { lines, fill, pickOne } = require('./lines');
const SONG_WORDS = ['点歌', '點歌', '播放', '来一首', '來一首', '唱', 'play', 'song', 'sing', 'lagu', 'putar', 'nyanyi', 'bài hát', 'เพลง', '曲', '歌って', '노래', 'canción', 'pon', 'chanson', 'joue'];

const DEFAULT_CONFIG = {
  lang: 'zh', follow_viewer_lang: false, platform: '',
  welcome: { enabled: true, mode: 'template', style: '', nick_max: 8, new: [], back: [], merge_window: 3, max_per_min: 6 },
  music: { enabled: true, max_per_10min: 3 },
  culture: { preset: 'global', notes: '' },
  read_aloud: { enabled: true, ratio: 0.3, with_comment: true, max_chars: 40 },
  answer: { mode: 'questions_plus_chat', max_per_min: 8 },
  gift_interrupt_credits: 100,
  idle_after: 15,
  idle_topics: [],
  commands: [], // [{keyword, action, reply}]
  triggers: { enter: { mode: 'random', tag: 'wave' }, gift: { mode: 'random', tag: 'heart' }, question: { mode: 'random', tag: 'nod' }, idle: { mode: 'random', tag: 'idle_small', every_min: 20, every_max: 40 } },
  kb_policy: 'kb_first',
  speed: 1,
  ingest: { key: '', ack_at: 0 }, // comment bridge for third-party tools; only changed via /rooms/:id/ingest
};
const merge = (a, b) => {
  const o = { ...a };
  for (const [k, v] of Object.entries(b || {})) o[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? merge(a[k], v) : v;
  return o;
};

const rooms = new Map();

class Room {
  constructor(id) {
    this.id = id;
    this.clients = new Set(); // {ws, role}
    this.queue = [];
    this.speaking = null; // {uid, until}
    this.abort = null;
    this.history = [];
    this.answerTimes = [];
    this.welcomeTimes = [];
    this.lastSpoke = now();
    this.nextIdleAction = now() + 20000;
    this.seqIdx = {};
    this.uidSeq = 0;
    this.reload();
    this.timer = setInterval(() => this.tick().catch((e) => console.error('[room]', e)), 250);
  }
  reload() {
    this.row = get('SELECT * FROM rooms WHERE id=?', this.id);
    if (!this.row) return;
    this.config = merge(DEFAULT_CONFIG, J(this.row.config, {}));
    this.ch = get('SELECT * FROM characters WHERE id=?', this.row.character_id) || { name: 'Host', persona: '', kb_ids: '[]' };
    this.kbIds = J(this.ch.kb_ids, []);
    this.clips = all("SELECT id,tag,file,weight,name,keywords,original_audio FROM clips WHERE character_id=? AND status='ready' AND file<>'' AND enabled=1 ORDER BY sort, id", this.ch.id || 0);
    this.songs = all('SELECT id,name,file,duration,keywords FROM songs WHERE user_id=? AND enabled=1', this.row.user_id);
    this.songTimes = this.songTimes || [];
    this.primary = (all('SELECT file FROM ref_images WHERE character_id=? ORDER BY is_primary DESC, id ASC', this.ch.id || 0).find((x) => !/\.(mp4|mov|m4v|webm)$/i.test(x.file)) || {}).file || '';
    this.terms = kb.terms(this.kbIds);
    this.broadcast(this.stageInfo(), 'all');
  }
  get live() { return this.row && this.row.status === 'live'; }
  stageInfo() {
    const tags = {};
    for (const c of this.clips || []) (tags[c.tag] ||= []).push('/media/uploads/' + c.file);
    return { type: 'stage', room: this.id, name: this.row?.name, character: this.ch?.name, primary: this.primary ? '/media/uploads/' + this.primary : '',
      idle: tags.idle || [], live: this.live, lang: this.config?.lang, speed: this.config?.speed, voice: this.ch?.voice || '' };
  }
  actionTags() { return [...new Set((this.clips || []).map((c) => c.tag).filter((t) => t !== 'idle'))]; }
  resolveClip(tag, mode = 'random') {
    if (!tag) return null;
    const list = (this.clips || []).filter((c) => c.tag === tag);
    if (!list.length) return null;
    let c;
    if (mode === 'sequence') { const i = (this.seqIdx[tag] = ((this.seqIdx[tag] ?? -1) + 1) % list.length); c = list[i]; }
    else if (mode === 'fixed') c = list[0];
    else {
      const total = list.reduce((a, x) => a + (x.weight || 1), 0);
      let r = Math.random() * total;
      c = list.find((x) => (r -= x.weight || 1) <= 0) || list[0];
      if (list.length > 1 && c.id === this.lastClip) c = list.find((x) => x.id !== c.id);
    }
    this.lastClip = c.id;
    return { url: '/media/uploads/' + c.file, audio: !!c.original_audio };
  }
  // "文案匹配": play a trigger action when the spoken sentence contains its name or keywords (e.g. 比心, wave, 鞠躬)
  matchClip(text) {
    const low = String(text || '').toLowerCase();
    const hits = (this.clips || []).filter((c) => c.tag !== 'idle' && [c.name, ...String(c.keywords || '').split(/[,，\s]+/)].some((k) => k && k.length >= 2 && low.includes(k.toLowerCase())));
    if (!hits.length) return null;
    const c = hits[Math.floor(Math.random() * hits.length)];
    return { url: '/media/uploads/' + c.file, audio: !!c.original_audio };
  }
  nick(name) { const n = this.config.welcome.nick_max || 0; const a = [...String(name || '')]; return n && a.length > n ? a.slice(0, n).join('') : a.join(''); }
  findSong(text) {
    const low = String(text || '').toLowerCase();
    const asked = SONG_WORDS.some((w) => low.includes(w));
    for (const s of this.songs || []) {
      const keys = [s.name, ...String(s.keywords || '').split(/[,，]+/)].map((k) => k.trim().toLowerCase()).filter((k) => k.length >= 2);
      if (keys.some((k) => low.includes(k)) && (asked || keys.includes(low.trim()))) return s;
    }
    return null;
  }
  triggerClip(name) { const t = this.config.triggers[name]; return t ? this.resolveClip(t.tag, t.mode) : null; }

  broadcast(msg, role = 'all') {
    const s = JSON.stringify(msg);
    for (const c of this.clients) if (role === 'all' || c.role === role || (role === 'stage' && c.role === 'viewer')) { try { c.ws.send(s); } catch {} }
  }
  feed(msg) { this.broadcast(msg, 'console'); }

  // ---------- lifecycle ----------
  start() {
    if (this.billTimer) return; // already live: a second start would bill every minute twice
    if (!this.live) run("UPDATE rooms SET status='live', started_at=? WHERE id=?", now(), this.id); // live without a timer = resuming after a restart
    this.reload();
    this.lastSpoke = now();
    this.liveMinute = Math.max(0, Math.floor((now() - (this.row.started_at || now())) / 60000)); // a minute paid before the restart is not charged again
    this.chargeMinute();
    if (!this.live) return; // no credits left
    this.billTimer = setInterval(() => this.chargeMinute(), 60000);
    this.feed({ type: 'state', live: true });
  }
  stop(reason = '') {
    run("UPDATE rooms SET status='idle' WHERE id=?", this.id);
    clearInterval(this.billTimer); this.billTimer = null;
    this.interrupt();
    this.queue = [];
    this.reload();
    this.feed({ type: 'state', live: false, reason });
  }
  chargeMinute() {
    const cost = settingNum('credits_per_live_minute');
    if (!cost || !this.live) return;
    const owner = this.row.user_id;
    if (balance(owner) < cost) return this.stop('insufficient_credits');
    addCredits(owner, -cost, 'live_minute', this.id, `live:${this.id}:${this.row.started_at}:${this.liveMinute++}`);
  }

  // ---------- input ----------
  push(ev) {
    if (!this.live && !['operator_say', 'operator_ask'].includes(ev.type)) return { ok: false, error: 'not_live' };
    const e = { platform: 'site', type: 'comment', name: 'guest', text: '', ...ev, ts: now() };
    e.name = String(e.name).slice(0, 40) || 'guest';
    e.text = String(e.text ?? '').slice(0, 1000);
    if (e.gift != null) e.gift = String(e.gift).slice(0, 80);
    if (e.type === 'comment' || e.type === 'operator_ask') Object.assign(e, nlu.understand(e.text, { terms: this.terms, commands: this.config.commands }));
    if (e.type === 'comment' && this.config.music.enabled && e.category !== 'unsafe' && e.category !== 'spam') { const song = this.findSong(e.corrected); if (song) { e.category = 'song'; e.song = song; } }
    if (e.type === 'enter') {
      const v = get('SELECT visits FROM viewers WHERE room_id=? AND name=?', this.id, e.name);
      run('INSERT INTO viewers(room_id,name,visits,last_seen) VALUES(?,?,1,?) ON CONFLICT(room_id,name) DO UPDATE SET visits=visits+1, last_seen=excluded.last_seen', this.id, e.name, now());
      e.visits = (v?.visits || 0) + 1;
    }
    if (e.type === 'gift') run('INSERT INTO viewers(room_id,name,visits,gifts,last_seen) VALUES(?,?,1,?,?) ON CONFLICT(room_id,name) DO UPDATE SET gifts=gifts+excluded.gifts', this.id, e.name, e.value || 0, now());
    const r = run('INSERT INTO events(room_id,platform,type,name,text,corrected,category,decision,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
      this.id, e.platform, e.type, e.name, e.original || e.text || e.gift || '', e.corrected || '', e.category || '', 'queued', now());
    e.id = Number(r.lastInsertRowid);
    if (e.category === 'unsafe' || e.category === 'spam') {
      this.feed({ type: 'event', event: { id: e.id, type: e.type, name: e.name, text: e.original || '', category: e.category, decision: 'drop', platform: e.platform } });
      run('UPDATE events SET decision=? WHERE id=?', 'drop', e.id);
      return { ok: true, dropped: true };
    }
    if (e.type === 'operator_say' || e.type === 'operator_ask') this.feed({ type: 'event', event: { id: e.id, type: e.type, name: e.name, text: e.original || e.text, category: e.type === 'operator_ask' ? 'question' : 'chat', decision: 'queued', platform: 'console' } });
    if (e.type === 'operator_say') { this.interrupt(); this.say('operator', [{ text: e.text, emotion: 'calm', action: e.action || null }], e); this.decide(e, 'say'); return { ok: true }; }
    if (e.type === 'operator_ask') { this.interrupt(); this.decide(e, 'answer'); this.answer({ ...e, category: 'question' }, [e]); return { ok: true }; }
    this.queue.push(e);
    this.broadcast({ type: 'chat', kind: e.type, name: e.name, text: e.type === 'comment' ? e.original : e.gift || '' }, 'viewer');
    this.feed({ type: 'event', event: { id: e.id, type: e.type, name: e.name, text: e.original || e.text || '', corrected: e.corrected !== e.original ? e.corrected : '', category: e.category || e.type, gift: e.gift, platform: e.platform } });
    if (e.type === 'gift' && (e.value || 0) >= this.config.gift_interrupt_credits && this.speaking) this.interrupt();
    return { ok: true };
  }
  decide(e, d) {
    run('UPDATE events SET decision=? WHERE id=?', d, e.id);
    this.feed({ type: 'decision', id: e.id, decision: d });
  }

  // ---------- director ----------
  budgetN(arr, max, win) { const t = now() - win; while (arr.length && arr[0] < t) arr.shift(); return arr.length < max; }
  budget(arr, max) { const t = now() - 60000; while (arr.length && arr[0] < t) arr.shift(); return arr.length < max; }
  async tick() {
    if (!this.live) return;
    const t = now();
    // expire stale events
    this.queue = this.queue.filter((e) => {
      const ttl = e.type === 'enter' ? 10000 : e.type === 'gift' ? 60000 : 30000;
      if (t - e.ts > ttl) { this.decide(e, 'expired'); return false; }
      return true;
    });
    if (this.speaking) {
      if (t > this.speaking.until) this.finish(this.speaking.uid);
      return;
    }
    const c = this.config;
    const take = (pred) => { const i = this.queue.findIndex(pred); return i < 0 ? null : this.queue.splice(i, 1)[0]; };

    // 1. gifts
    const gift = take((e) => e.type === 'gift');
    if (gift) {
      const L = lines(this.langFor(gift));
      this.decide(gift, 'thank');
      return this.say('gift', [{ text: fill(L.gift, { name: this.nick(gift.name), gift: gift.gift || '' }), emotion: 'excited', clip: this.triggerClip('gift') }], gift);
    }
    // 1b. song requests ("点歌")
    const req = take((e) => e.category === 'song');
    if (req) {
      if (!this.budgetN(this.songTimes, c.music.max_per_10min, 600000)) { this.decide(req, 'skip'); return; }
      this.songTimes.push(t);
      this.decide(req, 'song');
      return this.playSong(req.song, req);
    }
    // 2. keyword commands
    const cmd = take((e) => e.category === 'command');
    if (cmd) {
      const def = c.commands.find((x) => cmd.corrected.toLowerCase().includes(String(x.keyword).toLowerCase())) || {};
      this.decide(cmd, 'command');
      return this.say('command', [{ text: fill(def.reply || '', { name: cmd.name }), emotion: 'happy', clip: this.resolveClip(def.action, 'random') }], cmd);
    }
    // 3. questions (merge similar ones)
    const qs = this.queue.filter((e) => e.category === 'question');
    const wantQ = c.answer.mode !== 'off';
    if (wantQ && qs.length && this.budget(this.answerTimes, c.answer.max_per_min)) {
      const q = qs[0];
      if (c.answer.mode === 'mentions' && !q.text.includes('@')) { this.queue.splice(this.queue.indexOf(q), 1); this.decide(q, 'skip'); return; }
      const group = qs.filter((x) => x === q || nlu.similarity(x.corrected, q.corrected) >= 0.45);
      this.queue = this.queue.filter((x) => !group.includes(x));
      group.forEach((x, i) => this.decide(x, i ? 'merged' : 'answer'));
      this.answerTimes.push(t);
      return this.answer(q, group);
    }
    // 4. welcomes (merged within window)
    const enters = this.queue.filter((e) => e.type === 'enter');
    if (c.welcome.enabled && enters.length && (t - enters[0].ts > c.welcome.merge_window * 1000 || enters.length >= 3)) {
      this.queue = this.queue.filter((e) => e.type !== 'enter');
      if (!this.budget(this.welcomeTimes, c.welcome.max_per_min)) { enters.forEach((e) => this.decide(e, 'skip')); return; }
      this.welcomeTimes.push(t);
      enters.forEach((e) => this.decide(e, 'welcome'));
      const L = lines(c.lang);
      const names = enters.slice(0, 3).map((e) => this.nick(e.name));
      if (c.welcome.mode === 'ai' && up.hasCap('llm')) {
        const back = enters.length === 1 && enters[0].visits > 1;
        const gen = brain.generate({ cultureCfg: c.culture, ch: this.ch, lang: c.lang, task: 'welcome', userText: `${enters.length} viewer(s) just joined: ${names.join(', ')}${back ? ` (returning, visit #${enters[0].visits})` : ''}. Welcome them in ONE short sentence using their names. Style: ${c.welcome.style || 'warm and natural'}.`,
          history: [], kbIds: [], actionTags: this.actionTags(), userId: this.row.user_id, signal: this.newAbort() });
        const clip = this.triggerClip('enter');
        if (clip) this.broadcast({ type: 'action', clip }, 'stage');
        return this.sayStream('welcome', gen, enters[0], null, null);
      }
      let text;
      if (enters.length === 1) {
        const e = enters[0];
        const back = e.visits > 1;
        const custom = back ? c.welcome.back : c.welcome.new;
        text = fill(pickOne(custom && custom.length ? custom : back ? L.welcome_back : L.welcome_new), { name: this.nick(e.name), visits: e.visits });
      } else if (enters.length <= 3) text = fill(pickOne(L.welcome_new), { name: names.join(this.sep()) });
      else text = fill(L.welcome_many, { names: names.join(this.sep()), n: enters.length });
      return this.say('welcome', [{ text, emotion: 'happy', clip: this.triggerClip('enter') }], enters[0]);
    }
    // 5. read aloud / chat reply
    const chat = take((e) => e.category === 'chat' || e.category === 'praise');
    if (chat) {
      const r = c.read_aloud;
      if (r.enabled && Math.random() < r.ratio) {
        this.decide(chat, 'read');
        return this.readAloud(chat);
      }
      if (c.answer.mode === 'questions_plus_chat' && chat.category === 'praise' && this.budget(this.answerTimes, c.answer.max_per_min)) {
        this.answerTimes.push(t);
        this.decide(chat, 'answer');
        return this.answer(chat, [chat]);
      }
      this.decide(chat, 'skip');
      return;
    }
    // 6. idle: small random action, then a topic after idle_after seconds
    if (t > this.nextIdleAction) {
      const tr = c.triggers.idle || {};
      const clip = this.resolveClip(tr.tag, tr.mode);
      if (clip) this.broadcast({ type: 'action', clip }, 'stage');
      this.nextIdleAction = t + 1000 * ((tr.every_min || 20) + Math.random() * ((tr.every_max || 40) - (tr.every_min || 20)));
    }
    if (c.idle_after && t - this.lastSpoke > c.idle_after * 1000) return this.idleTopic();
  }
  sep(lang = this.config.lang) { return ['zh', 'ja'].includes(lang) ? '、' : ', '; }
  langFor(e) { return this.config.follow_viewer_lang && e && e.lang ? e.lang : this.config.lang; }

  async answer(q, group) {
    const lang = this.langFor(q);
    const L = lines(lang);
    const names = [...new Set(group.map((g) => this.nick(g.name)))];
    const merged = names.length > 1;
    const user = merged
      ? `Several viewers (${names.join(', ')}) asked: ${group.map((g) => g.corrected).join(' / ')}`
      : `Viewer ${q.name} ${q.category === 'question' ? 'asks' : 'says'}: ${q.corrected}`;
    const qclip = this.triggerClip('question');
    if (qclip) this.broadcast({ type: 'action', clip: qclip }, 'stage'); // instant "listening" reaction hides LLM latency
    const prefix = merged ? fill(L.merged, { names: names.slice(0, 3).join(this.sep(lang)) }) : '';
    const gen = brain.generate({ cultureCfg: this.config.culture, ch: this.ch, lang, task: 'answer|' + q.name, userText: user, history: this.history, kbIds: this.kbIds,
      policy: this.config.kb_policy, actionTags: this.actionTags(), userId: this.row.user_id, platform: this.config.platform, signal: this.newAbort() });
    await this.sayStream('answer', gen, q, prefix, user);
  }
  async readAloud(e) {
    const r = this.config.read_aloud;
    const L = lines(this.langFor(e));
    const text = e.corrected.length > r.max_chars ? e.corrected.slice(0, r.max_chars) + '…' : e.corrected;
    const first = { text: fill(L.read, { name: this.nick(e.name), text }), emotion: 'happy', clip: null };
    if (!r.with_comment || !up.hasCap('llm')) return this.say('read', [first], e);
    const gen = brain.generate({ cultureCfg: this.config.culture, ch: this.ch, lang: this.langFor(e), task: 'read|' + e.name, userText: `Viewer ${e.name} wrote: "${e.corrected}". Reply with ONE short friendly reaction sentence.`,
      history: [], kbIds: [], actionTags: this.actionTags(), userId: this.row.user_id, signal: this.newAbort() });
    await this.sayStream('read', gen, e, null, null, [first]);
  }
  async idleTopic() {
    this.lastSpoke = now();
    const L = lines(this.config.lang);
    const custom = this.config.idle_topics.filter(Boolean);
    if (!up.hasCap('llm')) return this.say('idle', [{ text: pickOne(custom.length ? custom : L.idle), emotion: 'calm' }], null);
    const topic = custom.length ? pickOne(custom) : 'something interesting related to your persona or your reference material';
    const gen = brain.generate({ cultureCfg: this.config.culture, ch: this.ch, lang: this.config.lang, task: 'idle', userText: `No one is chatting right now. Start a short, engaging talking point about: ${topic}. End with a question to the audience.`,
      history: this.history, kbIds: this.kbIds, policy: 'kb_first', actionTags: this.actionTags(), userId: this.row.user_id, signal: this.newAbort() });
    await this.sayStream('idle', gen, null, null, null);
  }

  // ---------- output ----------
  newAbort() { this.abort = new AbortController(); return this.abort.signal; }
  interrupt() {
    if (this.abort) this.abort.abort();
    this.abort = null;
    if (this.speaking) { this.broadcast({ type: 'interrupt' }, 'stage'); this.speaking = null; }
  }
  begin() {
    const uid = ++this.uidSeq;
    this.speaking = { uid, until: now() + 60000, est: 0 };
    return uid;
  }
  async emit(uid, kind, s, ev, index) {
    if (!this.speaking || this.speaking.uid !== uid) return false;
    const clip = s.clip !== undefined ? s.clip : this.resolveClip(s.action, 'random') || this.matchClip(s.text);
    const audio = await up.tts(s.text, { voice: this.ch.voice, speed: this.config.speed, userId: this.row.user_id });
    if (!this.speaking || this.speaking.uid !== uid) return false;
    const cite = (s.cites || []).map((n) => s.material && s.material[n - 1] && s.material[n - 1].title).filter(Boolean)[0] || '';
    this.broadcast({ type: 'say', uid, kind, text: s.text, emotion: s.emotion, clip, audio, cite, lang: this.config.lang, first: index === 0 }, 'stage');
    if (index === 0 && ev) run('INSERT INTO utterances(room_id,kind,text,emotion,action,cite,latency_ms,created_at) VALUES(?,?,?,?,?,?,?,?)',
      this.id, kind, s.text, s.emotion, s.action || '', cite, now() - ev.ts, now());
    this.feed({ type: 'say', kind, text: s.text, emotion: s.emotion, cite, latency: index === 0 && ev ? now() - ev.ts : null, tts: audio ? 'api' : 'browser' });
    this.speaking.est += 1500 + s.text.length * (/[぀-鿿가-힯฀-๿]/.test(s.text) ? 260 : 75) / (this.config.speed || 1);
    return true;
  }
  close(uid) {
    if (!this.speaking || this.speaking.uid !== uid) return;
    this.speaking.until = now() + this.speaking.est + 4000; // safety timeout if no stage reports "done"
    this.broadcast({ type: 'end', uid }, 'stage');
    if (![...this.clients].some((c) => c.role === 'stage' || c.role === 'viewer')) this.speaking.until = now() + this.speaking.est;
  }
  finish(uid) {
    if (this.speaking && this.speaking.uid === uid) { this.speaking = null; this.lastSpoke = now(); }
  }
  async say(kind, sentences, ev) {
    const uid = this.begin();
    for (let i = 0; i < sentences.length; i++) if (!(await this.emit(uid, kind, sentences[i], ev, i))) return;
    this.close(uid);
  }
  async sayStream(kind, gen, ev, prefix, userText, lead = []) {
    const uid = this.begin();
    let i = 0;
    let said = '';
    try {
      for (const s of lead) { if (!(await this.emit(uid, kind, s, ev, i++))) return; }
      for await (const s of gen) {
        if (prefix && i === lead.length) s.text = prefix + s.text;
        said += s.text + ' ';
        if (!(await this.emit(uid, kind, s, ev, i++))) return;
      }
    } catch (e) {
      if (e.name !== 'AbortError') { console.error('[brain]', e.message); this.feed({ type: 'error', message: String(e.message).slice(0, 200) }); }
    }
    if (userText && said) { this.history.push({ role: 'user', content: userText }, { role: 'assistant', content: said.trim() }); this.history = this.history.slice(-12); }
    this.close(uid);
  }
}

Room.prototype.playSong = async function (song, ev) {
  if (!song) return;
  this.interrupt();
  const L = lines(this.langFor(ev));
  const uid = this.begin();
  const intro = ev ? fill(L.song, { name: this.nick(ev.name), song: song.name }) : fill(L.songOp, { song: song.name });
  if (!(await this.emit(uid, 'song', { text: intro, emotion: 'happy', clip: null }, ev, 0))) return;
  const dance = this.matchClip('dance 跳舞 舞') || this.resolveClip('dance', 'random');
  this.broadcast({ type: 'music', uid, url: '/media/uploads/' + song.file, name: song.name, clip: dance }, 'stage');
  this.feed({ type: 'say', kind: 'song', text: '♪ ' + song.name, emotion: 'happy' });
  this.speaking.est += (song.duration || 240) * 1000;
  this.close(uid);
};

function getRoom(id) {
  if (!rooms.has(id)) { if (!get('SELECT id FROM rooms WHERE id=?', id)) return null; rooms.set(id, new Room(id)); }
  return rooms.get(id);
}
function dropRoom(id) { const r = rooms.get(id); if (r) { r.stop(); clearInterval(r.timer); rooms.delete(id); } }
// Rooms marked live before a restart resume automatically
for (const r of all("SELECT id FROM rooms WHERE status='live'")) getRoom(r.id).start();

module.exports = { getRoom, dropRoom, DEFAULT_CONFIG, merge };
