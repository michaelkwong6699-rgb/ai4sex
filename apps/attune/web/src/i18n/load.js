// Each language is its own file and only the chosen one is downloaded. The files are put together at build time from
// dict.js (see dictPlugin in vite.config.js) and already contain the English / Chinese text for keys a language lacks.
import { liveBrand } from './ai4live.js'; // [Ai4Sex 桥接]
const LOAD = {
  zh: () => import('virtual:dict/zh'), en: () => import('virtual:dict/en'), ms: () => import('virtual:dict/ms'), id: () => import('virtual:dict/id'),
  vi: () => import('virtual:dict/vi'), th: () => import('virtual:dict/th'), ja: () => import('virtual:dict/ja'), ko: () => import('virtual:dict/ko'),
  es: () => import('virtual:dict/es'), fr: () => import('virtual:dict/fr'),
};
const ready = {};
export const hasLang = (l) => Object.hasOwn(LOAD, l);
export const dictOf = (l) => ready[l] || {};
export async function loadLang(l) { if (!ready[l]) ready[l] = { ...(await LOAD[l]()).default, ...liveBrand(l) }; return ready[l]; }
