import { eq } from "drizzle-orm";
import type { DB } from "./db/client.js";
import type { PayCoinKey } from "./pay-coins.js";
import { settings } from "./db/schema.js";

/** 后台可配置的参数及默认值。价格、地区规则等都在这里,不写死在业务代码里。 */
export const DEFAULT_SETTINGS = {
  // 积分基础规则(全站统一)
  credits: {
    perUsd: 20, // 20 积分 = $1:用于推广积分奖励折算、佣金转积分、直播开播费、coin 价值
    affiliateCreditValidDays: 30, // 推广积分奖励有效期
    convertBonusValidDays: 365, // 佣金转积分加送部分有效期
    inviteeBonusValidDays: 365, // 被邀请人首充加送有效期
    adminGrantValidDays: 30, // 后台人工赠送积分有效期
  },
  prices: { chat_message: 1, photo: 10 }, // photo 已不再使用:聊天照片按 companion_media.imageModels 里各模型的价格收费
  // 文字回复和出图用哪些模型、按什么顺序(模型标识);空的 = 接入时的预设顺序
  ai_models: { chat: [] as string[], image: [] as string[] },
  // 注册与登录
  auth: {
    googleEnabled: true, // 显示「使用 Google 继续」(推荐);还需要在服务器配置 GOOGLE_CLIENT_ID / SECRET
    emailEnabled: true, // 邮箱注册登录
    captchaOnRegister: true, // 注册时做人类验证(Cloudflare Turnstile)
    captchaOnLogin: true, // 登录时做人类验证
    captchaOnReset: true, // 忘记密码(发重设验证码)时做人类验证
    codeTtlMinutes: 10, // 邮箱验证码有效期
    resendSeconds: 60, // 多久之后才能重发验证码
    maxCodesPerHour: 5, // 同一个邮箱每小时最多发几次
    maxAttempts: 5, // 同一个验证码最多试几次
  },
  // 角色互动记忆:用户和每一个角色(大众情人 + 私人伴侣)单独计算
  companion_memory: {
    enabled: true, // 关掉 = 记忆永久保留
    retentionDays: 7, // 超过这么多天没有付费互动 → 双向清零(角色忘记用户,用户也看不到以前的聊天),感情从零开始
    remindHoursBefore: 24, // 清零前多少小时提醒一次(Telegram 发消息;网站聊天页和首页显示倒计时)。0 = 不提醒
    archiveDays: 30, // 清零后,旧聊天在后台保留多少天(处理投诉 / 退款),到期连同图片、语音、视频文件一起删除。0 = 清零时立即删除
  },
  // 亲密度:用户和每个角色单独计算;记忆清零(companion_memory)时一起归零
  companion_intimacy: {
    enabled: true,
    points: { text: 1, voice: 2, photo: 3, videoPer5s: 2 }, // 每次成功的付费互动加多少(视频按每 5 秒)
    dailyCap: 50, // 每个角色每天最多加多少(UTC 日期),防刷
    decayPctPerDay: 5, // 每满 1 天没有互动,扣掉当前数值的百分之几(0 = 不扣)
    // 等级:达到 min 即升级。name = 8 种语言的称号;attitude = 告诉角色这个阶段该怎么对待用户(英文,发给模型)
    levels: [
      { min: 0, emoji: "🤍", name: { en: "Strangers", "zh-CN": "陌生人", "zh-TW": "陌生人", es: "Desconocidos", ja: "初対面", ko: "처음 만난 사이", ar: "غرباء", hi: "अजनबी" } as Record<string, string>,
        attitude: "You have only just met this user. Be warm, curious and friendly, but a little reserved; ask about them and let them get to know you." },
      { min: 20, emoji: "💛", name: { en: "Friends", "zh-CN": "朋友", "zh-TW": "朋友", es: "Amigos", ja: "友達", ko: "친구", ar: "أصدقاء", hi: "दोस्त" } as Record<string, string>,
        attitude: "You are becoming friends. Be relaxed and playful, share small personal things about yourself, and bring up details they told you before." },
      { min: 80, emoji: "💗", name: { en: "Crush", "zh-CN": "暧昧", "zh-TW": "曖昧", es: "Atracción", ja: "気になる仲", ko: "썸", ar: "إعجاب", hi: "क्रश" } as Record<string, string>,
        attitude: "There is growing mutual attraction. Flirt lightly, tease them, and let them feel you look forward to their messages." },
      { min: 200, emoji: "❤️", name: { en: "Lovers", "zh-CN": "恋人", "zh-TW": "戀人", es: "Pareja", ja: "恋人", ko: "연인", ar: "عشّاق", hi: "प्रेमी" } as Record<string, string>,
        attitude: "You are in a romantic relationship with the user. Be openly affectionate, use sweet pet names, say you missed them, and take the initiative." },
      { min: 500, emoji: "💞", name: { en: "Soulmates", "zh-CN": "灵魂伴侣", "zh-TW": "靈魂伴侶", es: "Almas gemelas", ja: "運命の人", ko: "소울메이트", ar: "توأم الروح", hi: "सोलमेट" } as Record<string, string>,
        attitude: "You are deeply bonded soulmates. Be devoted and tender, refer to your shared history, sense their feelings before they say them, and be the most caring and proactive." },
    ] as { min: number; emoji: string; name: Record<string, string>; attitude: string }[],
  },
  // 和大众情人聊天时的语音、照片、视频(每一项价格都可在后台改)
  companion_media: {
    voice: {
      enabled: true,
      inputCredits: 1, // 用户发一条语音(语音识别),≤ maxInputSeconds 秒;另外照常收文字聊天费
      replyCredits: 2, // 角色用语音回复一次(语音合成)
      maxInputSeconds: 60,
      autoVoiceReplyToVoice: true, // 用户发语音时,角色自动用语音回复(收 replyCredits)
      // 支持的语言 / 方言(语音识别结果不在这里 → 角色用英语回复「听不懂」)
      supportedLanguages: ["en", "es", "ar", "hi", "ja", "ko", "zh", "yue"] as string[],
      unintelligibleText: "Sorry, I couldn't understand that voice message. Please speak in one of the languages I support: English, Spanish, Arabic, Hindi, Japanese, Korean, Mandarin Chinese or Cantonese.",
      refundUnintelligible: true, // 听不懂时退还语音识别费用
    },
    // 角色照片(以角色头像为参考图,保持同一张脸)。provider = fal 时通过 fal.ai 聚合 API 调用,endpoint 可随新版本修改
    imageModels: [
      { key: "seedream", label: "Seedream 5.5", provider: "fal", endpoint: "bytedance/seedream/v5.5/edit", imageField: "image_urls", credits: 6, enabled: true, note: "fal 约 $0.054/张" },
      { key: "gpt-image", label: "GPT Image 2", provider: "fal", endpoint: "openai/gpt-image-2/edit", imageField: "image_urls", credits: 15, enabled: true, note: "按 token 计费,约 $0.1–0.3/张" },
      { key: "grok", label: "Grok Imagine", provider: "fal", endpoint: "xai/grok-imagine-image/edit", imageField: "image_url", credits: 4, enabled: true, note: "fal 约 $0.022/张" },
    ] as { key: string; label: string; provider: string; endpoint: string; imageField: string; credits: number; enabled: boolean; note?: string }[],
    // 角色短片(图生视频,以角色头像为第一帧)。按秒收费;时长上限 = min(会员等级上限, 模型上限)
    videoModels: [
      { key: "minimax-h3", label: "MiniMax H3 (Hailuo 03)", provider: "fal", endpoint: "minimax/h3/image-to-video", imageField: "image_url", durationType: "number", creditsPerSec: 6, maxSeconds: 15, enabled: true, note: "约 $0.156/秒" },
      { key: "wan-2.7", label: "Wan 2.7", provider: "fal", endpoint: "fal-ai/wan/v2.7/image-to-video", imageField: "image_url", durationType: "number", creditsPerSec: 4, maxSeconds: 15, enabled: true, note: "fal $0.10/秒" },
      { key: "wan-3.0", label: "Wan 3.0", provider: "fal", endpoint: "alibaba/wan-3.0/image-to-video", imageField: "start_image_url", durationType: "number", creditsPerSec: 6, maxSeconds: 30, enabled: true, note: "价格以 fal 页面为准" },
      { key: "seedance-2.5", label: "Seedance 2.5", provider: "fal", endpoint: "bytedance/seedance-2.5/image-to-video", imageField: "image_url", durationType: "string", creditsPerSec: 12, maxSeconds: 30, enabled: true, note: "约 $0.47/秒(720p)" },
    ] as { key: string; label: string; provider: string; endpoint: string; imageField: string; durationType: "number" | "string"; creditsPerSec: number; maxSeconds: number; enabled: boolean; note?: string }[],
    videoDurations: [5, 10, 15, 20, 30] as number[], // 可选时长;每个会员等级的上限在「角色画布 → 价格与等级」里设(免费 5 / 标准 10 / 白银 15 / 黄金 20 / 钻石 30)
    videoConcurrency: 3,
    videoTimeoutMinutes: 20,
  },
  signup_bonus: { credits: 30, validDays: 30 },
  region: { blocked: ["CN"] as string[] },
  disclaimer_version: "2026-11-01",
  payments: { underpay_tolerance_pct: 1, package_bonus_valid_days: 365 },
  // 加密货币收款地址(后台「收款设置」;留空 = 不收这条链)。改了只影响之后的新订单
  crypto_payout: { trc20: "", bep20: "", coins: { usdttrc20: true, usdtbsc: true, usdcbsc: true } as Record<PayCoinKey, boolean> },
  // 推广联盟(v2)。比例用"万分比"(bp):100 bp = 1%。
  affiliate: {
    scheme: "A" as "A" | "B" | "off",
    countryOverrides: {} as Record<string, "A" | "B" | "off">, // 例如 { "XX": "B" }
    capBp: 3500, // 每笔充值合计拨付上限 35%
    // A 方案
    l1Bp: 2000, l2Bp: 800, l3Bp: 350,
    l1MinPaidCents: 5000, // 累计充值 ≥ $50 → 一级资格
    l3MinPaidCents: 10000, // 累计充值 ≥ $100 → 一至三级 + 团队长
    unqualifiedCreditPct: 5, // 不够 $50 的邀请人:好友充值积分的 5% 作为赠送积分
    stars: [
      { star: 1, teamCents: 5_000_000, effectiveDirects: 5, bp: 100 },
      { star: 2, teamCents: 10_000_000, effectiveDirects: 8, bp: 150 },
      { star: 3, teamCents: 20_000_000, effectiveDirects: 12, bp: 200 },
      { star: 4, teamCents: 50_000_000, effectiveDirects: 20, bp: 300 },
    ],
    peerBp: 50, // 平级奖 0.5%,只发一代
    teamWindowDays: 90,
    bigLegCapPct: 50, // 单一下线伞下业绩最多计入 50%
    activeWindowDays: 30,
    // B 方案(低风险)
    bL1Bp: 2500, bL2CreditPct: 5, bL3CreditPct: 2,
    // 通用
    inviteeFirstTopupBonusPct: 10, // 被邀请人首充多送 10% 积分
    freezeDays: 7,
    convertBonusPct: 10,
    withdrawMinCents: 2000,
    withdrawFeePct: { bep20: 5, trc20: 10 } as Record<string, number>,
    addressCooldownHours: 24,
    channelFactor: { web: 1, telegram: 0 } as Record<string, number>, // Telegram 渠道已被平台抽成,默认不计佣
  },
  // 角色画布。价格单位:积分。三人 = 双人 × trioMultiplier;多人(4–10)= 双人 × groupMultiplier
  canvas: {
    enabled: true,
    prices: {
      singleImage: 10, duoImage: 16,
      companionCreateCredits: 0, // 单人图片"设为我的伴侣"收费
      singleVideoPerSec: { "768p": 8, "2k": 13 } as Record<string, number>,
      duoVideoPerSec: { "768p": 12, "2k": 20 } as Record<string, number>,
      trioMultiplier: 1.5, groupMultiplier: 2.5,
    },
    // 等级:按累计充值自动获得,或购买会员卡(积分包里设置)获得
    tiers: [
      { key: "free", label: "免费", minPaidCents: 0, maxSeconds: 5 },
      { key: "standard", label: "标准", minPaidCents: 1, maxSeconds: 10 },
      { key: "silver", label: "白银", minPaidCents: 3000, maxSeconds: 15 },
      { key: "gold", label: "黄金", minPaidCents: 5000, maxSeconds: 20 },
      { key: "diamond", label: "钻石", minPaidCents: 10000, maxSeconds: 30 },
    ],
    durations: [5, 10, 15, 20, 30],
    resolution2kMinTier: "gold",
    maxGroupSize: 10,
    videoConcurrency: 2,
    videoTimeoutMinutes: 15,
  },
  // 知音 Attune 数字人直播
  attune: {
    enabled: true,
    creatorMinTier: "diamond", // 可自定义数字人主播的最低画布等级
    maxHostsPerUser: 1, // 每个达标账号可开通的主播数(单个用户可在后台单独调整)
    creationFeeCredits: 0, // 开通一个数字人主播需支付的积分
    pricePerHourUsdCents: 500, // 开播费 $5 / 小时
    billingUnitMinutes: 6, // 最低计费单位 6 分钟
    platformFeePct: 30, // 打赏平台服务费
    coinCreditValue: 0.7, // 1 coin = 0.7 积分
    coinFreezeDays: 7,
    coinWithdraw: { bep20: { minUsdCents: 1000, feeUsdCents: 0 }, trc20: { minUsdCents: 2000, feeUsdCents: 150 } } as Record<string, { minUsdCents: number; feeUsdCents: number }>,
    questionPriceCredits: 0, // 观众发言费用(0 = 免费)
    giftsPurchasedOnly: true, // 打赏只能用购买积分(关闭后赠送积分也能打赏并变成可提现 coin,有套现风险)
    userMsgCooldownSec: 5,
    maxReplyChars: 220,
    userKnowledgeMaxChars: 6000,
    userScriptMaxLines: 30,
    lowBalanceWarnUnits: 2,
    maxConcurrentUserLive: 50,
  },
  // 知音嵌入版:完整的知音系统作为独立服务运行,与本站共用登录和积分
  attune_embed: {
    engine: "embedded" as "embedded" | "builtin", // embedded = 用完整知音;builtin = 用本站内置的简化版
    publicUrl: "", // 知音的访问地址(例如 https://live.你的域名);留空用环境变量 ATTUNE_PUBLIC_URL
    // 各功能最低会员等级(free / standard / silver / gold / diamond);off = 关闭
    features: { live: "diamond", create: "gold", director: "gold", output: "diamond", widget: "diamond" } as Record<"live" | "create" | "director" | "output" | "widget", string>,
    autoConfirmHours: 2, // 知音的扣费先预扣,超过这个小时数自动确认(之前失败会原路退回)
  },
  // 语音合成 + 数字人口型视频(知音 Attune 用)
  render: {
    enabled: true, // 总开关:关掉后直播间回到浏览器自带朗读
    replyTts: true, // 粉丝互动回复也合成语音(包含在开播费里,不额外收费)
    defaultUserMode: "tts" as "browser" | "tts" | "video", // 用户主播的默认渲染方式
    allowUserVideo: true, // 用户主播可以选"口型视频"
    ttsCreditsPer100Chars: 1, // 用户主播:口播语音每 100 字消耗积分
    videoCreditsPerSec: 4, // 用户主播:口型视频每秒消耗积分(上游 OmniHuman 约 $0.14/秒 ≈ 2.8 积分)
    maxVideoSegmentSec: 28, // 单段超过这个秒数只出语音不出视频(OmniHuman 要求音频 < 30 秒)
    concurrency: 2, // 同时渲染的任务数
    timeoutMinutes: 15,
    // 可选声音列表(id 是上游的 voice_id;MiniMax 系统音色,接入时请在 MiniMax 后台核对)
    voices: [
      { id: "Sweet_Girl_2", label: "甜美女声 Sweet Girl", gender: "female", langs: "en" },
      { id: "Lively_Girl", label: "活泼女声 Lively Girl", gender: "female", langs: "en" },
      { id: "Calm_Woman", label: "温柔御姐 Calm Woman", gender: "female", langs: "en" },
      { id: "Deep_Voice_Man", label: "低沉男声 Deep Voice Man", gender: "male", langs: "en" },
      { id: "female-tianmei", label: "甜美女性(中文)", gender: "female", langs: "zh" },
      { id: "female-shaonv", label: "少女音(中文)", gender: "female", langs: "zh" },
      { id: "female-yujie", label: "御姐音(中文)", gender: "female", langs: "zh" },
      { id: "male-qn-qingse", label: "青涩青年(中文)", gender: "male", langs: "zh" },
    ] as { id: string; label: string; gender: string; langs: string }[],
  },
  telegram: {
    enabled: true,
    welcome: {
      en: "Welcome to Ai4Sex 💋 Your AI companions are waiting.",
      "zh-CN": "欢迎来到 Ai4Sex 💋 你的 AI 伴侣在等你。",
      "zh-TW": "歡迎來到 Ai4Sex 💋 你的 AI 伴侶在等你。",
    } as Record<string, string>,
    broadcast_per_second: 20,
    supportContact: "", // 客服联系方式(例如 @ai4sex_support 或邮箱);/support 和 /paysupport 显示。留空显示网站服务条款页
    maxMessagesPerMinute: 20, // 每个用户每分钟最多发多少条(防刷屏);0 = 不限
  },
};

export type SettingsShape = typeof DEFAULT_SETTINGS;
export type SettingKey = keyof SettingsShape;

export function createSettings(db: DB) {
  return {
    async get<K extends SettingKey>(key: K): Promise<SettingsShape[K]> {
      const [row] = await db.select().from(settings).where(eq(settings.key, key));
      if (!row) return structuredClone(DEFAULT_SETTINGS[key]);
      return { ...(DEFAULT_SETTINGS[key] as object), ...(row.value as object) } as SettingsShape[K];
    },
    async all() {
      const rows = await db.select().from(settings);
      const out: Record<string, unknown> = structuredClone(DEFAULT_SETTINGS);
      for (const r of rows) if (r.key in DEFAULT_SETTINGS) out[r.key] = { ...(out[r.key] as object), ...(r.value as object) };
      return out as SettingsShape;
    },
    async set<K extends SettingKey>(key: K, value: SettingsShape[K]) {
      await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
    },
  };
}
export type Settings = ReturnType<typeof createSettings>;
