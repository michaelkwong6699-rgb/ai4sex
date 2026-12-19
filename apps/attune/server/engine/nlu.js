// Danmaku understanding: normalise -> slang/typo fix -> classify -> similarity for merging.
const { setting } = require('../db');

const SLANG = {
  // Chinese internet slang / pinyin abbreviations
  yyds: '永远的神', xswl: '笑死我了', awsl: '啊我死了（太可爱了）', nb: '牛', zqsg: '真情实感', dbq: '对不起',
  bhys: '不好意思', u1s1: '有一说一', kswl: '磕死我了', pyq: '朋友圈', xdm: '兄弟们', jms: '姐妹们', '666': '厉害',
  // English chat shorthand
  u: 'you', ur: 'your', r: 'are', pls: 'please', plz: 'please', thx: 'thanks', ty: 'thank you', wyd: 'what are you doing',
  idk: "I don't know", btw: 'by the way', omg: 'oh my god', lol: '(laughs)', imo: 'in my opinion', rn: 'right now',
  gonna: 'going to', wanna: 'want to', cuz: 'because', bc: 'because', ppl: 'people', msg: 'message',
  // Malay / Indonesian shorthand
  yg: 'yang', tdk: 'tidak', gak: 'tidak', ga: 'tidak', bgt: 'banget', sy: 'saya', kmu: 'kamu', blh: 'boleh', mcm: 'macam', x: 'tak',
  // Vietnamese
  ko: 'không', k: 'không', dc: 'được', bn: 'bao nhiêu',
};

const Q_WORDS = [
  '吗', '呢', '什么', '怎么', '为什么', '为啥', '多少', '哪', '几', '是不是', '能不能', '可不可以', '有没有', '如何', '咋', '嗎', '甚麼', '怎麼', '為什麼',
  'how', 'what', 'why', 'when', 'where', 'who', 'which', 'can you', 'could you', 'do you', 'is it', 'are you', 'does',
  'apa', 'bagaimana', 'berapa', 'kenapa', 'mengapa', 'bila', 'siapa', 'boleh', 'macam mana', 'adakah', 'kah',
  'gì', 'sao', 'không', 'bao nhiêu', 'thế nào', 'tại sao', 'ở đâu',
  'ไหม', 'อะไร', 'ยังไง', 'ทำไม', 'เท่าไร', 'ที่ไหน', 'หรือเปล่า',
  'か', '何', 'どう', 'なぜ', 'いくら', 'どこ', 'ですか', '뭐', '어떻게', '왜', '얼마', '어디', '까', '나요',
  'qué', 'cómo', 'por qué', 'cuánto', 'dónde', 'quién', 'cuál', 'puedes', 'quoi', 'comment', 'pourquoi', 'combien', 'où', 'qui', 'est-ce',
];
const PRAISE = ['好看', '漂亮', '美', '可爱', '厉害', '喜欢你', '爱你', 'beautiful', 'cute', 'pretty', 'amazing', 'love you', 'cantik', 'đẹp', 'สวย', 'かわいい', '綺麗', '예뻐', '귀여', 'hermosa', 'linda', 'belle', 'jolie'];

function normalize(s) {
  let t = String(s || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  t = t.replace(/(.)\1{3,}/gu, '$1$1'); // hahahaha -> haha, sooooo -> soo
  t = t.replace(/([a-z])\1{2,}/gi, '$1'); // sooo -> so
  return t.slice(0, 200);
}

function fixSlang(t) {
  return t.replace(/[A-Za-z0-9]+/g, (w) => SLANG[w.toLowerCase()] ?? w);
}

function editDistance(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 2) return 9;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}
// Fix misspelt product names / terms from the knowledge base (e.g. "Seedence" -> "Seedance")
function fixTerms(t, terms) {
  if (!terms || !terms.length) return t;
  return t.replace(/[A-Za-z][A-Za-z0-9-]{4,}/g, (w) => {
    let best = null, bd = 3;
    for (const term of terms) {
      const dd = editDistance(w.toLowerCase(), term.toLowerCase());
      if (dd < bd && dd <= Math.max(1, Math.floor(term.length / 5))) { bd = dd; best = term; }
    }
    return best || w;
  });
}

function bannedList() {
  return String(setting('banned_words') || '').split(/[\n,，]/).map((s) => s.trim().toLowerCase()).filter(Boolean);
}
function isUnsafe(t) {
  const low = String(t).toLowerCase();
  return bannedList().some((w) => low.includes(w));
}

function classify(t, commands = []) {
  const low = t.toLowerCase();
  if (isUnsafe(t)) return 'unsafe';
  if (/(https?:\/\/|www\.|\.com\b|t\.me\/|wa\.me|\+?\d[\d -]{8,}\d|vx|weixin|加微|私聊|dm me)/i.test(t)) return 'spam';
  if (commands.some((c) => c.keyword && low.includes(String(c.keyword).toLowerCase()))) return 'command';
  if (/[?？]/.test(t) || Q_WORDS.some((w) => (/^[a-z]/i.test(w) ? new RegExp(`(^|\\s)${w}(\\s|$)`, 'i').test(low) : low.includes(w)))) return 'question';
  if (PRAISE.some((w) => low.includes(w))) return 'praise';
  return 'chat';
}

// Character-bigram Jaccard similarity for merging duplicate questions
function bigrams(s) {
  const c = [...String(s).toLowerCase().replace(/[\s\p{P}]/gu, '')];
  const set = new Set();
  for (let i = 0; i < c.length - 1; i++) set.add(c[i] + c[i + 1]);
  if (c.length === 1) set.add(c[0]);
  return set;
}
function similarity(a, b) {
  const A = bigrams(a), B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

function detectLang(t) {
  if (/[぀-ヿ]/.test(t)) return 'ja';
  if (/[가-힯]/.test(t)) return 'ko';
  if (/[฀-๿]/.test(t)) return 'th';
  if (/[一-鿿]/.test(t)) return 'zh';
  if (/[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test(t)) return 'vi';
  if (/[ñ¿¡]|\b(qué|cómo|hola|gracias|por favor)\b/i.test(t)) return 'es';
  if (/\b(bonjour|merci|pourquoi|comment|est-ce|je|tu es)\b/i.test(t)) return 'fr';
  if (/\b(saya|kamu|apa|boleh|tidak|terima kasih|bagaimana|yang)\b/i.test(t)) return 'ms';
  return 'en';
}

function understand(raw, { terms = [], commands = [] } = {}) {
  const norm = normalize(raw);
  const corrected = fixTerms(fixSlang(norm), terms);
  return { original: norm, corrected, category: classify(corrected, commands), lang: detectLang(norm) };
}

module.exports = { understand, similarity, isUnsafe, normalize, detectLang };
