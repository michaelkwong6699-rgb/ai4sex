// Build refpack/ (the reference library bundled inside the code package) from a server that has already imported it.
//   DATA_DIR=/path/to/data node tools/export_refpack.js [outDir]
// Exports every Shisei / portrait / Poly Haven item (not admin uploads) to refpack/manifest.json and copies the images to refpack/files/.
// On start-up the server loads a new pack version into the database once and serves the images straight from refpack/files.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DATA = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const OUT = path.resolve(process.argv[2] || path.join(__dirname, '..', 'refpack'));
const SRC = path.join(DATA, 'reflib');
const db = new DatabaseSync(path.join(DATA, 'app.db'), { readOnly: true });
const J = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

const rows = db.prepare("SELECT * FROM ref_items WHERE source IN ('shisei','portrait','polyhaven') ORDER BY source, kind, sort, id").all();
if (!rows.length) { console.error('no imported items in ' + DATA); process.exit(1); }
fs.rmSync(path.join(OUT, 'files'), { recursive: true, force: true });
let files = 0, bytes = 0;
const copy = (rel) => {
  if (!rel) return;
  const from = path.join(SRC, rel), to = path.join(OUT, 'files', rel);
  if (!fs.existsSync(from) || fs.existsSync(to)) return;
  fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); files++; bytes += fs.statSync(to).size;
};
const items = rows.map((a) => {
  const views = J(a.views, []);
  views.forEach((v) => Object.values(v.variants || {}).forEach((f) => { copy(f.thumb); copy(f.full); }));
  return { id: a.id, source: a.source, kind: a.kind, series: a.series, gender: a.gender, rating: a.rating, group: J(a.grp, {}), name: J(a.name, {}),
    desc: a.descr, tags: a.tags ? a.tags.split(',').filter(Boolean) : [], views, extra: J(a.extra, {}), sort: a.sort };
});
for (const f of ['shisei/LICENSE-images.txt', 'shisei/NOTICE.txt']) copy(f);
const counts = {};
items.forEach((it) => { const k = it.source + '/' + it.kind; counts[k] = (counts[k] || 0) + 1; });
const version = new Date().toISOString().slice(0, 10) + '-' + items.length;
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ version, created_at: new Date().toISOString(), counts, items }));
fs.writeFileSync(path.join(OUT, 'README.txt'), [
  'Attune reference pack (参考库素材包) ' + version,
  '',
  'All images are CC0 (public domain dedication):',
  '  - Shisei, https://github.com/wquguru/shisei (poses, costumes, animals, scenes, furniture, props, lighting) - see files/shisei/LICENSE-images.txt',
  '  - AI Portrait Gallery by Gia (ギア), https://github.com/anhao/ai-pose-gallery-zh (1,499 portraits).',
  '    The author asks, not as a licence term, that the image files not be reposted as a collection.',
  '  - Poly Haven, https://polyhaven.com (360° panoramas, if present).',
  '',
  'Counts: ' + JSON.stringify(counts),
  'Rebuild: DATA_DIR=<data dir after import> node tools/export_refpack.js',
].join('\n'));
console.log(`refpack ${version}: ${items.length} items, ${files} files, ${Math.round(bytes / 1048576)} MB -> ${OUT}`);
console.log(counts);
