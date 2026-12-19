// Upload limits: every upload request — and every reference set (max 9 images / GIFs / videos) — must stay under
// the admin-set total (setting upload_max_mb, default 60 MB). Checked before multer (Content-Length) and after it (real sizes).
const fs = require('fs');
const path = require('path');
const { settingNum, DATA_DIR } = require('./db');

const UP = path.join(DATA_DIR, 'uploads');
const MAX_REFS = 9;
const REF_EXT = /\.(jpe?g|png|webp|gif|bmp|mp4|mov|m4v|webm)$/i;
const VIDEO_EXT = /\.(mp4|mov|m4v|webm)(\?.*)?$/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp)$/i;
const isVideo = (name) => VIDEO_EXT.test(String(name || ''));
const isImage = (name) => IMAGE_EXT.test(String(name || ''));
const limitMB = () => Math.max(1, Math.min(2048, settingNum('upload_max_mb') || 60));
const limitBytes = () => limitMB() * 1024 * 1024;
const sizeOf = (file) => { try { return fs.statSync(path.join(UP, file)).size; } catch { return 0; } };
const filesOf = (req) => (req.file ? [req.file] : Array.isArray(req.files) ? req.files : Object.values(req.files || {}).flat());
const drop = (req) => filesOf(req).forEach((f) => f.path && fs.rmSync(f.path, { force: true }));
const tooLarge = (res) => res.status(413).json({ error: 'upload_too_large', limit_mb: limitMB() });

// before multer: refuse early when the declared body is already over the limit (small allowance for multipart overhead)
function precheck(req, res, next) {
  const len = Number(req.headers['content-length'] || 0);
  if (len && len > limitBytes() + 256 * 1024) { req.resume(); return tooLarge(res); }
  next();
}
// after multer: real total of this request, plus bytes already stored in the same reference set
const postcheck = (existing = () => 0) => (req, res, next) => {
  const total = filesOf(req).reduce((s, f) => s + (f.size || 0), 0) + (Number(existing(req)) || 0);
  if (total > limitBytes()) { drop(req); return tooLarge(res); }
  next();
};
// when the request ends in an error (not your item, wrong type, no credits, ...) nothing will ever use its uploads: delete them
const dropOnError = (req, res, next) => { res.on('finish', () => { if (res.statusCode >= 400) drop(req); }); next(); };
// both checks around a multer middleware
const guard = (multerMw, existing) => [precheck, multerMw, dropOnError, postcheck(existing)];

module.exports = { dropOnError, MAX_REFS, REF_EXT, isVideo, isImage, limitMB, limitBytes, sizeOf, filesOf, drop, tooLarge, precheck, postcheck, guard };
