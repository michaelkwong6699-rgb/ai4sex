// v0.15: shown when a page could not be downloaded or crashed
const K = ['common.pageFailed', 'common.reload'];
const V = {
  zh: ['这个页面没有加载成功，可能是网络中断或刚刚更新过版本。', '重新加载'],
  en: ['This page did not load. The connection may have dropped, or a new version was just released.', 'Reload'],
  ms: ['Halaman ini gagal dimuatkan. Sambungan mungkin terputus atau versi baharu baru dikeluarkan.', 'Muat semula'],
  id: ['Halaman ini gagal dimuat. Koneksi mungkin terputus atau versi baru saja dirilis.', 'Muat ulang'],
  vi: ['Trang này chưa tải được. Có thể mất kết nối hoặc vừa có phiên bản mới.', 'Tải lại'],
  th: ['โหลดหน้านี้ไม่สำเร็จ การเชื่อมต่ออาจหลุดหรือเพิ่งมีเวอร์ชันใหม่', 'โหลดใหม่'],
  ja: ['ページを読み込めませんでした。接続が切れたか、新しいバージョンが公開された可能性があります。', '再読み込み'],
  ko: ['페이지를 불러오지 못했습니다. 연결이 끊겼거나 새 버전이 방금 배포되었을 수 있습니다.', '새로고침'],
  es: ['No se pudo cargar esta página. Puede que se haya cortado la conexión o que haya una versión nueva.', 'Recargar'],
  fr: ['Cette page n\'a pas pu être chargée. La connexion a peut-être été coupée ou une nouvelle version vient de sortir.', 'Recharger'],
};
export default Object.fromEntries(Object.entries(V).map(([lang, vals]) => [lang, Object.fromEntries(K.map((k, i) => [k, vals[i]]))]));
