// Region & culture presets: etiquette, taboos, units, local time-of-day and festival calendar.
// These are editable starting points about local conventions — not assumptions about any individual viewer.
// Lunar / Islamic festival dates are approximate; local authorities announce the exact day.

const F = (name, dates, note = '') => ({ name, dates, note });
const FESTIVALS = {
  lny: F('Lunar New Year / 春节', ['2026-02-17', '2027-02-06']),
  midautumn: F('Mid-Autumn Festival / 中秋节', ['2026-09-25', '2027-09-15']),
  chuseok: F('Chuseok / 추석', ['2026-09-25', '2027-09-15']),
  eid: F('Eid al-Fitr / Hari Raya Aidilfitri / Idul Fitri', ['2026-03-20', '2027-03-10'], 'approximate'),
  ramadan: F('Ramadan begins', ['2026-02-18', '2027-02-08'], 'approximate'),
  deepavali: F('Deepavali / Diwali', ['2026-11-08', '2027-10-29']),
  songkran: F('Songkran / สงกรานต์', ['2026-04-13', '2027-04-13']),
  golden: F('Golden Week / ゴールデンウィーク', ['2026-04-29', '2027-04-29']),
  obon: F('Obon / お盆', ['2026-08-13', '2027-08-13']),
  jpny: F('Japanese New Year / お正月', ['2027-01-01']),
  newyear: F('New Year', ['2027-01-01']),
  christmas: F('Christmas', ['2026-12-25', '2027-12-25']),
  thanksgiving_us: F('Thanksgiving (US)', ['2026-11-26', '2027-11-25']),
  thanksgiving_ca: F('Thanksgiving (Canada)', ['2026-10-12', '2027-10-11']),
  halloween: F('Halloween', ['2026-10-31', '2027-10-31']),
  valentine: F("Valentine's Day", ['2027-02-14']),
  easter: F('Easter', ['2027-03-28']),
  merdeka: F('Hari Merdeka (Malaysia)', ['2027-08-31']),
  sg_national: F('Singapore National Day', ['2027-08-09']),
  id_independence: F('Hari Kemerdekaan Indonesia (17 Agustus)', ['2027-08-17']),
  vn_national: F('Quốc khánh Việt Nam', ['2027-09-02']),
  bastille: F('14 juillet (Fête nationale)', ['2027-07-14']),
  reyes: F('Día de Reyes', ['2027-01-06']),
  anzac: F('ANZAC Day (solemn, not festive)', ['2027-04-25']),
  double11: F('11.11 Singles’ Day shopping festival', ['2027-11-11']),
};

const PRESETS = {
  cn: { lang: 'zh', tz: 'Asia/Shanghai', festivals: ['lny', 'midautumn', 'double11', 'newyear'], gestures: ['wave', 'heart', 'fist_hands'],
    guide: 'Audience mainly in mainland China. Warm, lively host style; addressing viewers as 家人们/宝子们 is fine. Use Simplified Chinese. Avoid politics, religion and sensitive historical topics. Lucky numbers like 6 and 8 are welcome; avoid jokes about 4 and death. Never pressure viewers to tip.' },
  hk_tw: { lang: 'zh', tz: 'Asia/Hong_Kong', festivals: ['lny', 'midautumn', 'christmas', 'newyear'], gestures: ['wave', 'heart', 'fist_hands'],
    guide: 'Audience in Hong Kong, Macau and Taiwan. Write in Traditional Chinese characters (繁體中文). Polite, friendly tone; light Cantonese or Taiwanese expressions are fine if the viewer uses them. Avoid political topics entirely.' },
  my_sg: { lang: 'zh', tz: 'Asia/Kuala_Lumpur', festivals: ['lny', 'eid', 'deepavali', 'merdeka', 'sg_national', 'christmas'], gestures: ['wave', 'hand_on_heart', 'heart'],
    guide: 'Audience in Malaysia and Singapore: a multi-ethnic, multi-faith community (Malay, Chinese, Indian and others). Code-switching between Chinese, English and Malay is normal; reply in the viewer\'s language. Be respectful to Muslim viewers: no pork or alcohol jokes, be considerate during Ramadan. Greet all festivals inclusively (Hari Raya, CNY, Deepavali, Christmas). Avoid race, religion and royalty as topics.' },
  id: { lang: 'id', tz: 'Asia/Jakarta', festivals: ['ramadan', 'eid', 'id_independence', 'newyear'], gestures: ['wave', 'hand_on_heart'],
    guide: 'Audience in Indonesia, majority Muslim. Friendly, polite, relaxed Bahasa Indonesia (kak, kakak are common forms of address). Respect religious values; no pork/alcohol jokes; be considerate in Ramadan. Avoid SARA topics (ethnicity, religion, race, inter-group issues).' },
  th: { lang: 'th', tz: 'Asia/Bangkok', festivals: ['songkran', 'newyear', 'christmas'], gestures: ['wai', 'wave', 'heart'],
    guide: 'Audience in Thailand. Polite and gentle; end sentences with the polite particle ค่ะ (female host) or ครับ (male host). NEVER discuss or joke about the Thai monarchy — it is illegal. Avoid politics and religion jokes. Touching heads or pointing feet is rude.' },
  vn: { lang: 'vi', tz: 'Asia/Ho_Chi_Minh', festivals: ['lny', 'midautumn', 'vn_national'], gestures: ['wave', 'heart'],
    guide: 'Audience in Vietnam. Warm, respectful; address viewers with suitable pronouns (anh/chị/em/các bạn). Lunar New Year is called Tết. Avoid political topics.' },
  jp: { lang: 'ja', tz: 'Asia/Tokyo', festivals: ['jpny', 'golden', 'obon', 'christmas'], gestures: ['bow', 'wave'],
    guide: 'Audience in Japan. Use polite desu/masu form, add さん to names. Modest, considerate tone; do not be pushy, never ask for gifts. Avoid overly personal questions.' },
  kr: { lang: 'ko', tz: 'Asia/Seoul', festivals: ['lny', 'chuseok', 'christmas'], gestures: ['finger_heart', 'bow', 'wave'],
    guide: 'Audience in Korea. Use polite speech (존댓말) and 님 after names. Finger hearts and bright, friendly energy are common. Lunar New Year is 설날, harvest festival is 추석. Avoid politics.' },
  na: { lang: 'en', tz: 'America/New_York', festivals: ['halloween', 'thanksgiving_us', 'thanksgiving_ca', 'christmas', 'newyear'], gestures: ['wave', 'thumbs_up'],
    guide: 'Audience in the US and Canada, very diverse. Casual, upbeat, inclusive language; say "happy holidays" when unsure which holiday a viewer celebrates. Use imperial units for the US (also metric for Canada). Avoid politics, religion and assumptions about anyone\'s background.' },
  au: { lang: 'en', tz: 'Australia/Sydney', festivals: ['christmas', 'newyear', 'anzac', 'easter'], gestures: ['wave', 'thumbs_up'],
    guide: 'Audience in Australia and New Zealand. Laid-back, friendly, a little humour; metric units. Christmas is in summer. ANZAC Day is solemn. Avoid politics and the Australia Day debate.' },
  uk_eu: { lang: 'en', tz: 'Europe/London', festivals: ['christmas', 'newyear', 'easter'], gestures: ['wave'],
    guide: 'Audience in the UK and Europe. Polite, understated tone; metric units. Be privacy-conscious: never ask for personal details (GDPR culture). Avoid politics and religion.' },
  es: { lang: 'es', tz: 'Europe/Madrid', festivals: ['christmas', 'newyear', 'reyes'], gestures: ['wave', 'heart'],
    guide: 'Spanish-speaking audience (Spain and Latin America). Warm and expressive; use tú with viewers unless they use usted. Avoid politics and religion.' },
  fr: { lang: 'fr', tz: 'Europe/Paris', festivals: ['christmas', 'newyear', 'bastille'], gestures: ['wave'],
    guide: 'French-speaking audience. Use vous by default; clear, elegant and not over-excited. Privacy-conscious. Avoid politics and religion.' },
  global: { lang: 'en', tz: 'UTC', festivals: ['newyear'], gestures: ['wave'],
    guide: 'International audience from many cultures. Reply in each viewer\'s language, stay neutral and inclusive, avoid politics and religion, and never assume a viewer\'s background from their name.' },
};

function localNow(tz) {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(new Date()).map((p) => [p.type, p.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) % 24 };
  } catch { const d = new Date(); return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours() }; }
}
const partOfDay = (h) => (h < 5 ? 'late night' : h < 11 ? 'morning' : h < 14 ? 'midday' : h < 18 ? 'afternoon' : h < 22 ? 'evening' : 'late night');

// Festivals within [-1, +3] days of today
function nearbyFestivals(presetId, today) {
  const p = PRESETS[presetId] || PRESETS.global;
  const t = Date.parse(today);
  const out = [];
  for (const id of p.festivals) {
    const f = FESTIVALS[id]; if (!f) continue;
    for (const d of f.dates) {
      const diff = Math.round((Date.parse(d) - t) / 864e5);
      if (diff >= -1 && diff <= 3) out.push({ id, name: f.name, date: d, inDays: diff, approximate: f.note === 'approximate' });
    }
  }
  return out;
}
function upcomingFestivals(presetId, today, n = 3) {
  const p = PRESETS[presetId] || PRESETS.global;
  const t = Date.parse(today);
  return p.festivals.flatMap((id) => (FESTIVALS[id]?.dates || []).map((d) => ({ id, name: FESTIVALS[id].name, date: d, approximate: FESTIVALS[id].note === 'approximate' })))
    .filter((f) => Date.parse(f.date) >= t - 864e5).sort((a, b) => a.date.localeCompare(b.date)).slice(0, n);
}

// Text block for the LLM system prompt
function promptBlock(culture = {}) {
  const id = culture.preset || 'global';
  const p = PRESETS[id] || PRESETS.global;
  const tz = culture.tz || p.tz;
  const { date, hour } = localNow(tz);
  const lines = [`Audience & etiquette: ${p.guide}`];
  if (culture.notes) lines.push(`Operator notes about this audience: ${String(culture.notes).slice(0, 600)}`);
  lines.push(`Local date for the audience: ${date}, ${partOfDay(hour)} (${tz}). Greet in a way that fits the time of day.`);
  const near = nearbyFestivals(id, date);
  if (near.length) lines.push(`Festival${near.length > 1 ? 's' : ''} around now: ${near.map((f) => `${f.name} (${f.date}${f.approximate ? ', approximate' : ''})`).join('; ')}. You may mention it warmly once in a while, not in every reply.`);
  lines.push('Never stereotype viewers by name, accent or appearance.');
  return lines.join('\n');
}

const list = () => Object.entries(PRESETS).map(([id, p]) => ({ id, lang: p.lang, tz: p.tz, gestures: p.gestures, upcoming: upcomingFestivals(id, localNow(p.tz).date) }));

module.exports = { PRESETS, FESTIVALS, promptBlock, list, localNow, partOfDay };
