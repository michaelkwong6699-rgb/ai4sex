// Auto-edit for the Director: turns an episode's finished shot clips into a finished cut with
// transitions, burned-in subtitles, background music ducked under dialogue, cuts snapped to the beat,
// loudness normalisation — all with the server's own ffmpeg — plus a material pack (clips + BGM + SRT +
// timeline) that creators can import into CapCut / 剪映 to keep editing by hand.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { J, DATA_DIR, get } = require('../db');
const up = require('./upstream');

const UP = path.join(DATA_DIR, 'uploads');
const FPS = 30;

// ---------------- media helpers ----------------
const probeDur = (f) => Number(String(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).stdout || '').trim()) || 0;
const probeVideoDur = (f) => Number(String(spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=duration', '-of', 'csv=p=0', f]).stdout || '').trim()) || 0;
const probeAudio = (f) => String(spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', f]).stdout || '').trim().length > 0;
function ffmpeg(args) {
  return new Promise((ok, bad) => {
    const x = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; x.stderr.on('data', (d) => { err = (err + d).slice(-1500); });
    x.on('close', (c) => (c === 0 ? ok() : bad(new Error('ffmpeg: ' + err.trim().slice(-300)))));
  });
}
const fix = (n) => Math.max(0, n).toFixed(3);

// ---------------- beat tracking (energy onsets + autocorrelation tempo + best phase) ----------------
function beats(file) {
  const SR = 22050, HOP = 512, WIN = 1024;
  const raw = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-t', '600', '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 }).stdout;
  if (!raw || raw.length < SR * 4 * 4) return { bpm: 0, beats: [] };
  const x = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
  const n = Math.floor((x.length - WIN) / HOP); const fps = SR / HOP;
  const le = new Float64Array(n);
  for (let k = 0; k < n; k++) { let s = 0; for (let i = k * HOP; i < k * HOP + WIN; i++) s += x[i] * x[i]; le[k] = Math.log(1e-10 + s / WIN); }
  const on = new Float64Array(n);
  for (let k = 1; k < n; k++) on[k] = Math.max(0, le[k] - le[k - 1]);
  const o = new Float64Array(n); // subtract a local mean so slow swells do not count as onsets
  for (let k = 0; k < n; k++) { let s = 0, c = 0; for (let j = Math.max(0, k - 8); j <= Math.min(n - 1, k + 8); j++) { s += on[j]; c++; } o[k] = Math.max(0, on[k] - s / c); }
  let best = 0, bestL = 0;
  for (let L = Math.floor((60 / 180) * fps); L <= Math.ceil((60 / 70) * fps); L++) {
    let s = 0; for (let k = 0; k + L < n; k++) s += o[k] * o[k + L];
    const bpm = (60 * fps) / L; const w = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2); // mild preference for ~120 BPM
    if (s * w > best) { best = s * w; bestL = L; }
  }
  if (!bestL || best <= 0) return { bpm: 0, beats: [] };
  const ac = (L) => { let s = 0; for (let k = 0; k + L < n; k++) s += o[k] * o[k + L]; return s; };
  const a = ac(bestL - 1), b = ac(bestL), c = ac(bestL + 1); // parabolic refinement of the period
  const P = bestL + (a - 2 * b + c ? (0.5 * (a - c)) / (a - 2 * b + c) : 0);
  // refine period and phase together: a small period error drifts over a long track, so search both
  const peak = (t) => { const i = Math.round(t); return Math.max(o[i - 1] || 0, o[i] || 0, o[i + 1] || 0) * 0.5 + (o[i] || 0); };
  let period = P, phase = 0, ps = -1;
  for (let q = P * 0.985; q <= P * 1.015; q += P * 0.0005) {
    for (let ph = 0; ph < q; ph += 0.25) { let s = 0; for (let t = ph; t < n; t += q) s += peak(t); if (s > ps) { ps = s; phase = ph; period = q; } }
  }
  // an onset frame is the first window that contains the hit; the hit sits ~3/4 into that window
  const out = []; for (let t = phase; t < n; t += period) out.push((t * HOP + 0.75 * WIN) / SR);
  return { bpm: Math.round((60 * fps) / period), beats: out };
}

// Shorten shot tails (never lengthen) so that cuts land on a beat: at most 0.5 s and never below 85 % of a shot.
function snapToBeats(uses, overlaps, beatTimes) {
  if (!beatTimes.length) return uses;
  const out = [...uses]; let start = 0;
  for (let i = 0; i < out.length - 1; i++) {
    const end = start + out[i]; const cut = end - overlaps[i + 1] / 2; // a dissolve "lands" in its middle
    let b = null; for (const t of beatTimes) { if (t <= cut + 0.02 && cut - t <= 0.5) b = t; if (t > cut) break; }
    if (b != null) { const trimmed = out[i] - (cut - b); if (trimmed >= out[i] * 0.85 && trimmed >= 1) out[i] = trimmed; }
    start += out[i] - overlaps[i + 1];
  }
  return out;
}

// ---------------- subtitles ----------------
const ts = (t) => { const ms = Math.max(0, Math.round(t * 1000)); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
function buildSrt(segments) {
  const cues = []; let last = 0; // cues never overlap, even where two shots dissolve into each other
  for (const g of segments) {
    const lines = (g.shot.dialogue || []).filter((d) => d && d.text);
    if (!lines.length) continue;
    const a = g.start + 0.15, b = g.start + g.use - 0.15; const total = lines.reduce((n, d) => n + Math.max(4, d.text.length), 0);
    let t = a;
    for (const d of lines) {
      const len = ((b - a) * Math.max(4, d.text.length)) / total; const s0 = Math.max(t, last + 0.05), e0 = t + len - 0.05;
      if (e0 - s0 >= 0.4) { cues.push([s0, e0, String(d.text).replace(/\s*\n\s*/g, ' ').trim()]); last = e0; }
      t += len;
    }
  }
  return cues.map(([s, e, x], i) => `${i + 1}\n${ts(s)} --> ${ts(e)}\n${x}\n`).join('\n');
}

// ---------------- material pack (zip, stored without compression: the media is already compressed) ----------------
function writeZip(outFile, entries) {
  const fd = fs.openSync(outFile, 'w'); const central = []; let off = 0;
  const dos = (() => { const d = new Date(); return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() }; })();
  const w = (buf) => { fs.writeSync(fd, buf); off += buf.length; };
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    let crc = 0, size = 0;
    if (e.file) { const rd = fs.openSync(e.file, 'r'); const chunk = Buffer.alloc(1 << 20); let r; while ((r = fs.readSync(rd, chunk, 0, chunk.length, null)) > 0) { crc = zlib.crc32(chunk.subarray(0, r), crc); size += r; } fs.closeSync(rd); }
    else { crc = zlib.crc32(e.data); size = e.data.length; }
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8);
    h.writeUInt16LE(dos.time, 10); h.writeUInt16LE(dos.date, 12); h.writeUInt32LE(crc >>> 0, 14); h.writeUInt32LE(size, 18); h.writeUInt32LE(size, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    const at = off; w(h); w(name);
    if (e.file) { const rd = fs.openSync(e.file, 'r'); const chunk = Buffer.alloc(1 << 20); let r; while ((r = fs.readSync(rd, chunk, 0, chunk.length, null)) > 0) w(chunk.subarray(0, r)); fs.closeSync(rd); } else w(e.data);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(0, 10);
    c.writeUInt16LE(dos.time, 12); c.writeUInt16LE(dos.date, 14); c.writeUInt32LE(crc >>> 0, 16); c.writeUInt32LE(size, 20); c.writeUInt32LE(size, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
    central.push(Buffer.concat([c, name]));
  }
  const cd = Buffer.concat(central); const cdAt = off; w(cd);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(cdAt, 16);
  w(end); fs.closeSync(fd);
}

// ---------------- music prompt ----------------
async function musicPrompt(p, ep, mood, askJSON) {
  const b = J(p.bible, {});
  const cues = (ep.shots || []).map((s) => s.sound).filter(Boolean).slice(0, 12).join('; ');
  const fallback = [mood, b.style?.music, 'cinematic instrumental underscore for a short drama episode, emotional, steady pulse, no vocals'].filter(Boolean).join('. ');
  if (!up.hasCap('llm')) return fallback;
  try {
    const r = await askJSON(p, 'You are a film music supervisor. Output strict JSON only.',
      `Write ONE English prompt (max 60 words) for an AI music generator to score this episode as background music. Instrumental only, no vocals, clear steady beat, mixable under dialogue. Mention genre, mood arc, instruments and tempo (BPM).
${mood ? 'The creator asked for: ' + mood + '\n' : ''}Series: ${b.title || p.title}. ${b.logline || ''}
Series music style: ${b.style?.music || '(none)'}
Episode ${ep.no}: ${ep.title || ''}. ${ep.summary || ep.outline || ''}
Sound cues from the storyboard: ${cues || '(none)'}
JSON: {"prompt":""}`, 400);
    return String(r.prompt || '').slice(0, 600) || fallback;
  } catch { return fallback; }
}

// ---------------- main ----------------
const TRANS = { cut: ['fade', 1 / FPS], match: ['fade', 1 / FPS], jump: ['fade', 1 / FPS], dissolve: ['dissolve', 0.5], fade: ['fadeblack', 0.6], whip: ['slideleft', 0.25] };
const SIZE = { '480p': 480, '720p': 720, '1080p': 1080, '2k': 1440, '4k': 2160 };

// opts: { music: 'ai' | 'keep' | 'library' | 'none', song_id, mood, subtitles, transitions: 'storyboard' | 'cut' | 'soft', beat_sync }
async function autoEdit(p, ep, clips, opts, { tick, askJSON, userId }) {
  const settings = J(p.settings, {});
  const short = SIZE[settings.resolution] || 720; const long = Math.round((short * 16) / 9 / 2) * 2;
  const [W, H] = (settings.aspect || '9:16') === '16:9' ? [long, short] : [short, long];
  const work = path.join(DATA_DIR, 'director', 'edit-' + crypto.randomBytes(6).toString('hex'));
  fs.mkdirSync(work, { recursive: true });
  try {
    // 1. clips, transitions
    const segs = clips.map((c) => ({ ...c, len: probeDur(c.file), audio: probeAudio(c.file) })).filter((c) => c.len > 0.3);
    if (!segs.length) { const e = new Error('no_finished_shots'); e.code = 400; throw e; }
    const overlaps = segs.map((g, i) => {
      if (!i) return 0;
      const kind = opts.transitions === 'cut' ? 'cut' : opts.transitions === 'soft' ? 'dissolve' : (segs[i - 1].shot.transition || 'cut');
      const [type, d] = TRANS[kind] || TRANS.cut; g.xfade = type;
      return Math.min(d, segs[i - 1].len / 3, g.len / 3);
    });
    tick && tick(1, 'music');

    // 2. background music
    let music = null;
    if (opts.music === 'ai') {
      const total = segs.reduce((n, g) => n + g.len, 0) - overlaps.reduce((a, b) => a + b, 0);
      const prompt = await musicPrompt(p, ep, String(opts.mood || '').slice(0, 300), askJSON);
      const buf = await up.music(prompt, total + 3, { userId });
      const name = crypto.randomBytes(10).toString('hex') + '.mp3'; fs.writeFileSync(path.join(UP, name), buf);
      music = { source: 'ai', prompt, file: name };
    } else if (opts.music === 'keep' && ep.final?.music?.file && fs.existsSync(path.join(UP, ep.final.music.file))) {
      music = { ...ep.final.music };
    } else if (opts.music === 'library' && opts.song_id) {
      const s = get('SELECT * FROM songs WHERE id=? AND user_id=?', Number(opts.song_id), p.user_id);
      if (!s) { const e = new Error('not_found'); e.code = 404; throw e; }
      music = { source: 'library', song_id: s.id, name: s.name, file: path.basename(s.file) };
    }
    const musicPath = music && path.join(UP, music.file);
    tick && tick(2, 'beats');

    // 3. beat sync
    let uses = segs.map((g) => g.len);
    if (music && opts.beat_sync !== false) {
      const bt = beats(musicPath); music.bpm = bt.bpm;
      uses = snapToBeats(uses, overlaps, bt.beats);
    }
    let start = 0; const placed = segs.map((g, i) => { if (i) start -= overlaps[i]; const s = { ...g, use: uses[i], start }; start += uses[i]; return s; });
    const total = start;
    tick && tick(3, 'render');

    // 4. ffmpeg graph
    const args = ['-y']; const f = [];
    placed.forEach((g) => args.push('-i', g.file));
    if (music) args.push('-stream_loop', '-1', '-i', musicPath);
    placed.forEach((g, i) => {
      f.push(`[${i}:v]trim=duration=${fix(g.use)},setpts=PTS-STARTPTS,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${FPS},format=yuv420p,settb=1/${FPS}[v${i}]`);
      f.push(g.audio ? `[${i}:a]atrim=duration=${fix(g.use)},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`
        : `anullsrc=r=48000:cl=stereo,atrim=duration=${fix(g.use)},aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`);
    });
    let v = 'v0', a = 'a0', len = placed[0].use;
    for (let i = 1; i < placed.length; i++) {
      const d = overlaps[i];
      f.push(`[${v}][v${i}]xfade=transition=${placed[i].xfade || 'fade'}:duration=${fix(d)}:offset=${fix(len - d)}[vx${i}]`);
      f.push(`[${a}][a${i}]acrossfade=d=${fix(d)}:c1=tri:c2=tri[ax${i}]`);
      v = 'vx' + i; a = 'ax' + i; len += placed[i].use - d;
    }
    let srt = '';
    if (opts.subtitles !== false) srt = buildSrt(placed);
    if (srt) {
      fs.writeFileSync(path.join(work, 'subs.srt'), srt);
      const fs_ = W > H ? 16 : 13;
      f.push(`[${v}]subtitles=filename='${path.join(work, 'subs.srt')}':force_style='FontName=Noto Sans CJK SC,FontSize=${fs_},PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=1.6,Shadow=0,MarginV=${W > H ? 16 : 48},Alignment=2'[vout]`);
      v = 'vout';
    }
    const anyAudio = placed.some((g) => g.audio);
    if (music) {
      const mi = placed.length;
      f.push(`[${a}]asplit=2[dlg][sc]`);
      f.push(`[${mi}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=duration=${fix(total)},asetpts=PTS-STARTPTS,afade=t=in:d=1,afade=t=out:st=${fix(Math.max(0, total - 2.5))}:d=2.5,volume=${anyAudio ? 0.32 : 0.9}[bgm]`);
      f.push(`[bgm][sc]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=350[bgmd]`);
      f.push(`[dlg][bgmd]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]`);
    } else f.push(`[${a}]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]`);
    const name = crypto.randomBytes(10).toString('hex') + '.mp4';
    args.push('-filter_complex', f.join(';'), '-map', `[${v}]`, '-map', '[aout]', '-t', fix(total),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', path.join(UP, name));
    await ffmpeg(args);
    // guard: some ffmpeg builds silently stop the picture after the first clip — never hand that to the user (the step is refunded instead)
    const vlen = probeVideoDur(path.join(UP, name));
    if (!(vlen >= total - 0.5)) { fs.rmSync(path.join(UP, name), { force: true }); throw new Error(`render_incomplete: video ${vlen.toFixed(1)}s of ${total.toFixed(1)}s`); }
    tick && tick(4, 'pack');

    // 5. material pack for CapCut / 剪映
    const b = J(p.bible, {});
    const csvq = (x) => `"${String(x ?? '').replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
    const rows = [['no', 'file', 'timeline_start_s', 'use_s', 'clip_length_s', 'transition_in', 'dialogue']];
    placed.forEach((g, i) => rows.push([i + 1, `clips/${String(i + 1).padStart(2, '0')}.mp4`, g.start.toFixed(2), g.use.toFixed(2), g.len.toFixed(2), i ? g.xfade : '', (g.shot.dialogue || []).map((d) => d.text).join(' / ')]));
    const readme = [
      `${b.title || p.title} — EP${ep.no} ${ep.title || ''}`, '',
      '【中文】这是本集的剪辑素材包，可导入剪映 / CapCut 继续手动精修：',
      '1. 把 clips 文件夹里的视频按编号顺序拖进时间线（timeline.csv 列出了每段在成片里的起点和使用时长）。',
      '2. 把 music/bgm.mp3 拖到音频轨作为背景音乐，在有台词的地方把音量调低。',
      '3. 字幕：在剪映 / CapCut 里选「字幕 → 导入字幕」，选择 subtitles.srt。',
      '', '[English] Material pack for editing this episode in CapCut:',
      '1. Drag the files in clips/ onto the timeline in numeric order (timeline.csv lists where each one starts and how long it is used).',
      '2. Put music/bgm.mp3 on an audio track as background music; lower it under dialogue.',
      '3. Captions: Text → Import captions → subtitles.srt.',
    ].join('\r\n');
    const entries = [
      ...placed.map((g, i) => ({ name: `clips/${String(i + 1).padStart(2, '0')}.mp4`, file: g.file })),
      ...(music ? [{ name: 'music/bgm' + path.extname(music.file), file: musicPath }] : []),
      ...(srt ? [{ name: 'subtitles.srt', data: Buffer.from('﻿' + srt.replace(/\n/g, '\r\n'), 'utf8') }] : []),
      { name: 'timeline.csv', data: Buffer.from('﻿' + rows.map((r) => r.map(csvq).join(',')).join('\r\n'), 'utf8') },
      { name: 'README.txt', data: Buffer.from('﻿' + readme, 'utf8') },
    ];
    const pack = crypto.randomBytes(10).toString('hex') + '.zip';
    writeZip(path.join(UP, pack), entries);
    return { file: name, url: '/media/uploads/' + name, pack: pack, pack_url: '/media/uploads/' + pack, duration: Math.round(total * 10) / 10, shots: placed.length,
      music, subtitles: !!srt, transitions: opts.transitions || 'storyboard' };
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

module.exports = { autoEdit, beats, snapToBeats, buildSrt, writeZip };
