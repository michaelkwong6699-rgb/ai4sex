// Serves the built web app (web/dist). Text files go out compressed (brotli or gzip, done once per file and kept in memory);
// hashed build files (/assets/*) never change, so browsers may keep them for good.
const express = require('express');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');

const squeeze = {
  br: (b) => promisify(zlib.brotliCompress)(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }),
  gzip: (b) => promisify(zlib.gzip)(b, { level: 9 }),
};
module.exports = function webApp(dist) {
  const cache = new Map(); // "encoding:path" → { stamp, body: Promise<Buffer> }
  const age = (p) => (p.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
  const r = express.Router();
  r.get(/\.(js|css|svg)$/, async (req, res, next) => {
    const enc = req.headers.range ? false : req.acceptsEncodings('br', 'gzip');
    if (!squeeze[enc]) return next();
    let p; try { p = path.posix.normalize(decodeURIComponent(req.path)); } catch { return next(); }
    const file = path.join(dist, p);
    if (!file.startsWith(dist + path.sep)) return next();
    try {
      const st = await fs.promises.stat(file); const stamp = `${st.size}-${Math.round(st.mtimeMs)}`; const key = enc + ':' + p;
      let hit = cache.get(key);
      if (!hit || hit.stamp !== stamp) { hit = { stamp, body: fs.promises.readFile(file).then(squeeze[enc]) }; cache.set(key, hit); hit.body.catch(() => cache.delete(key)); }
      const body = await hit.body;
      res.set({ 'Content-Encoding': enc, Vary: 'Accept-Encoding', 'Cache-Control': age(p), ETag: `"${stamp}-${enc}"`, 'X-Content-Type-Options': 'nosniff' }).type(path.extname(p));
      if (req.fresh) return res.status(304).end();
      res.set('Content-Length', String(body.length)).end(req.method === 'HEAD' ? undefined : body);
    } catch { next(); }
  });
  r.use(express.static(dist, { index: false, setHeaders: (res, file) => { res.setHeader('Cache-Control', age('/' + path.relative(dist, file).split(path.sep).join('/'))); res.vary('Accept-Encoding'); } }));
  // a build file that is gone (old tab after an update) must be a 404, not the HTML page: browsers would keep that as the script
  r.use('/assets', (req, res) => res.status(404).set('Cache-Control', 'no-store').type('txt').send('not found'));
  return r;
};
