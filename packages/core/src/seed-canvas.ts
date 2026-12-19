import { count } from "drizzle-orm";
import type { DB } from "./db/client.js";
import { canvasOptions, creditPackages } from "./db/schema.js";

// [key, en, 简体, 繁體, prompt, minTier?, ethnicities?]
type Row = [string, string, string, string, string, string?, string[]?];
const C: Record<string, Row[]> = {
  gender: [
    ["female", "Woman", "女性", "女性", "woman"], ["male", "Man", "男性", "男性", "man"],
    ["trans_woman", "Trans woman", "跨性别女性", "跨性別女性", "transgender woman"], ["trans_man", "Trans man", "跨性别男性", "跨性別男性", "transgender man"],
    ["nonbinary", "Non-binary", "非二元", "非二元", "androgynous non-binary person"],
  ],
  age: [
    ["a18_21", "18–21", "18–21 岁", "18–21 歲", "young adult (around 20 years old)"], ["a22_29", "22–29", "22–29 岁", "22–29 歲", "mid-twenties"],
    ["a30_39", "30–39", "30–39 岁", "30–39 歲", "thirty-something"], ["a40_49", "40–49", "40–49 岁", "40–49 歲", "mature forty-something"],
    ["a50p", "50+", "50 岁以上", "50 歲以上", "elegant fifty-something"],
  ],
  ethnicity: [
    ["east_asian", "East Asian", "东亚", "東亞", "East Asian"], ["southeast_asian", "Southeast Asian", "东南亚", "東南亞", "Southeast Asian"],
    ["south_asian", "South Asian", "南亚", "南亞", "South Asian"], ["white", "White / European", "白人 / 欧洲", "白人 / 歐洲", "European"],
    ["black", "Black / African", "黑人 / 非洲", "黑人 / 非洲", "Black"], ["latina", "Latin / Hispanic", "拉丁裔", "拉丁裔", "Latin American"],
    ["middle_eastern", "Middle Eastern", "中东", "中東", "Middle Eastern"], ["mixed", "Mixed", "混血", "混血", "mixed-race"],
  ],
  skin: [
    ["fair", "Fair", "白皙", "白皙", "fair"], ["light", "Light", "浅色", "淺色", "light"], ["medium", "Medium", "中等", "中等", "medium"],
    ["olive", "Olive", "橄榄色", "橄欖色", "olive"], ["tan", "Tan", "小麦色", "小麥色", "tanned"], ["brown", "Brown", "棕色", "棕色", "brown"], ["dark", "Dark", "深色", "深色", "dark"],
  ],
  hair_style: [
    ["long_straight", "Long straight", "长直发", "長直髮", "long straight"], ["long_wavy", "Long wavy", "长卷发", "長捲髮", "long wavy"],
    ["bob", "Bob", "波波头", "鮑伯頭", "bob-cut"], ["pixie", "Pixie", "精灵短发", "精靈短髮", "pixie-cut"], ["ponytail", "Ponytail", "马尾", "馬尾", "ponytail"],
    ["bun", "Bun", "丸子头", "丸子頭", "neat bun"], ["braids", "Braids", "辫子", "辮子", "braided"], ["curly", "Curly", "小卷", "小捲", "curly"],
    ["short", "Short crop", "短发", "短髮", "short cropped"], ["buzz", "Buzz cut", "寸头", "寸頭", "buzz-cut"],
  ],
  hair_color: [
    ["black", "Black", "黑色", "黑色", "jet black"], ["brown", "Brown", "棕色", "棕色", "chestnut brown"], ["blonde", "Blonde", "金色", "金色", "blonde"],
    ["red", "Red", "红色", "紅色", "auburn red"], ["silver", "Silver", "银色", "銀色", "silver"], ["pink", "Pink", "粉色", "粉色", "pastel pink", "silver"],
    ["blue", "Blue", "蓝色", "藍色", "electric blue", "silver"],
  ],
  face: [
    ["oval", "Oval", "鹅蛋脸", "鵝蛋臉", "oval"], ["round", "Round", "圆脸", "圓臉", "round"], ["heart", "Heart", "心形脸", "心形臉", "heart-shaped"],
    ["square", "Square jaw", "方脸", "方臉", "strong square-jawed"], ["diamond", "Diamond", "菱形脸", "菱形臉", "high-cheekboned"],
  ],
  body: [
    ["slim", "Slim", "纤细", "纖細", "slim"], ["athletic", "Athletic", "健美", "健美", "athletic"], ["curvy", "Curvy", "丰满", "豐滿", "curvy"],
    ["muscular", "Muscular", "肌肉", "肌肉", "muscular"], ["plus", "Plus-size", "大码", "大碼", "plus-size"],
  ],
  outfit: [
    ["casual", "Casual", "休闲", "休閒", "casual everyday clothes"], ["evening", "Evening dress / suit", "晚礼服 / 西装", "晚禮服 / 西裝", "elegant evening wear"],
    ["office", "Office", "职场", "職場", "smart office attire"], ["sport", "Sportswear", "运动装", "運動裝", "fitted sportswear"],
    ["swim", "Swimwear", "泳装", "泳裝", "swimwear"], ["traditional", "Traditional (by era)", "传统服饰(随时代)", "傳統服飾(隨時代)", "traditional clothing matching the era"],
    ["lingerie", "Lingerie", "内衣", "內衣", "tasteful lingerie", "standard"], ["leather", "Leather", "皮衣", "皮衣", "black leather outfit", "diamond"],
    ["costume", "Costume / cosplay", "角色扮演服", "角色扮演服", "stylish costume", "diamond"],
  ],
  era: [
    ["modern", "Modern", "现代", "現代", "modern day"], ["near_modern", "1900s–1940s", "近代(1900–1940 年代)", "近代(1900–1940 年代)", "early 20th century vintage"],
    ["medieval", "Medieval Europe", "中世纪欧洲", "中世紀歐洲", "medieval European", undefined, ["white", "mixed"]],
    ["victorian", "Victorian", "维多利亚时代", "維多利亞時代", "Victorian era", undefined, ["white", "mixed", "black"]],
    ["ancient_rome", "Ancient Rome / Greece", "古罗马 / 古希腊", "古羅馬 / 古希臘", "ancient Greco-Roman", undefined, ["white", "middle_eastern", "mixed"]],
    ["tang", "Chinese dynasty (Tang/Song/Ming)", "中国朝代(唐/宋/明)", "中國朝代(唐/宋/明)", "ancient Chinese dynasty (hanfu)", undefined, ["east_asian"]],
    ["edo", "Edo Japan", "日本江户", "日本江戶", "Edo-period Japanese", undefined, ["east_asian"]],
    ["joseon", "Joseon Korea", "朝鲜王朝", "朝鮮王朝", "Joseon-dynasty Korean", undefined, ["east_asian"]],
    ["colonial", "Colonial era", "殖民时代", "殖民時代", "colonial-era 1920s Southeast Asian", undefined, ["southeast_asian", "south_asian", "east_asian"]],
    ["mughal", "Mughal", "莫卧儿", "蒙兀兒", "Mughal-era royal", undefined, ["south_asian"]],
    ["arabian", "Arabian nights", "天方夜谭", "天方夜譚", "Arabian nights palace", undefined, ["middle_eastern"]],
    ["fantasy", "Fantasy", "奇幻", "奇幻", "high fantasy", "diamond"], ["cyberpunk", "Cyberpunk", "赛博朋克", "賽博朋克", "neon cyberpunk future", "diamond"],
  ],
  scene: [
    ["bedroom", "Bedroom", "卧室", "臥室", "in a cozy bedroom with warm lamp light"], ["beach", "Beach", "海滩", "海灘", "on a tropical beach at sunset"],
    ["city_night", "City at night", "城市夜景", "城市夜景", "on a city rooftop at night with bokeh lights"], ["cafe", "Café", "咖啡馆", "咖啡館", "in a sunlit café"],
    ["office", "Office", "办公室", "辦公室", "in a modern office"], ["palace", "Palace", "宫殿", "宮殿", "in an opulent palace hall"],
    ["garden", "Garden", "花园", "花園", "in a blooming garden"], ["onsen", "Hot spring", "温泉", "溫泉", "at a steamy outdoor hot spring"],
    ["club", "Nightclub", "夜店", "夜店", "in a neon nightclub"], ["rain", "Rainy street", "雨夜街头", "雨夜街頭", "on a rainy street with reflections"],
  ],
  action_single: [
    ["smile", "Smiling at camera", "对镜头微笑", "對鏡頭微笑", "smiling warmly at the camera"], ["sit_bed", "Sitting on the bed", "坐在床边", "坐在床邊", "sitting on the edge of a bed"],
    ["walk", "Walking towards you", "向你走来", "向你走來", "walking towards the camera"], ["dance", "Dancing", "跳舞", "跳舞", "dancing gracefully"],
    ["lie", "Lying down", "躺着", "躺著", "lying down relaxed, looking at the camera"], ["over_shoulder", "Looking back", "回眸", "回眸", "looking back over the shoulder"],
    ["stretch", "Stretching", "伸懒腰", "伸懶腰", "stretching languidly"], ["kiss", "Blowing a kiss", "飞吻", "飛吻", "blowing a kiss to the camera"],
  ],
  action_group: [
    ["pose", "Posing together", "合影", "合影", "posing together for a photo"], ["hug", "Hugging", "拥抱", "擁抱", "hugging affectionately"],
    ["dance", "Dancing together", "一起跳舞", "一起跳舞", "dancing together"], ["toast", "Toasting drinks", "举杯", "舉杯", "toasting champagne glasses"],
    ["walk", "Walking side by side", "并肩走", "並肩走", "walking side by side"], ["pillow", "Pillow fight", "枕头大战", "枕頭大戰", "having a playful pillow fight"],
    ["party", "Party", "派对", "派對", "partying and laughing"],
  ],
};

export async function seedCanvas(db: DB) {
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(canvasOptions);
  if (Number(n) === 0) {
    const rows = Object.entries(C).flatMap(([category, list]) => list.map(([key, en, cn, tw, prompt, minTier, eth], i) => ({
      category, key, labels: { en, "zh-CN": cn, "zh-TW": tw }, prompt, minTier: minTier ?? "free", ethnicities: eth ?? [], sort: i,
    })));
    await db.insert(canvasOptions).values(rows);
  }
  // 会员卡(默认下架,价格请在后台确认后再上架)
  const [{ n: cards } = { n: 0 }] = await db.select({ n: count() }).from(creditPackages);
  if (Number(cards) > 0) {
    const existing = await db.select({ name: creditPackages.name }).from(creditPackages);
    if (!existing.some((e) => e.name.startsWith("Quarterly"))) {
      await db.insert(creditPackages).values([
        { name: "Quarterly card · 季卡", priceUsdCents: 2990, credits: 400, bonusCredits: 0, tierGrant: "silver", tierDays: 90, isActive: false, sort: 20 },
        { name: "Half-year card · 半年卡", priceUsdCents: 4990, credits: 700, bonusCredits: 0, tierGrant: "gold", tierDays: 180, isActive: false, sort: 21 },
        { name: "Annual card · 年卡", priceUsdCents: 8990, credits: 1300, bonusCredits: 0, tierGrant: "diamond", tierDays: 365, isActive: false, sort: 22 },
      ]);
    }
  }
}
