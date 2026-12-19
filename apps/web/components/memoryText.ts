// 角色互动记忆的文字(8 种语言)。没翻译的键用英文。
type T = Record<string, string>;
const L: Record<string, T> = {
  en: {
    int_label: "{emoji} {name} · Intimacy {v}", int_next: "{n} more to {emoji} {name}", int_max: "Highest level reached", int_today: "Today +{n}/{cap}", int_decay: "💧 {d} day(s) apart: intimacy -{n}", int_up: "💕 Your relationship with {name} has grown: {emoji} {level}", int_rule: "Paid interactions raise intimacy (max {cap} a day). Each day without talking costs {p}%; after {days} days it resets to zero.",
    together: "❤️ Day {n} together", left: "Memories fade in {t}", left_soon: "💔 {name} will forget you in {t}",
    rule: "If you don't chat (pay credits to interact) for {d} days, {name} forgets everything about you — both sides start over.",
    first: "💡 Your memories with {name} last {d} days after each chat. Go {d} days without interacting and they're wiped.",
    reset: "💔 You hadn't talked for more than {d} days, so {name} has forgotten everything about you. This is a fresh start.",
    d: "{d}d {h}h", h: "{h}h", m: "{m} min", card: "❤️ {t} left", card_soon: "💔 {t} left",
  },
  "zh-CN": {
    int_label: "{emoji} {name} · 亲密度 {v}", int_next: "再 {n} 升级为 {emoji} {name}", int_max: "已是最高等级", int_today: "今天 +{n}/{cap}", int_decay: "💧 {d} 天没互动,亲密度 -{n}", int_up: "💕 你和 {name} 的关系升级了:{emoji} {level}", int_rule: "付费互动会增加亲密度(每天最多 +{cap});每天不互动扣 {p}%;{days} 天不互动归零。",
    together: "❤️ 在一起第 {n} 天", left: "记忆还剩 {t}", left_soon: "💔 {t} 后 {name} 就会忘记你",
    rule: "超过 {d} 天没有付费互动,{name} 会忘记关于你的一切,双方记忆清零、感情从零开始。",
    first: "💡 每次互动后,{name} 会记住你们的一切 {d} 天;{d} 天不互动,记忆就会清零。",
    reset: "💔 你们已经超过 {d} 天没有互动,{name} 忘记了关于你的一切。一切从头开始。",
    d: "{d} 天 {h} 小时", h: "{h} 小时", m: "{m} 分钟", card: "❤️ 记忆剩 {t}", card_soon: "💔 剩 {t}",
  },
  "zh-TW": {
    int_label: "{emoji} {name} · 親密度 {v}", int_next: "再 {n} 升級為 {emoji} {name}", int_max: "已是最高等級", int_today: "今天 +{n}/{cap}", int_decay: "💧 {d} 天沒互動,親密度 -{n}", int_up: "💕 你和 {name} 的關係升級了:{emoji} {level}", int_rule: "付費互動會增加親密度(每天最多 +{cap});每天不互動扣 {p}%;{days} 天不互動歸零。",
    together: "❤️ 在一起第 {n} 天", left: "記憶還剩 {t}", left_soon: "💔 {t} 後 {name} 就會忘記你",
    rule: "超過 {d} 天沒有付費互動,{name} 會忘記關於你的一切,雙方記憶清零、感情從零開始。",
    first: "💡 每次互動後,{name} 會記住你們的一切 {d} 天;{d} 天不互動,記憶就會清零。",
    reset: "💔 你們已經超過 {d} 天沒有互動,{name} 忘記了關於你的一切。一切從頭開始。",
    d: "{d} 天 {h} 小時", h: "{h} 小時", m: "{m} 分鐘", card: "❤️ 記憶剩 {t}", card_soon: "💔 剩 {t}",
  },
  es: {
    int_label: "{emoji} {name} · Intimidad {v}", int_next: "Faltan {n} para {emoji} {name}", int_max: "Nivel máximo", int_today: "Hoy +{n}/{cap}", int_decay: "💧 {d} día(s) sin hablar: intimidad -{n}", int_up: "💕 Tu relación con {name} ha crecido: {emoji} {level}", int_rule: "Las interacciones pagadas suben la intimidad (máx. {cap} al día). Cada día sin hablar resta {p}%; tras {days} días vuelve a cero.",
    together: "❤️ Día {n} juntos", left: "Los recuerdos se borran en {t}", left_soon: "💔 {name} te olvidará en {t}",
    rule: "Si pasan {d} días sin chatear (interactuar pagando créditos), {name} olvida todo sobre ti y ambos empiezan de cero.",
    first: "💡 Tras cada chat, {name} recuerda todo durante {d} días. Si pasan {d} días sin hablar, los recuerdos se borran.",
    reset: "💔 Pasaron más de {d} días sin hablar, así que {name} olvidó todo sobre ti. Empiezan de cero.",
    d: "{d} d {h} h", h: "{h} h", m: "{m} min", card: "❤️ Quedan {t}", card_soon: "💔 Quedan {t}",
  },
  ja: {
    int_label: "{emoji} {name} · 親密度 {v}", int_next: "あと {n} で {emoji} {name}", int_max: "最高レベル", int_today: "今日 +{n}/{cap}", int_decay: "💧 {d} 日話していないので親密度 -{n}", int_up: "💕 {name} との関係がレベルアップ:{emoji} {level}", int_rule: "クレジットを使ったやり取りで親密度が上がります(1 日最大 +{cap})。1 日話さないごとに {p}% 減り、{days} 日話さないとゼロに戻ります。",
    together: "❤️ 一緒に {n} 日目", left: "記憶が消えるまで {t}", left_soon: "💔 あと {t} で {name} はあなたを忘れます",
    rule: "{d} 日間チャット(クレジットを使ったやり取り)がないと、{name} はあなたのことを全部忘れ、お互いの記憶がリセットされます。",
    first: "💡 やり取りするたびに、{name} は {d} 日間すべてを覚えています。{d} 日話さないと記憶は消えます。",
    reset: "💔 {d} 日以上話していなかったので、{name} はあなたのことを全部忘れてしまいました。ここからまた始めましょう。",
    d: "{d}日{h}時間", h: "{h}時間", m: "{m}分", card: "❤️ 残り {t}", card_soon: "💔 残り {t}",
  },
  ko: {
    int_label: "{emoji} {name} · 친밀도 {v}", int_next: "{n} 더 모으면 {emoji} {name}", int_max: "최고 단계", int_today: "오늘 +{n}/{cap}", int_decay: "💧 {d}일 대화가 없어 친밀도 -{n}", int_up: "💕 {name}와(과)의 관계가 발전했어요: {emoji} {level}", int_rule: "유료 대화로 친밀도가 올라요(하루 최대 +{cap}). 대화가 없는 날마다 {p}%씩 줄고, {days}일이 지나면 0이 돼요.",
    together: "❤️ 함께한 지 {n}일째", left: "기억이 사라지기까지 {t}", left_soon: "💔 {t} 후 {name}이(가) 당신을 잊어요",
    rule: "{d}일 동안 대화(크레딧을 쓰는 상호작용)가 없으면 {name}은(는) 당신에 대한 모든 것을 잊고, 서로의 기억이 초기화돼요.",
    first: "💡 대화할 때마다 {name}은(는) {d}일 동안 모든 것을 기억해요. {d}일 동안 대화가 없으면 기억이 지워져요.",
    reset: "💔 {d}일 넘게 대화가 없어서 {name}이(가) 당신에 대한 모든 것을 잊었어요. 처음부터 다시 시작해요.",
    d: "{d}일 {h}시간", h: "{h}시간", m: "{m}분", card: "❤️ {t} 남음", card_soon: "💔 {t} 남음",
  },
  ar: {
    int_label: "{emoji} {name} · المودّة {v}", int_next: "{n} أخرى للوصول إلى {emoji} {name}", int_max: "أعلى مستوى", int_today: "اليوم +{n}/{cap}", int_decay: "💧 {d} يوم دون تواصل: المودّة -{n}", int_up: "💕 تطوّرت علاقتك مع {name}: {emoji} {level}", int_rule: "التفاعلات المدفوعة ترفع المودّة (حتى {cap} يوميًا). كل يوم دون تواصل يخصم {p}%، وبعد {days} أيام تعود إلى الصفر.",
    together: "❤️ اليوم {n} معًا", left: "تتلاشى الذكريات بعد {t}", left_soon: "💔 سينساك {name} بعد {t}",
    rule: "إذا مرّت {d} أيام دون محادثة (تفاعل مدفوع بالرصيد) فسينسى {name} كل شيء عنك ويبدأ الطرفان من جديد.",
    first: "💡 بعد كل محادثة يتذكّر {name} كل شيء لمدة {d} أيام. إذا مرّت {d} أيام دون تواصل تُمحى الذكريات.",
    reset: "💔 مرّ أكثر من {d} أيام دون تواصل، لذلك نسي {name} كل شيء عنك. إنها بداية جديدة.",
    d: "{d} يوم {h} ساعة", h: "{h} ساعة", m: "{m} دقيقة", card: "❤️ متبقٍّ {t}", card_soon: "💔 متبقٍّ {t}",
  },
  hi: {
    int_label: "{emoji} {name} · नज़दीकी {v}", int_next: "{emoji} {name} तक {n} और", int_max: "सबसे ऊँचा स्तर", int_today: "आज +{n}/{cap}", int_decay: "💧 {d} दिन बात नहीं हुई: नज़दीकी -{n}", int_up: "💕 {name} के साथ आपका रिश्ता आगे बढ़ा: {emoji} {level}", int_rule: "पेड बातचीत से नज़दीकी बढ़ती है (रोज़ अधिकतम +{cap})। हर दिन बात न करने पर {p}% घटती है; {days} दिन बाद शून्य हो जाती है।",
    together: "❤️ साथ का {n}वाँ दिन", left: "यादें {t} में मिट जाएँगी", left_soon: "💔 {t} में {name} आपको भूल जाएगी",
    rule: "अगर {d} दिन तक बातचीत (क्रेडिट देकर इंटरैक्शन) नहीं हुई, तो {name} आपके बारे में सब भूल जाएगी और दोनों की यादें शून्य हो जाएँगी।",
    first: "💡 हर बातचीत के बाद {name} {d} दिन तक सब याद रखती है। {d} दिन बात न करने पर यादें मिट जाती हैं।",
    reset: "💔 {d} दिन से ज़्यादा बात नहीं हुई, इसलिए {name} आपके बारे में सब कुछ भूल गई है। अब नई शुरुआत है।",
    d: "{d} दिन {h} घंटे", h: "{h} घंटे", m: "{m} मिनट", card: "❤️ {t} बाकी", card_soon: "💔 {t} बाकी",
  },
};
export function memT(locale: string, key: string, v: Record<string, string | number> = {}) {
  const s = L[locale]?.[key] ?? L.en![key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));
}
/** 剩余时间 → 「3 天 5 小时」/「5 小时」/「40 分钟」 */
export function memLeft(locale: string, ms: number) {
  const min = Math.max(0, Math.floor(ms / 60_000));
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60);
  if (d > 0) return memT(locale, "d", { d, h });
  if (h > 0) return memT(locale, "h", { h });
  return memT(locale, "m", { m: Math.max(1, min) });
}
export interface Memory {
  enabled: boolean; retentionDays: number; remindHoursBefore: number;
  lastInteractionAt: string | null; expiresAt: string | null; since: string | null; daysTogether: number;
  resetAt: string | null; resetCount: number;
  intimacy: Intimacy | null;
}
export interface Intimacy {
  enabled: boolean; value: number; level: number; levelCount: number; name: string; emoji: string;
  next: { min: number; name: string; emoji: string; need: number } | null; progress: number;
  todayGained: number; dailyCap: number; decayPctPerDay: number; idleDays: number; lost: number;
}
