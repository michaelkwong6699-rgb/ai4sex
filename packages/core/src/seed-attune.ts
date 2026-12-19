import { count } from "drizzle-orm";
import type { DB } from "./db/client.js";
import { attuneActions, attuneGifts, attuneHosts, attuneScenes } from "./db/schema.js";

export async function seedAttune(db: DB): Promise<string[]> {
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(attuneActions);
  if (Number(n) > 0) return [];
  const L = (en: string, cn: string, tw: string) => ({ en, "zh-CN": cn, "zh-TW": tw });
  await db.insert(attuneActions).values([
    { key: "idle", labels: L("Idle", "待机", "待機"), anim: "idle", sort: 0 },
    { key: "wave", labels: L("Wave", "挥手", "揮手"), anim: "wave", sort: 1 },
    { key: "nod", labels: L("Nod", "点头", "點頭"), anim: "nod", sort: 2 },
    { key: "laugh", labels: L("Laugh", "大笑", "大笑"), anim: "laugh", sort: 3 },
    { key: "dance", labels: L("Dance", "跳舞", "跳舞"), anim: "dance", sort: 4 },
    { key: "heart", labels: L("Heart", "比心", "比心"), anim: "heart", sort: 5 },
    { key: "sway", labels: L("Sway", "摇摆", "搖擺"), anim: "sway", sort: 6 },
  ]);
  await db.insert(attuneScenes).values([
    { key: "studio", labels: L("Studio", "直播间", "直播間"), imageUrl: "/static/scenes/studio.jpg", sort: 0 },
    { key: "bedroom", labels: L("Bedroom", "卧室", "臥室"), imageUrl: "/static/scenes/bedroom.jpg", sort: 1 },
    { key: "beach_night", labels: L("Beach at night", "夜晚海边", "夜晚海邊"), imageUrl: "/static/scenes/beach_night.jpg", sort: 2 },
    { key: "city_night", labels: L("City night", "城市夜景", "城市夜景"), imageUrl: "/static/scenes/city_night.jpg", sort: 3 },
    { key: "starry", labels: L("Starry sky", "星空", "星空"), imageUrl: "/static/scenes/starry.jpg", sort: 4 },
    { key: "cafe", labels: L("Café", "咖啡馆", "咖啡館"), imageUrl: "/static/scenes/cafe.jpg", sort: 5 },
  ]);
  await db.insert(attuneGifts).values([
    { labels: L("Rose", "玫瑰", "玫瑰"), emoji: "🌹", credits: 10, animation: "pop", sort: 0 },
    { labels: L("Kiss", "飞吻", "飛吻"), emoji: "💋", credits: 20, animation: "pop", sort: 1 },
    { labels: L("Champagne", "香槟", "香檳"), emoji: "🍾", credits: 50, animation: "rain", sort: 2 },
    { labels: L("Diamond", "钻石", "鑽石"), emoji: "💎", credits: 100, animation: "rain", sort: 3 },
    { labels: L("Rocket", "火箭", "火箭"), emoji: "🚀", credits: 500, animation: "fullscreen", sort: 4 },
    { labels: L("Crown", "皇冠", "皇冠"), emoji: "👑", credits: 1000, animation: "fullscreen", sort: 5 },
  ]);
  const [{ n: h } = { n: 0 }] = await db.select({ n: count() }).from(attuneHosts);
  if (Number(h) === 0) {
    const rows = await db.insert(attuneHosts).values([
      {
        slug: "luna-live", name: "Luna", avatarUrl: "/static/avatars/luna.png", gender: "female", ethnicity: "white", language: "en", personality: "sweet",
        persona: "You are Luna, a warm and playful adult live-stream host on Ai4Sex. You chat with viewers, answer questions about the platform and keep the mood fun.",
        sceneKey: "studio", voice: { rate: 1, pitch: 1.1, id: "Sweet_Girl_2" }, renderMode: "video", status: "offline", sort: 0,
        greeting: "Hi everyone, welcome to my room! Say hi in the chat 💕",
        thankTemplate: "Thank you {name} for the {gift}! You're the best 💕",
        script: [
          { text: "Hey cuties, welcome back to Luna's room! Grab a drink and stay a while.", action: "wave" },
          { text: "Tonight's topic: what makes a perfect late-night date? Tell me yours in the chat.", action: "idle" },
          { text: "Did you know you can design your own companion in the Character Canvas? I love seeing what you create.", action: "nod" },
          { text: "If you're enjoying the stream, roses and kisses make me smile!", action: "heart" },
          { text: "Let's put on some music and dance for a minute.", action: "dance" },
        ],
        knowledge: [{ title: "Ai4Sex FAQ", content: "Credits: 20 credits equal 1 US dollar. New members get 30 free credits.\nCanvas: you can create solo, duo, trio or group characters and turn images into videos.\nPayment: we accept USDT on TRC20 and BEP20, BTC, ETH and BNB.\nAffiliate: share your link and earn up to 20% cash commission on direct referrals." }],
      },
      {
        slug: "xiaoyu-live", name: "小语", avatarUrl: "/static/avatars/mei.png", gender: "female", ethnicity: "east_asian", language: "zh-CN", personality: "shy",
        persona: "你是小语,Ai4Sex 的成年数字人主播,温柔、有点害羞但很会聊天。你会回答观众关于平台的问题,也会陪大家聊心事。",
        sceneKey: "cafe", voice: { rate: 1, pitch: 1.15, id: "female-shaonv" }, renderMode: "video", status: "offline", sort: 1,
        greeting: "大家好呀,我是小语,欢迎来到我的直播间~",
        thankTemplate: "谢谢{name}送的{gift},小语好开心!💕",
        script: [
          { text: "大家好呀,我是小语,今天也来陪大家聊聊天~", action: "wave" },
          { text: "今天的话题是:你理想中的约会是什么样子的?在评论区告诉我吧。", action: "idle" },
          { text: "新朋友注册就送三十积分哦,可以先和喜欢的角色聊聊天。", action: "nod" },
          { text: "想要专属伴侣的话,可以去角色画布自己设计一个,还能做成小视频。", action: "heart" },
          { text: "如果喜欢小语,可以送我一朵玫瑰吗?嘿嘿。", action: "laugh" },
        ],
        knowledge: [{ title: "平台常见问题", content: "积分:20 积分 = 1 美元,新用户注册送 30 积分,30 天内有效。\n充值:支持 USDT(TRC20 / BEP20)、BTC、ETH、BNB。\n角色画布:可以创建单人、双人、三人或多人角色,图片还能做成视频。\n推广联盟:分享专属链接,好友充值可获得最高 20% 现金佣金。\n数字人主播:钻石会员可以创建自己的数字人主播,每小时 5 美元,按 6 分钟计费。" }],
      },
    ]).returning({ id: attuneHosts.id });
    return rows.map((r) => r.id);
  }
  return [];
}
