import zh from './zh.js'; import en from './en.js'; import ms from './ms.js'; import id from './id.js'; import vi from './vi.js';
import th from './th.js'; import ja from './ja.js'; import ko from './ko.js'; import es from './es.js'; import fr from './fr.js';
// Customer-facing UI is translated into all 10 languages. Admin console strings exist in zh + en (others fall back to English).
import v2 from './v2.js'; import v2b from './v2b.js'; import v3 from './v3.js'; import v3b from './v3b.js'; import v3c from './v3c.js'; import v4 from './v4.js'; import v5 from './v5.js'; import v6 from './v6.js'; import v7 from './v7.js'; import v8b from './v8b.js'; import v8 from './v8.js'; import v9 from './v9.js'; import v10 from './v10.js'; import v11 from './v11.js'; import v12 from './v12.js';
import v13 from './v13.js';
import v14 from './v14.js';
import ai4sex from './ai4sex.js'; // [Ai4Sex 桥接]
const base = { zh, en, ms, id, vi, th, ja, ko, es, fr };
export const DICT = Object.fromEntries(Object.entries(base).map(([k, v]) => [k, { ...v, ...(v2[k] || {}), ...(v2b[k] || {}), ...(v3[k] || {}), ...(v3b[k] || {}), ...(v3c[k] || {}), ...(v4[k] || {}), ...(v5[k] || {}), ...(v6[k] || {}), ...(v7[k] || {}), ...(v8b[k] || {}), ...(v8[k] || {}), ...(v9[k] || {}), ...(v10[k] || {}), ...(v11[k] || {}), ...(v12[k] || {}), ...(v13[k] || {}), ...(v14[k] || {}), ...(ai4sex[k] || {}) }]));
export const LANGS = [
  { code: 'zh', label: '中文' }, { code: 'en', label: 'English' }, { code: 'ms', label: 'Bahasa Melayu' }, { code: 'id', label: 'Bahasa Indonesia' },
  { code: 'vi', label: 'Tiếng Việt' }, { code: 'th', label: 'ไทย' }, { code: 'ja', label: '日本語' }, { code: 'ko', label: '한국어' },
  { code: 'es', label: 'Español' }, { code: 'fr', label: 'Français' },
];
