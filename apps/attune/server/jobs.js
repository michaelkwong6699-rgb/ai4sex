// Shared helpers for work that runs at an AI provider: polling, downloading the result, refunds.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { DATA_DIR } = require('./db');

const UP = path.join(DATA_DIR, 'uploads');
const POLL_MS = Number(process.env.JOB_POLL_MS) || 15000;
const MAX_BYTES = 2 * 1024 ** 3;

// Run fn every POLL_MS. A slow round is never overlapped by the next one (that saved the same result twice).
function poll(name, fn) {
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await fn(); } catch (e) { console.error(`[poll ${name}]`, e); } finally { busy = false; }
  }, POLL_MS).unref();
}
// fn for every row, a few at a time, so one slow provider does not hold up everybody else
async function each(rows, fn, limit = 5) {
  const list = [...rows];
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, async () => { while (list.length) await fn(list.shift()); }));
}

// Download a finished result into the uploads folder and return its file name.
// An error page, an empty body or a cut-off transfer throws and leaves nothing behind.
async function saveResult(url, ext) {
  const res = await fetch(url, { signal: AbortSignal.timeout(5 * 60000) });
  if (!res.ok || !res.body) { res.body?.cancel().catch(() => {}); throw new Error('download HTTP ' + res.status); }
  if (/^(text\/html|application\/json)/i.test(res.headers.get('content-type') || '')) { res.body.cancel().catch(() => {}); throw new Error('download: not a media file'); }
  const name = crypto.randomBytes(10).toString('hex') + ext; const file = path.join(UP, name);
  let size = 0;
  const count = new Transform({ transform(chunk, enc, cb) { size += chunk.length; cb(size > MAX_BYTES ? new Error('download: too large') : null, chunk); } });
  try {
    await pipeline(Readable.fromWeb(res.body), count, fs.createWriteStream(file));
    if (size < 100) throw new Error('download: empty result');
  } catch (e) { fs.rmSync(file, { force: true }); throw e; }
  return name;
}

// real length of an uploaded audio / video file in seconds; 0 when it cannot be read (or ffprobe is not installed)
const mediaSeconds = (file) => new Promise((ok) => {
  execFile('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: 20000 }, (e, out) => ok(e ? 0 : Math.max(0, Number(String(out).trim()) || 0)));
});

module.exports = { POLL_MS, poll, each, saveResult, mediaSeconds };
