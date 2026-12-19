// Labels and source descriptions for the open reference library (参考库).
// Names are given in zh / en / ja / ko; other UI languages fall back to English.
const N = (zh, en, ja, ko) => ({ zh, en, ja, ko });

const KINDS = {
  pose: N('姿势', 'Poses', 'ポーズ', '포즈'),
  costume: N('服装', 'Costumes', '衣装', '의상'),
  portrait: N('人像', 'Portraits', '人物', '인물'),
  scene: N('场景', 'Scenes', 'シーン', '장면'),
  animal: N('动物', 'Animals', '動物', '동물'),
  furniture: N('家具', 'Furniture', '家具', '가구'),
  prop: N('道具', 'Props', '小道具', '소품'),
  light: N('光线', 'Lighting', 'ライティング', '조명'),
};
const KIND_IDS = Object.keys(KINDS);
const SERIES = {
  std: N('全身·标准', 'Full body · standard', '全身・標準', '전신·기본'),
  upper: N('上半身', 'Upper body', '上半身', '상반신'),
  sexy: N('全身·性感', 'Full body · sexy', '全身・セクシー', '전신·섹시'),
  duo: N('双人', 'Duo', '二人', '2인'),
  face: N('正脸参考', 'Face reference', '顔参考', '얼굴 참고'),
  styling: N('造型氛围', 'Styling & mood', 'スタイリング', '스타일링·분위기'),
  hdri: N('360° 全景', '360° panorama', '360°パノラマ', '360° 파노라마'),
  custom: N('自定义', 'Custom', 'カスタム', '사용자 지정'),
};
const VIEWS = {
  front: N('正面', 'Front', '正面', '정면'), diag: N('斜前', '3/4', '斜め', '3/4'), side: N('侧面', 'Side', '横', '측면'),
  back: N('背面', 'Back', '背面', '뒷면'), above: N('俯视', 'From above', '俯瞰', '부감'), below: N('仰视', 'From below', 'あおり', '앙각'),
  eye: N('平视', 'Eye level', '目線', '눈높이'), pano: N('360° 全景', '360° panorama', '360°パノラマ', '360° 파노라마'),
  down: N('俯角', 'Looking down', '見下ろし', '내려다보기'), main: N('图片', 'Image', '画像', '이미지'),
};
for (const y of [0, 60, 120, 180, 240, 300]) VIEWS['yaw' + String(y).padStart(3, '0')] = N(`方向 ${y}°`, `Heading ${y}°`, `方向 ${y}°`, `방향 ${y}°`);
const VARIANTS = {
  line: N('线稿', 'Line art', '線画', '선화'), clay: N('白模', 'Clay', 'クレイ', '클레이'), depth: N('深度图', 'Depth', '深度', '깊이'),
  normal: N('法线图', 'Normal', '法線', '노멀'), photo: N('真人渲染', 'Photo', '写真風', '사진'), image: N('图片', 'Image', '画像', '이미지'),
};
const GENDERS = { female: N('女', 'Female', '女性', '여성'), male: N('男', 'Male', '男性', '남성'), unisex: N('中性', 'Unisex', 'ユニセックス', '중성'), pair: N('双人', 'Pair', '二人', '2인') };
const PH_CATS = {
  indoor: N('室内', 'Indoor', '室内', '실내'), urban: N('城市', 'Urban', '都市', '도시'), nature: N('自然', 'Nature', '自然', '자연'),
  outdoor: N('户外', 'Outdoor', '屋外', '야외'), studio: N('影棚', 'Studio', 'スタジオ', '스튜디오'), night: N('夜景', 'Night', '夜', '야경'), skies: N('天空', 'Skies', '空', '하늘'),
};
const SOURCES = {
  shisei: { name: 'Shisei 姿勢', url: 'https://github.com/wquguru/shisei', license: 'CC0-1.0' },
  portrait: { name: 'AI Portrait Gallery (ギア @giaaibusi)', url: 'https://ai-portrait-gallery.pages.dev/', license: 'CC0-1.0',
    note: 'The author asks (a request, not a licence term) not to repost the image files themselves. AI-generated, fictional people.' },
  polyhaven: { name: 'Poly Haven', url: 'https://polyhaven.com/hdris', license: 'CC0-1.0' },
  custom: { name: '后台上传 · Admin upload', url: '', license: '' },
};

module.exports = { N, KINDS, KIND_IDS, SERIES, VIEWS, VARIANTS, GENDERS, PH_CATS, SOURCES };
