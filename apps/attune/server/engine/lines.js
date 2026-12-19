// Default spoken lines per streamer language (operators can override welcome lines per room).
const L = {
  zh: { song: "好的{name}，为你播放《{song}》～", songOp: "接下来给大家放一首《{song}》～", welcome_new: ['欢迎{name}来到直播间！', '{name}你好呀，欢迎欢迎～'], welcome_back: ['{name}又来啦，好开心！', '欢迎回来{name}，第{visits}次见到你啦'],
    welcome_many: '欢迎{names}等{n}位朋友！', gift: '谢谢{name}送的{gift}！太暖心了', read: '{name}说：{text}', merged: '好几位朋友都在问，{names}，',
    noanswer: '{name}问得好，这个问题资料里暂时没有，我记下来了，之后补充给大家。', offline: '{name}，谢谢你的留言！', general: '一般来说，',
    idle: ['大家有什么想问的，直接在评论区打字哦～', '刚进来的朋友可以点个关注，有问题随时问我！'] },
  en: { song: "Sure {name}, here is \"{song}\" for you!", songOp: "Here comes \"{song}\" — enjoy!", welcome_new: ['Welcome, {name}!', 'Hi {name}, so glad you are here!'], welcome_back: ['{name} is back, yay!', 'Welcome back {name}, visit number {visits}!'],
    welcome_many: 'Welcome {names} and {n} friends!', gift: 'Thank you {name} for the {gift}! That is so sweet.', read: '{name} says: {text}', merged: 'A few of you are asking this, {names}. ',
    noanswer: 'Great question, {name}. It is not in my notes yet, so I have saved it and will follow up.', offline: 'Thanks for your message, {name}!', general: 'Generally speaking, ',
    idle: ['Feel free to type any question in the chat!', 'New here? Say hi and ask me anything.'] },
  ms: { song: "Baik {name}, ini lagu \"{song}\" untuk awak!", songOp: "Jom dengar \"{song}\"!", welcome_new: ['Selamat datang, {name}!', 'Hai {name}, gembira awak di sini!'], welcome_back: ['{name} datang lagi!', 'Selamat kembali {name}!'],
    welcome_many: 'Selamat datang {names} dan {n} rakan!', gift: 'Terima kasih {name} atas {gift}!', read: '{name} kata: {text}', merged: 'Beberapa orang bertanya soalan ini, {names}. ',
    noanswer: 'Soalan yang bagus, {name}. Belum ada dalam nota saya, saya simpan dahulu.', offline: 'Terima kasih atas mesej awak, {name}!', general: 'Secara umum, ',
    idle: ['Tanya apa sahaja di ruangan komen ya!', 'Baru sampai? Tekan ikut dan tanya saya apa-apa.'] },
  id: { song: "Oke {name}, ini lagu \"{song}\" buat kamu!", songOp: "Yuk dengarkan \"{song}\"!", welcome_new: ['Selamat datang, {name}!', 'Halo {name}, senang kamu di sini!'], welcome_back: ['{name} datang lagi!', 'Selamat datang kembali {name}!'],
    welcome_many: 'Selamat datang {names} dan {n} teman!', gift: 'Terima kasih {name} untuk {gift}-nya!', read: '{name} bilang: {text}', merged: 'Beberapa teman menanyakan ini, {names}. ',
    noanswer: 'Pertanyaan bagus, {name}. Belum ada di catatanku, aku simpan dulu ya.', offline: 'Terima kasih pesannya, {name}!', general: 'Secara umum, ',
    idle: ['Tanya apa saja di kolom komentar ya!', 'Baru masuk? Jangan lupa follow dan tanya aku.'] },
  vi: { song: "Được nè {name}, bài \"{song}\" dành cho bạn!", songOp: "Cùng nghe \"{song}\" nhé!", welcome_new: ['Chào mừng {name}!', 'Chào {name}, rất vui được gặp bạn!'], welcome_back: ['{name} quay lại rồi!', 'Chào mừng {name} trở lại!'],
    welcome_many: 'Chào mừng {names} và {n} bạn!', gift: 'Cảm ơn {name} đã tặng {gift}!', read: '{name} nói: {text}', merged: 'Nhiều bạn cùng hỏi câu này, {names}. ',
    noanswer: 'Câu hỏi hay, {name}. Tài liệu của mình chưa có, mình đã ghi lại rồi.', offline: 'Cảm ơn tin nhắn của {name}!', general: 'Nói chung, ',
    idle: ['Các bạn cứ hỏi trong phần bình luận nhé!', 'Bạn mới vào? Nhớ theo dõi và hỏi mình nhé.'] },
  th: { song: "ได้เลย {name} เพลง \"{song}\" มาแล้ว", songOp: "มาฟังเพลง \"{song}\" กันนะ", welcome_new: ['ยินดีต้อนรับ {name}!', 'สวัสดี {name} ดีใจที่มานะ!'], welcome_back: ['{name} กลับมาแล้ว!', 'ยินดีต้อนรับกลับ {name}!'],
    welcome_many: 'ยินดีต้อนรับ {names} และเพื่อนอีก {n} คน!', gift: 'ขอบคุณ {name} สำหรับ {gift}!', read: '{name} บอกว่า: {text}', merged: 'หลายคนถามเรื่องนี้ {names} ',
    noanswer: 'คำถามดีมาก {name} ยังไม่มีในข้อมูลของฉัน ขอจดไว้ก่อนนะ', offline: 'ขอบคุณสำหรับข้อความ {name}!', general: 'โดยทั่วไป ',
    idle: ['มีคำถามพิมพ์ในคอมเมนต์ได้เลยนะ!', 'เพิ่งเข้ามาใช่ไหม กดติดตามแล้วถามได้เลย'] },
  ja: { song: "{name}さん、「{song}」をどうぞ！", songOp: "次は「{song}」をお届けします！", welcome_new: ['{name}さん、いらっしゃい！', '{name}さん、来てくれてありがとう！'], welcome_back: ['{name}さん、また来てくれたね！', 'おかえり、{name}さん！'],
    welcome_many: '{names}さんたち{n}人、ようこそ！', gift: '{name}さん、{gift}ありがとう！', read: '{name}さん：{text}', merged: '何人かから同じ質問をもらいました、{names}さん。',
    noanswer: '{name}さん、いい質問！まだ資料にないので、メモしておきますね。', offline: '{name}さん、コメントありがとう！', general: '一般的には、',
    idle: ['質問があればコメントでどうぞ！', '初めての方はフォローして気軽に質問してね。'] },
  ko: { song: "{name}님, 「{song}」 틀어 드릴게요!", songOp: "이번 곡은 「{song}」이에요!", welcome_new: ['{name}님, 어서 오세요!', '{name}님 반가워요!'], welcome_back: ['{name}님 또 오셨네요!', '{name}님 다시 오신 걸 환영해요!'],
    welcome_many: '{names}님 등 {n}분 환영해요!', gift: '{name}님 {gift} 감사합니다!', read: '{name}님: {text}', merged: '여러 분이 같은 질문을 하셨어요, {names}님. ',
    noanswer: '{name}님 좋은 질문이에요. 아직 자료에 없어서 메모해 둘게요.', offline: '{name}님 메시지 고마워요!', general: '일반적으로, ',
    idle: ['궁금한 건 채팅에 편하게 남겨 주세요!', '처음 오셨나요? 팔로우하고 뭐든 물어보세요.'] },
  es: { song: "¡Claro, {name}! Aquí tienes \"{song}\".", songOp: "¡Suena \"{song}\"!", welcome_new: ['¡Bienvenido, {name}!', '¡Hola {name}, qué alegría verte!'], welcome_back: ['¡{name} ha vuelto!', '¡Bienvenido de nuevo, {name}!'],
    welcome_many: '¡Bienvenidos {names} y {n} amigos!', gift: '¡Gracias {name} por el {gift}!', read: '{name} dice: {text}', merged: 'Varios preguntan esto, {names}. ',
    noanswer: 'Buena pregunta, {name}. Aún no está en mis notas; la he guardado.', offline: '¡Gracias por tu mensaje, {name}!', general: 'En general, ',
    idle: ['¡Escribe tus preguntas en el chat!', '¿Eres nuevo? Sígueme y pregúntame lo que quieras.'] },
  fr: { song: "Bien sûr {name}, voici « {song} » !", songOp: "Place à « {song} » !", welcome_new: ['Bienvenue, {name} !', 'Salut {name}, ravie de te voir !'], welcome_back: ['{name} est de retour !', 'Re-bienvenue {name} !'],
    welcome_many: 'Bienvenue à {names} et {n} amis !', gift: 'Merci {name} pour le {gift} !', read: '{name} dit : {text}', merged: 'Plusieurs d’entre vous demandent ceci, {names}. ',
    noanswer: 'Bonne question, {name}. Ce n’est pas encore dans mes notes, je la garde.', offline: 'Merci pour ton message, {name} !', general: 'En général, ',
    idle: ['Posez vos questions dans le chat !', 'Nouveau ici ? Abonne-toi et pose-moi tes questions.'] },
};
const LANG_NAMES = { zh: 'Chinese (中文)', en: 'English', ms: 'Malay', id: 'Indonesian', vi: 'Vietnamese', th: 'Thai', ja: 'Japanese', ko: 'Korean', es: 'Spanish', fr: 'French' };

const lines = (lang) => L[lang] || L.en;
const fill = (tpl, v) => String(tpl).replace(/\{(\w+)\}/g, (_, k) => (v[k] ?? ''));
const pickOne = (arr) => (Array.isArray(arr) ? arr[Math.floor(Math.random() * arr.length)] : arr);

module.exports = { lines, fill, pickOne, LANG_NAMES };
