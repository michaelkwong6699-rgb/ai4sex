// Knowledge base: chunking + lightweight multilingual keyword retrieval (BM25 over words / CJK bigrams).
// No embedding service needed for the MVP; an embedding upstream can be added later.
const { all, get, run, now } = require('../db');

const CJK = /[぀-ヿ㐀-鿿가-힯฀-๿]/;
function tokens(text) {
  const out = [];
  const s = String(text).toLowerCase();
  for (const m of s.matchAll(/[a-z0-9À-ɏḀ-ỿ]{2,}/g)) out.push(m[0]);
  const cjk = [...s].filter((c) => CJK.test(c));
  for (let i = 0; i < cjk.length; i++) {
    out.push(cjk[i]);
    if (i + 1 < cjk.length) out.push(cjk[i] + cjk[i + 1]);
  }
  return out;
}

function chunkText(text, size = 420) {
  const paras = String(text).replace(/\r/g, '').split(/\n\s*\n|\n(?=#)/).map((p) => p.trim()).filter(Boolean);
  const chunks = [];
  let cur = '';
  for (const p of paras) {
    if ((cur + '\n' + p).length > size && cur) { chunks.push(cur); cur = ''; }
    if (p.length > size * 1.5) {
      const sents = p.split(/(?<=[。！？!?.;；])\s*/);
      for (const s of sents) { if ((cur + s).length > size && cur) { chunks.push(cur); cur = ''; } cur += s; }
    } else cur = cur ? cur + '\n' + p : p;
  }
  if (cur) chunks.push(cur);
  return chunks;
}

function addDocument(kbId, title, source, text) {
  const chunks = chunkText(text);
  const r = run('INSERT INTO kb_docs(kb_id,title,source,chars,created_at) VALUES(?,?,?,?,?)', kbId, title, source, text.length, now());
  const docId = Number(r.lastInsertRowid);
  chunks.forEach((c, i) => run('INSERT INTO kb_chunks(kb_id,doc_id,idx,text) VALUES(?,?,?,?)', kbId, docId, i, c));
  cache.delete(kbId);
  return { docId, chunks: chunks.length };
}
function removeDocument(docId) {
  const d = get('SELECT kb_id FROM kb_docs WHERE id=?', docId);
  run('DELETE FROM kb_chunks WHERE doc_id=?', docId);
  run('DELETE FROM kb_docs WHERE id=?', docId);
  if (d) cache.delete(d.kb_id);
}

const cache = new Map(); // kbId -> {docs:[{id,doc_id,title,text,tf,len}], df, avgLen}
function index(kbId) {
  if (cache.has(kbId)) return cache.get(kbId);
  const rows = all('SELECT c.id,c.doc_id,c.text,d.title FROM kb_chunks c JOIN kb_docs d ON d.id=c.doc_id WHERE c.kb_id=?', kbId);
  const df = new Map();
  const docs = rows.map((r) => {
    const tf = new Map();
    const tk = tokens(r.title + ' ' + r.text);
    tk.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    return { ...r, tf, len: tk.length };
  });
  const idx = { docs, df, avgLen: docs.reduce((a, d) => a + d.len, 0) / (docs.length || 1) };
  cache.set(kbId, idx);
  return idx;
}

// Returns top chunks with a normalised confidence 0..1
function search(kbIds, query, k = 3) {
  const q = [...new Set(tokens(query))];
  if (!q.length) return [];
  const hits = [];
  for (const kbId of kbIds) {
    const { docs, df, avgLen } = index(kbId);
    const N = docs.length;
    for (const d of docs) {
      let s = 0, matched = 0;
      for (const t of q) {
        const f = d.tf.get(t);
        if (!f) continue;
        matched++;
        const idf = Math.log(1 + (N - df.get(t) + 0.5) / (df.get(t) + 0.5));
        s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.len / avgLen));
      }
      if (s > 0) hits.push({ kb_id: kbId, doc_id: d.doc_id, title: d.title, text: d.text, score: s, coverage: matched / q.length });
    }
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, k).map((h) => ({ ...h, confidence: Math.min(1, h.coverage * 0.8 + Math.min(h.score / 12, 0.2)) }));
}

function recordGap(kbIds, question) {
  for (const kbId of kbIds) {
    const g = get('SELECT id FROM kb_gaps WHERE kb_id=? AND question=?', kbId, question);
    if (g) run('UPDATE kb_gaps SET count=count+1 WHERE id=?', g.id);
    else run('INSERT INTO kb_gaps(kb_id,question,created_at) VALUES(?,?,?)', kbId, question.slice(0, 200), now());
  }
}

// Key terms from a KB (for typo correction of product names / terms)
function terms(kbIds) {
  const set = new Set();
  for (const id of kbIds) for (const d of all('SELECT title FROM kb_docs WHERE kb_id=?', id)) {
    for (const m of String(d.title).matchAll(/[A-Za-z][A-Za-z0-9-]{4,}/g)) set.add(m[0]);
  }
  return [...set];
}

module.exports = { addDocument, removeDocument, search, recordGap, terms, chunkText };
