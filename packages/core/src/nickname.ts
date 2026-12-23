// 公开昵称:直播间等别人看得到的地方只显示它。全站不重复。
const MIN = 2, MAX = 20;

/** 整理后的昵称;不合格返回 null。2–20 个字,至少有一个文字 / 数字 / 表情,不能带 @(防止误填邮箱) */
export function cleanNickname(raw: string): string | null {
  const s = raw.normalize("NFKC")
    .replace(/[\p{Cc}\p{Cs}\p{Co}\p{Cn}\p{Bidi_Control}\u200B\u2060\uFEFF]/gu, " ") // 控制字符、文字方向控制符、零宽空格;保留印地语、阿拉伯语和组合表情要用的连接符
    .replace(/\s+/g, " ").trim();
  const n = [...s].length;
  const visible = s.replace(/\p{Default_Ignorable_Code_Point}/gu, "");
  if (n < MIN || n > MAX || s.includes("@") || !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(visible)) return null;
  return s;
}

/** 查重用:大小写、空格、全角半角、隐形字符的差别都不算 */
export const nicknameKey = (nickname: string) =>
  nickname.normalize("NFKC").replace(/[\p{Default_Ignorable_Code_Point}\s]/gu, "").toLowerCase().normalize("NFC");

/** 没有昵称的账号在公开场合的代称。绝不能用注册名或邮箱前缀代替 */
export const ANON_NAME = "member";
