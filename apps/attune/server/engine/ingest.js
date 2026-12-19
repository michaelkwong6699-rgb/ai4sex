// Comment bridge for platforms without an official API (Douyin, TikTok …).
// Third-party danmaku tools / browser extensions forward what they read to
//   POST|GET /api/ingest/:room/:key
// We accept many field-name spellings so most tools work without custom code.
const pick = (o, keys) => { for (const k of keys) { const v = o?.[k]; if (v !== undefined && v !== null && v !== '') return v; } return undefined; };
const NAME = ['name', 'nickname', 'nick', 'nick_name', 'nickName', 'user', 'username', 'userName', 'uname', 'author', 'sender', 'from', 'display_name', 'displayName', 'uniqueId'];
const TEXT = ['text', 'content', 'comment', 'message', 'msg', 'danmu', 'danmaku', 'body'];
const GIFT = ['gift', 'gift_name', 'giftName', 'gift_title'];
const VALUE = ['value', 'diamond', 'diamonds', 'diamond_count', 'diamondCount', 'coins', 'coin', 'price', 'amount'];
const COUNT = ['count', 'repeat', 'repeat_count', 'repeatCount', 'combo', 'num'];
const TYPE = ['type', 'event', 'kind', 'method', 'msg_type', 'msgType'];
const PLATFORM = ['platform', 'source', 'site'];

const TYPE_MAP = {
  comment: 'comment', chat: 'comment', danmu: 'comment', danmaku: 'comment', message: 'comment', msg: 'comment', text: 'comment', webcastchatmessage: 'comment',
  enter: 'enter', join: 'enter', member: 'enter', welcome: 'enter', webcastmembermessage: 'enter',
  gift: 'gift', webcastgiftmessage: 'gift',
  like: 'like', webcastlikemessage: 'like', follow: 'like', social: 'like', share: 'like',
};

// nested user objects ({user:{nickname}}) are common in Douyin/TikTok tool output
function nameOf(o) {
  const v = pick(o, NAME);
  if (v && typeof v === 'object') return pick(v, NAME) ?? '';
  return v ?? '';
}
function giftOf(o) {
  const v = pick(o, GIFT);
  if (v && typeof v === 'object') return pick(v, ['name', 'title', 'gift_name']) ?? '';
  return v ?? '';
}

function normalizeOne(o, defPlatform) {
  if (!o || typeof o !== 'object') return null;
  const rawType = String(pick(o, TYPE) || '').toLowerCase().replace(/[^a-z]/g, '');
  const text = pick(o, TEXT);
  const gift = giftOf(o);
  let type = TYPE_MAP[rawType] || (gift ? 'gift' : text !== undefined ? 'comment' : '');
  if (!type) return null;
  const name = String(nameOf(o) || 'guest').replace(/\s+/g, ' ').trim().slice(0, 40) || 'guest';
  const platform = String(pick(o, PLATFORM) || defPlatform || 'other').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 20) || 'other';
  if (type === 'comment') {
    const s = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!s) return null;
    return { type, name, text: s, platform };
  }
  if (type === 'gift') {
    const count = Math.max(1, Math.min(9999, Math.floor(Number(pick(o, COUNT)) || 1)));
    const value = Math.max(0, Math.floor(Number(pick(o, VALUE)) || 0)) * count;
    const g = String(gift || 'gift').slice(0, 40);
    return { type, name, gift: count > 1 ? `${g} ×${count}` : g, value, platform };
  }
  return { type, name, platform };
}

// body: object | array | {events:[…]} | {data:…} ; query: GET params
function normalize(body, query, defPlatform) {
  let list = [];
  if (Array.isArray(body)) list = body;
  else if (body && typeof body === 'object' && Object.keys(body).length) {
    const inner = pick(body, ['events', 'messages', 'list', 'data', 'payload']);
    list = Array.isArray(inner) ? inner : inner && typeof inner === 'object' ? [inner] : [body];
  } else if (query && Object.keys(query).length) list = [query];
  return list.slice(0, 50).map((o) => normalizeOne(o, defPlatform)).filter(Boolean);
}

// text/plain bodies: JSON if it parses, otherwise "name: text" or just text
function parseText(s) {
  s = String(s || '').trim();
  if (!s) return {};
  try { return JSON.parse(s); } catch {}
  const m = /^([^:：]{1,40})[:：]\s*(.+)$/s.exec(s);
  return m ? { name: m[1], text: m[2] } : { text: s };
}

// simple per-room limiter: at most N events per window
const buckets = new Map();
function allow(roomId, n, limit = 60, windowMs = 10000) {
  const t = Date.now();
  let b = buckets.get(roomId);
  if (!b || t - b.start > windowMs) { b = { start: t, used: 0 }; buckets.set(roomId, b); }
  const ok = Math.max(0, Math.min(n, limit - b.used));
  b.used += ok;
  return ok;
}

module.exports = { normalize, normalizeOne, parseText, allow };
