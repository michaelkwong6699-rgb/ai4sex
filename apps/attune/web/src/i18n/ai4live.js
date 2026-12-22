// 嵌入 Ai4Sex 时(服务器在页面里放了 window.__AI4LIVE__),品牌名显示为子品牌 Ai4Live。
// 新版知音的文案在构建时就拼好了,那时还没有页面,所以这里在浏览器里加载完一种语言后再替换(见 load.js)。
const LIVE_TAGLINE = {
  zh: 'Ai4Sex 的 AI 数字人直播', en: 'AI live hosts by Ai4Sex', ms: 'Hos siaran langsung AI oleh Ai4Sex', id: 'Host live AI dari Ai4Sex', vi: 'Người dẫn livestream AI của Ai4Sex',
  th: 'โฮสต์ไลฟ์ AI โดย Ai4Sex', ja: 'Ai4Sex の AI ライブ配信', ko: 'Ai4Sex의 AI 라이브 호스트', es: 'Presentadores IA en directo de Ai4Sex', fr: 'Animateurs IA en direct par Ai4Sex',
};
export const liveBrand = (lang) => (window.__AI4LIVE__ ? { 'brand.name': 'Ai4Live', 'brand.full': 'Ai4Live · Ai4Sex', 'brand.tagline': LIVE_TAGLINE[lang] || LIVE_TAGLINE.en } : {});
