// v0.4: output resolutions & pose references (火柴图 / 黑白膜图)
const zh = {
  'res.480p': '480p 标清', 'res.720p': '720p 高清', 'res.1080p': '1080p 全高清', 'res.2k': '2K', 'res.4k': '4K 超高清', 'res.hint': '清晰度越高，积分越多（按倍率计算）。',
  'create.tab.pose': '姿势参考', 'err.resolution_disabled': '该清晰度未开放',
  // admin
  'adm.rs.title': '输出清晰度', 'adm.rs.sub': '选择对用户开放哪些清晰度，并设置价格倍率。用于 AI 创作的视频生成和导演台的镜头视频。', 'adm.rs.offer': '开放', 'adm.rs.mult': '价格倍率', 'adm.rs.example': '示例：10 秒镜头 × 3 积分/秒',
  'adm.rs.exampleV': '{n} 积分', 'adm.rs.note': '只开放上游视频服务真正支持的清晰度；清晰度会通过 {{resolution}} 变量传给上游。至少保留一个。', 'err.resolution_required': '至少开放一种清晰度',
};
const en = {
  'res.480p': '480p SD', 'res.720p': '720p HD', 'res.1080p': '1080p Full HD', 'res.2k': '2K', 'res.4k': '4K Ultra HD', 'res.hint': 'Higher resolution costs more credits (by multiplier).',
  'create.tab.pose': 'Pose references', 'err.resolution_disabled': 'This resolution is not available',
  'adm.rs.title': 'Output resolutions', 'adm.rs.sub': 'Choose which resolutions users can pick and their price multiplier. Applies to AI Studio video and Director shot videos.', 'adm.rs.offer': 'Offered', 'adm.rs.mult': 'Price multiplier', 'adm.rs.example': 'Example: 10 s shot × 3 credits/s',
  'adm.rs.exampleV': '{n} credits', 'adm.rs.note': 'Only offer resolutions your video upstreams actually support; the value is passed as {{resolution}}. Keep at least one.', 'err.resolution_required': 'Keep at least one resolution available',
};
const ms = {
  'res.480p': '480p SD', 'res.720p': '720p HD', 'res.1080p': '1080p Full HD', 'res.2k': '2K', 'res.4k': '4K Ultra HD', 'res.hint': 'Resolusi lebih tinggi memerlukan lebih banyak kredit (ikut pengganda).',
  'create.tab.pose': 'Rujukan pose', 'err.resolution_disabled': 'Resolusi ini tidak tersedia',
};
const id = {
  'res.480p': '480p SD', 'res.720p': '720p HD', 'res.1080p': '1080p Full HD', 'res.2k': '2K', 'res.4k': '4K Ultra HD', 'res.hint': 'Resolusi lebih tinggi butuh lebih banyak kredit (sesuai pengali).',
  'create.tab.pose': 'Referensi pose', 'err.resolution_disabled': 'Resolusi ini tidak tersedia',
};
const vi = {
  'res.480p': '480p SD', 'res.720p': '720p HD', 'res.1080p': '1080p Full HD', 'res.2k': '2K', 'res.4k': '4K Ultra HD', 'res.hint': 'Độ phân giải càng cao càng tốn điểm (theo hệ số).',
  'create.tab.pose': 'Tham chiếu tư thế', 'err.resolution_disabled': 'Độ phân giải này chưa mở',
};
const th = {
  'res.480p': '480p SD', 'res.720p': '720p HD', 'res.1080p': '1080p Full HD', 'res.2k': '2K', 'res.4k': '4K Ultra HD', 'res.hint': 'ความละเอียดสูงขึ้นใช้เครดิตมากขึ้น (ตามตัวคูณ)',
  'create.tab.pose': 'ท่าทางอ้างอิง', 'err.resolution_disabled': 'ความละเอียดนี้ยังไม่เปิดให้ใช้',
};
const ja = {
  'res.480p': '480p SD', 'res.720p': '720p HD', 'res.1080p': '1080p フルHD', 'res.2k': '2K', 'res.4k': '4K', 'res.hint': '高解像度ほどクレジットが増えます（倍率で計算）。',
  'create.tab.pose': 'ポーズ参照', 'err.resolution_disabled': 'この解像度は利用できません',
};
const ko = {
  'res.480p': '480p SD', 'res.720p': '720p HD', 'res.1080p': '1080p FHD', 'res.2k': '2K', 'res.4k': '4K UHD', 'res.hint': '해상도가 높을수록 크레딧이 더 듭니다(배율 적용).',
  'create.tab.pose': '포즈 참고', 'err.resolution_disabled': '이 해상도는 사용할 수 없습니다',
};
const es = {
  'res.480p': '480p SD', 'res.720p': '720p HD', 'res.1080p': '1080p Full HD', 'res.2k': '2K', 'res.4k': '4K Ultra HD', 'res.hint': 'Más resolución cuesta más créditos (según multiplicador).',
  'create.tab.pose': 'Referencias de pose', 'err.resolution_disabled': 'Esta resolución no está disponible',
};
const fr = {
  'res.480p': '480p SD', 'res.720p': '720p HD', 'res.1080p': '1080p Full HD', 'res.2k': '2K', 'res.4k': '4K Ultra HD', 'res.hint': 'Une résolution plus élevée coûte plus de crédits (selon le multiplicateur).',
  'create.tab.pose': 'Références de pose', 'err.resolution_disabled': 'Cette résolution n’est pas disponible',
};
export default { zh, en, ms, id, vi, th, ja, ko, es, fr };
