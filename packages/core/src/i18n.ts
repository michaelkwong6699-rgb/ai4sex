export const LOCALES = ["en", "es", "ar", "hi", "ja", "ko", "zh-CN", "zh-TW"] as const;
export type Locale = (typeof LOCALES)[number];

export function normalizeLocale(input?: string | null, country?: string | null): Locale {
  const v = (input ?? "").toLowerCase();
  if (v.startsWith("zh")) {
    if (v.includes("tw") || v.includes("hk") || v.includes("mo") || v.includes("hant")) return "zh-TW";
    if (country && ["TW", "HK", "MO"].includes(country.toUpperCase())) return "zh-TW";
    return "zh-CN";
  }
  const short = v.slice(0, 2);
  return (LOCALES as readonly string[]).includes(short) ? (short as Locale) : "en";
}

/** 从多语言字段里取当前语言,没有就退回英语,再退回任意一个。 */
export function pick(map: Record<string, string> | null | undefined, locale: string): string {
  if (!map) return "";
  return map[locale] ?? map.en ?? Object.values(map)[0] ?? "";
}
