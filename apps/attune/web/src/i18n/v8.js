// v0.6.1: upload limit (admin-set, default 60 MB per upload / per reference set), up to 9 references incl. GIFs and videos
const zh = {
  'create.modeD.refs': '上传最多 9 个参考图、动图或视频，保持人物、服装或场景一致。', 'create.refs': '参考素材（最多 9 个）', 'create.nFiles': '已选 {n} 个',
  'up.types': '图片、动图或视频', 'up.quota': '{count}/{max} 个 · {used} / {limit} MB', 'up.videoNote': '视频参考只在支持的视频模型上生效（如 Seedance 2.5），其他模型会自动略过。',
  'err.upload_too_large': '上传的文件合计不能超过 {limit_mb} MB，请压缩或减少文件后再试。', 'err.refs_limit': '参考文件最多 {max} 个。',
  'err.video_ref_unsupported': '当前接入的视频模型不支持视频参考，请改用图片或动图。', 'err.primary_image_only': '主图只能是图片或动图。', 'err.file_type': '不支持这种文件格式。',
  'adm.pr.g.limits': '上传限制', 'adm.pr.gd.limits': '一次上传，或一组参考文件（最多 9 个图片 / 动图 / 视频）的合计大小上限。调大会增加存储和带宽成本。', 'adm.pr.upload_max_mb': '上传合计上限（MB，1–2048）', 'err.invalid_upload_limit': '上传上限要在 1–2048 MB 之间。',
};
const en = {
  'create.modeD.refs': 'Upload up to 9 reference images, GIFs or videos to keep the person, outfit or scene consistent.', 'create.refs': 'References (up to 9)',
  'up.types': 'Images, GIFs or videos', 'up.quota': '{count}/{max} · {used} / {limit} MB', 'up.videoNote': 'Reference videos only work with video models that support them (e.g. Seedance 2.5); other models skip them.',
  'err.upload_too_large': 'Files in one upload must total {limit_mb} MB or less. Compress them or upload fewer.', 'err.refs_limit': 'Up to {max} reference files.',
  'err.video_ref_unsupported': 'The connected video model does not accept reference videos. Use images or GIFs instead.', 'err.primary_image_only': 'The main picture must be an image or GIF.', 'err.file_type': 'This file type is not supported.',
  'adm.pr.g.limits': 'Upload limits', 'adm.pr.gd.limits': 'Maximum total size of one upload, or of one reference set (up to 9 images / GIFs / videos). Higher limits cost more storage and bandwidth.', 'adm.pr.upload_max_mb': 'Upload total limit (MB, 1–2048)', 'err.invalid_upload_limit': 'The upload limit must be between 1 and 2048 MB.',
};
const L = (types, quota, note, big, max, vid, prim, ft) => ({ 'up.types': types, 'up.quota': quota, 'up.videoNote': note, 'err.upload_too_large': big, 'err.refs_limit': max, 'err.video_ref_unsupported': vid, 'err.primary_image_only': prim, 'err.file_type': ft });
const ms = L('Gambar, GIF atau video', '{count}/{max} · {used} / {limit} MB', 'Video rujukan hanya berfungsi pada model video yang menyokongnya (cth. Seedance 2.5); model lain akan melangkaunya.',
  'Jumlah fail dalam satu muat naik tidak boleh melebihi {limit_mb} MB. Mampatkan atau kurangkan fail.', 'Maksimum {max} fail rujukan.', 'Model video yang disambung tidak menerima video rujukan. Guna gambar atau GIF.', 'Gambar utama mesti gambar atau GIF.', 'Jenis fail ini tidak disokong.');
const id = L('Gambar, GIF, atau video', '{count}/{max} · {used} / {limit} MB', 'Video referensi hanya berlaku di model video yang mendukungnya (mis. Seedance 2.5); model lain akan melewatinya.',
  'Total file dalam satu unggahan maksimal {limit_mb} MB. Kompres atau kurangi file.', 'Maksimal {max} file referensi.', 'Model video yang terhubung tidak menerima video referensi. Gunakan gambar atau GIF.', 'Gambar utama harus berupa gambar atau GIF.', 'Jenis file ini tidak didukung.');
const vi = L('Ảnh, GIF hoặc video', '{count}/{max} · {used} / {limit} MB', 'Video tham chiếu chỉ có tác dụng với mô hình video hỗ trợ (ví dụ Seedance 2.5); mô hình khác sẽ bỏ qua.',
  'Tổng dung lượng một lần tải lên không được vượt quá {limit_mb} MB. Hãy nén hoặc bớt tệp.', 'Tối đa {max} tệp tham chiếu.', 'Mô hình video đang kết nối không nhận video tham chiếu. Hãy dùng ảnh hoặc GIF.', 'Ảnh chính phải là ảnh hoặc GIF.', 'Không hỗ trợ loại tệp này.');
const th = L('รูปภาพ, GIF หรือวิดีโอ', '{count}/{max} · {used} / {limit} MB', 'วิดีโออ้างอิงใช้ได้เฉพาะกับโมเดลวิดีโอที่รองรับ (เช่น Seedance 2.5) โมเดลอื่นจะข้ามไป',
  'ไฟล์ที่อัปโหลดแต่ละครั้งรวมกันต้องไม่เกิน {limit_mb} MB โปรดบีบอัดหรือลดจำนวนไฟล์', 'ไฟล์อ้างอิงได้สูงสุด {max} ไฟล์', 'โมเดลวิดีโอที่เชื่อมต่ออยู่ไม่รับวิดีโออ้างอิง โปรดใช้รูปภาพหรือ GIF', 'ภาพหลักต้องเป็นรูปภาพหรือ GIF', 'ไม่รองรับไฟล์ประเภทนี้');
const ja = L('画像・GIF・動画', '{count}/{max} 件 · {used} / {limit} MB', '参考動画は対応する動画モデル（例：Seedance 2.5）でのみ使われ、ほかのモデルでは自動的に省かれます。',
  '1 回のアップロードは合計 {limit_mb} MB までです。圧縮するかファイルを減らしてください。', '参考ファイルは最大 {max} 件です。', '接続中の動画モデルは参考動画に対応していません。画像か GIF を使ってください。', 'メイン画像は画像か GIF にしてください。', 'このファイル形式には対応していません。');
const ko = L('이미지, GIF 또는 동영상', '{count}/{max}개 · {used} / {limit} MB', '참고 동영상은 지원하는 동영상 모델(예: Seedance 2.5)에서만 적용되며, 다른 모델은 자동으로 건너뜁니다.',
  '한 번에 올리는 파일은 합계 {limit_mb} MB를 넘을 수 없습니다. 압축하거나 파일 수를 줄이세요.', '참고 파일은 최대 {max}개입니다.', '연결된 동영상 모델은 참고 동영상을 지원하지 않습니다. 이미지나 GIF를 사용하세요.', '대표 이미지는 이미지나 GIF여야 합니다.', '지원하지 않는 파일 형식입니다.');
const es = L('Imágenes, GIF o vídeos', '{count}/{max} · {used} / {limit} MB', 'Los vídeos de referencia solo funcionan con modelos de vídeo que los admiten (p. ej., Seedance 2.5); los demás modelos los omiten.',
  'Los archivos de una subida no pueden superar {limit_mb} MB en total. Comprímelos o sube menos.', 'Máximo {max} archivos de referencia.', 'El modelo de vídeo conectado no acepta vídeos de referencia. Usa imágenes o GIF.', 'La imagen principal debe ser una imagen o un GIF.', 'Este tipo de archivo no es compatible.');
const fr = L('Images, GIF ou vidéos', '{count}/{max} · {used} / {limit} Mo', 'Les vidéos de référence ne fonctionnent qu’avec les modèles vidéo compatibles (ex. Seedance 2.5) ; les autres les ignorent.',
  'Les fichiers d’un envoi ne doivent pas dépasser {limit_mb} Mo au total. Compressez-les ou envoyez-en moins.', '{max} fichiers de référence au maximum.', 'Le modèle vidéo connecté n’accepte pas les vidéos de référence. Utilisez des images ou des GIF.', 'L’image principale doit être une image ou un GIF.', 'Ce type de fichier n’est pas pris en charge.');
export default { zh, en, ms, id, vi, th, ja, ko, es, fr };
