// v0.11: original prompt library (提示词库) and director casting / heritage. Customer strings in all 10 languages
// (values follow K in order); admin strings in zh + en (other languages fall back to English).
const K = ['pl.btn', 'pl.title', 'pl.search', 'pl.all', 'pl.insert', 'pl.clear', 'pl.lang', 'pl.tip', 'pl.empty', 'pl.inserted', 'pl.preview', 'pl.respect',
  'dr.cast', 'dr.cast.auto', 'dr.cast.mixed', 'dr.castHint'];

const V = {
  zh: ['提示词库', '提示词库', '搜索提示词', '全部', '插入（{n}）', '清空', '插入语言', '组合技巧：人物 + 表情 + 动作 + 镜头 + 光影 + 场景，每类选 1–2 个效果最好。英文提示词适用于大多数模型。', '没有找到。', '已插入', '将插入：',
    '人物与文化背景按真实、尊重的方式描写。请勿用来制造刻板印象或冒充真实人物。',
    '主要演员族裔 / 文化背景', '自动（按故事和目标地区）', '多元混合', '决定人物外貌的描写方式。所有人物都会按真实、尊重的方式呈现。'],
  en: ['Prompt library', 'Prompt library', 'Search prompts', 'All', 'Insert ({n})', 'Clear', 'Insert in', 'Tip: combine person + expression + action + camera + light + scene, 1–2 from each. English prompts work with most models.', 'Nothing found.', 'Inserted', 'Will insert:',
    'People and heritages are described realistically and respectfully. Do not use them to stereotype or to impersonate real people.',
    'Main cast heritage', 'Automatic (fits the story and target region)', 'Diverse mix', 'Shapes how characters look. Every character is portrayed realistically and respectfully.'],
  ms: ['Pustaka prompt', 'Pustaka prompt', 'Cari prompt', 'Semua', 'Sisip ({n})', 'Kosongkan', 'Bahasa sisipan', 'Tip: gabungkan watak + ekspresi + aksi + kamera + cahaya + lokasi, 1–2 daripada setiap satu. Prompt bahasa Inggeris sesuai untuk kebanyakan model.', 'Tiada hasil.', 'Telah disisip', 'Akan disisip:',
    'Watak dan latar budaya digambarkan secara realistik dan hormat. Jangan gunakan untuk stereotaip atau menyamar sebagai orang sebenar.',
    'Latar keturunan pelakon utama', 'Automatik (ikut cerita dan wilayah sasaran)', 'Campuran pelbagai', 'Menentukan rupa watak. Setiap watak digambarkan secara realistik dan hormat.'],
  id: ['Pustaka prompt', 'Pustaka prompt', 'Cari prompt', 'Semua', 'Sisipkan ({n})', 'Hapus pilihan', 'Bahasa sisipan', 'Tips: gabungkan tokoh + ekspresi + aksi + kamera + cahaya + lokasi, 1–2 dari masing-masing. Prompt bahasa Inggris cocok untuk sebagian besar model.', 'Tidak ditemukan.', 'Disisipkan', 'Akan disisipkan:',
    'Tokoh dan latar budaya digambarkan secara realistis dan hormat. Jangan gunakan untuk stereotip atau meniru orang sungguhan.',
    'Latar keturunan pemeran utama', 'Otomatis (sesuai cerita dan wilayah target)', 'Campuran beragam', 'Menentukan penampilan tokoh. Setiap tokoh digambarkan secara realistis dan hormat.'],
  vi: ['Thư viện prompt', 'Thư viện prompt', 'Tìm prompt', 'Tất cả', 'Chèn ({n})', 'Xóa chọn', 'Ngôn ngữ chèn', 'Mẹo: kết hợp nhân vật + biểu cảm + hành động + máy quay + ánh sáng + bối cảnh, mỗi loại 1–2 mục. Prompt tiếng Anh dùng được với hầu hết mô hình.', 'Không tìm thấy.', 'Đã chèn', 'Sẽ chèn:',
    'Nhân vật và nguồn gốc văn hóa được mô tả chân thực, tôn trọng. Không dùng để rập khuôn hay giả mạo người thật.',
    'Nguồn gốc dàn diễn viên chính', 'Tự động (theo câu chuyện và khu vực mục tiêu)', 'Đa dạng', 'Quyết định ngoại hình nhân vật. Mọi nhân vật đều được thể hiện chân thực, tôn trọng.'],
  th: ['คลังพรอมต์', 'คลังพรอมต์', 'ค้นหาพรอมต์', 'ทั้งหมด', 'แทรก ({n})', 'ล้าง', 'ภาษาที่แทรก', 'เคล็ดลับ: ผสมตัวละคร + สีหน้า + ท่าทาง + กล้อง + แสง + ฉาก อย่างละ 1–2 อย่าง พรอมต์ภาษาอังกฤษใช้ได้กับโมเดลส่วนใหญ่', 'ไม่พบ', 'แทรกแล้ว', 'จะแทรก:',
    'ตัวละครและภูมิหลังทางวัฒนธรรมถูกบรรยายอย่างสมจริงและให้เกียรติ ห้ามใช้เพื่อเหมารวมหรือแอบอ้างเป็นบุคคลจริง',
    'เชื้อชาติ / วัฒนธรรมของนักแสดงหลัก', 'อัตโนมัติ (ตามเรื่องและภูมิภาคเป้าหมาย)', 'หลากหลายผสม', 'กำหนดรูปลักษณ์ของตัวละคร ทุกตัวละครจะถูกนำเสนออย่างสมจริงและให้เกียรติ'],
  ja: ['プロンプト集', 'プロンプト集', 'プロンプトを検索', 'すべて', '挿入（{n}）', 'クリア', '挿入する言語', 'コツ：人物＋表情＋動作＋カメラ＋光＋シーンを各1〜2個ずつ組み合わせると効果的です。英語のプロンプトはほとんどのモデルで使えます。', '見つかりません。', '挿入しました', '挿入内容：',
    '人物と文化的背景は、リアルで敬意ある描写にしています。ステレオタイプや実在人物のなりすましには使わないでください。',
    '主要キャストのルーツ', '自動（物語と対象地域に合わせる）', '多様なミックス', '人物の外見の描き方を決めます。すべての人物をリアルで敬意ある形で描きます。'],
  ko: ['프롬프트 라이브러리', '프롬프트 라이브러리', '프롬프트 검색', '전체', '삽입 ({n})', '선택 해제', '삽입 언어', '팁: 인물 + 표정 + 동작 + 카메라 + 조명 + 장면을 각각 1~2개씩 조합하면 좋습니다. 영어 프롬프트는 대부분의 모델에서 잘 작동합니다.', '찾을 수 없습니다.', '삽입했습니다', '삽입 내용:',
    '인물과 문화 배경은 사실적이고 존중하는 방식으로 묘사합니다. 고정관념을 만들거나 실존 인물을 사칭하는 데 쓰지 마세요.',
    '주요 배역의 혈통 / 문화 배경', '자동 (이야기와 대상 지역에 맞춤)', '다양한 조합', '인물의 외모 묘사 방식을 정합니다. 모든 인물은 사실적이고 존중하는 방식으로 표현됩니다.'],
  es: ['Biblioteca de prompts', 'Biblioteca de prompts', 'Buscar prompts', 'Todo', 'Insertar ({n})', 'Borrar', 'Idioma al insertar', 'Consejo: combina persona + expresión + acción + cámara + luz + escena, 1–2 de cada una. Los prompts en inglés funcionan con la mayoría de los modelos.', 'Sin resultados.', 'Insertado', 'Se insertará:',
    'Las personas y sus orígenes se describen de forma realista y respetuosa. No los uses para crear estereotipos ni para suplantar a personas reales.',
    'Origen del reparto principal', 'Automático (según la historia y la región objetivo)', 'Mezcla diversa', 'Define cómo se ven los personajes. Todos se representan de forma realista y respetuosa.'],
  fr: ['Bibliothèque de prompts', 'Bibliothèque de prompts', 'Rechercher des prompts', 'Tout', 'Insérer ({n})', 'Effacer', 'Langue insérée', 'Astuce : combinez personne + expression + action + caméra + lumière + décor, 1 à 2 de chaque. Les prompts en anglais fonctionnent avec la plupart des modèles.', 'Aucun résultat.', 'Inséré', 'Sera inséré :',
    'Les personnes et leurs origines sont décrites de façon réaliste et respectueuse. Ne les utilisez pas pour créer des stéréotypes ni pour usurper l\'identité de personnes réelles.',
    'Origines de la distribution principale', 'Automatique (selon l\'histoire et la région visée)', 'Mélange diversifié', 'Détermine l\'apparence des personnages. Chacun est représenté de façon réaliste et respectueuse.'],
};
const out = Object.fromEntries(Object.entries(V).map(([lang, vals]) => [lang, Object.fromEntries(K.map((k, i) => [k, vals[i]]))]));

// ---- admin (zh + en) ----
Object.assign(out.zh, {
  'adm.nav.prompts': '提示词库', 'adm.pl.sub': '知音原创的提示词库：人物与多元文化背景、表情、动作、服装、镜头光影、场景节日、类型片模板。用户在导演台、AI 创作、演员 / 片场助手和 LoRA 技能里点选插入。',
  'adm.pl.stats': '共 {n} 条，已启用 {on} 条 · 内置版本 {v}。内置条目可以编辑、隐藏，改过的可以恢复默认；自己加的可以删除。',
  'adm.pl.add': '添加提示词', 'adm.pl.edit': '编辑提示词', 'adm.pl.name': '名称', 'adm.pl.prompt': '提示词（英文 / 中文）', 'adm.pl.state': '启用',
  'adm.pl.builtin': '内置', 'adm.pl.edited': '内置 · 已修改', 'adm.pl.custom': '自定义', 'adm.pl.reset': '恢复默认', 'adm.pl.resetQ': '把这条恢复为内置内容？（启用状态不变）',
  'adm.pl.delQ': '删除这条自定义提示词？', 'adm.pl.showAll': '本组全部启用', 'adm.pl.hideAll': '本组全部隐藏', 'adm.pl.bulkQ': '对当前分类（或小类）的全部条目生效？', 'adm.pl.changed': '已修改 {n} 条',
  'adm.pl.cat': '分类', 'adm.pl.grp': '小类', 'adm.pl.nameL': '名称（{l}）', 'adm.pl.promptEn': '英文提示词', 'adm.pl.promptEnHint': '大多数模型用英文效果最好；写具体的外观、动作、光线，避免空泛形容词。', 'adm.pl.promptZh': '中文提示词',
  'err.invalid_group': '请选择分类和小类', 'err.name_required': '请至少填写中文或英文名称', 'err.prompt_required': '请至少填写一种提示词', 'err.builtin_hide_only': '内置条目只能隐藏，不能删除',
});
Object.assign(out.en, {
  'adm.nav.prompts': 'Prompt library', 'adm.pl.sub': 'Attune\'s own prompt library: people and multicultural heritage, expressions, action, wardrobe, camera and light, scenes and festivals, genre templates. Users pick and insert them in the director, AI studio, actor / set assistant and LoRA skills.',
  'adm.pl.stats': '{n} prompts, {on} switched on · built-in version {v}. Built-in prompts can be edited or hidden and restored to default; your own can be deleted.',
  'adm.pl.add': 'Add prompt', 'adm.pl.edit': 'Edit prompt', 'adm.pl.name': 'Name', 'adm.pl.prompt': 'Prompt (English / Chinese)', 'adm.pl.state': 'On',
  'adm.pl.builtin': 'Built-in', 'adm.pl.edited': 'Built-in · edited', 'adm.pl.custom': 'Custom', 'adm.pl.reset': 'Restore default', 'adm.pl.resetQ': 'Restore this prompt to the built-in text? (its switch stays)',
  'adm.pl.delQ': 'Delete this custom prompt?', 'adm.pl.showAll': 'Switch all on', 'adm.pl.hideAll': 'Hide all', 'adm.pl.bulkQ': 'Apply to every prompt in the current category (or group)?', 'adm.pl.changed': '{n} changed',
  'adm.pl.cat': 'Category', 'adm.pl.grp': 'Group', 'adm.pl.nameL': 'Name ({l})', 'adm.pl.promptEn': 'English prompt', 'adm.pl.promptEnHint': 'Most models work best in English. Describe concrete looks, actions and light; avoid vague adjectives.', 'adm.pl.promptZh': 'Chinese prompt',
  'err.invalid_group': 'Choose a category and group', 'err.name_required': 'Enter a Chinese or English name', 'err.prompt_required': 'Enter at least one prompt', 'err.builtin_hide_only': 'Built-in prompts can only be hidden, not deleted',
});
export default out;
