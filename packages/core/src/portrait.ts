import { AppError } from "./services.js";

/** 24 小时内最多请求多少次角色形象图(防误点、防账号被盗时花光上游余额)。失败的也算:超时的请求上游可能照样扣费 */
export const PORTRAIT_DAILY_LIMIT = 60;

/** 硬规则:角色必须成年。描述里出现未成年人的说法就拒绝 */
const UNDERAGE = [
  /\b(teen|teens|teenaged?|teenagers?|preteens?|under-?age|minors?|child|children|childlike|kids?|toddlers?|school-?(girl|boy)s?|loli|shota)\b/i,
  /(?<!\d)(1[0-7]|\d)[\s-]*(yo\b|y\/o|years?[\s-]*old)/i,
  /未成年|萝莉|蘿莉|正太|少女|小学生|小學生|初中生|高中生|中学生|中學生|儿童|兒童|小孩/,
  /(?<!\d)(1[0-7]|\d)\s*[岁歲]/,
];

export const mentionsMinor = (text: string) => UNDERAGE.some((re) => re.test(text));

/** 角色的外貌描述 → 写实形象照提示词 */
export function portraitPrompt(c: { imagePrompt: string; age: number }) {
  const look = c.imagePrompt.trim();
  if (!look) throw new AppError("IMAGE_PROMPT_REQUIRED");
  if ((c.age > 0 && c.age < 18) || mentionsMinor(look)) throw new AppError("AGE_UNDER_18");
  return `Photorealistic portrait photograph. ${look}. ${c.age ? `An adult, ${c.age} years old` : "An adult in their mid twenties"}, fully clothed. `
    + "Exactly one person, upper body, looking at the camera, natural skin texture, realistic hair, soft natural light, 85mm lens, shallow depth of field, vertical 3:4 framing. No text, no logo.";
}
