import {
  pgTable, uuid, text, integer, bigint, timestamp, jsonb, boolean, uniqueIndex, index, primaryKey,
} from "drizzle-orm/pg-core";

// 所有金额:积分用整数;美元用"美分"整数,避免小数误差。

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email"),
  passwordHash: text("password_hash"), // Google 注册的用户可以没有密码
  googleSub: text("google_sub"), // Google 账号的唯一 ID
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }), // 邮箱验证码或 Google 验证过的时间
  telegramId: bigint("telegram_id", { mode: "number" }),
  telegramUsername: text("telegram_username"),
  displayName: text("display_name").notNull().default(""),
  nickname: text("nickname"), // 公开昵称(直播间显示),全站不重复;Google / Telegram / 老账号可以先空着,进直播间发言前必须设
  nicknameKey: text("nickname_key"), // 查重用:小写、去空格后的昵称
  nicknameForAi: text("nickname_for_ai"),
  locale: text("locale").notNull().default("en"),
  country: text("country"),
  source: text("source").notNull(), // web | telegram
  status: text("status").notNull().default("active"), // active | banned
  ageConfirmedAt: timestamp("age_confirmed_at", { withTimezone: true }),
  disclaimerVersion: text("disclaimer_version"),
  voiceReply: boolean("voice_reply").notNull().default(false), // 聊天时角色总是用语音回复(网站和 Bot 共用这个开关)
  sessionEpoch: integer("session_epoch").notNull().default(0), // 重设密码后 +1,之前所有登录失效
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastActiveAt: timestamp("last_active_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("users_email_uq").on(t.email),
  uniqueIndex("users_telegram_uq").on(t.telegramId),
  uniqueIndex("users_google_uq").on(t.googleSub),
  uniqueIndex("users_nickname_uq").on(t.nicknameKey),
  index("users_created_idx").on(t.createdAt),
]);

export const ageConfirmations = pgTable("age_confirmations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id"),
  anonId: text("anon_id"),
  channel: text("channel").notNull(),
  version: text("version").notNull(),
  country: text("country"),
  ipHash: text("ip_hash"),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const admins = pgTable("admins", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("super"), // super | ops | finance | support | viewer
  totpSecret: text("totp_secret"),
  totpEnabled: boolean("totp_enabled").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("admins_email_uq").on(t.email)]);

// ---------- 积分账本 ----------
export const wallets = pgTable("wallets", {
  userId: uuid("user_id").primaryKey(),
  purchased: integer("purchased").notNull().default(0),
  reward: integer("reward").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// 奖励积分按批次记录,用于"有效期 + 先到期先用"。
export const rewardGrants = pgTable("reward_grants", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  amount: integer("amount").notNull(),
  remaining: integer("remaining").notNull(),
  reason: text("reason").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("reward_user_idx").on(t.userId, t.expiresAt)]);

export const ledgerEntries = pgTable("ledger_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  requestId: text("request_id").notNull(), // 幂等键
  type: text("type").notNull(), // topup | hold | confirm | refund | admin_adjust | reward_grant | reward_expire
  purchasedDelta: integer("purchased_delta").notNull().default(0),
  rewardDelta: integer("reward_delta").notNull().default(0),
  purchasedAfter: integer("purchased_after").notNull(),
  rewardAfter: integer("reward_after").notNull(),
  refType: text("ref_type"),
  refId: text("ref_id"),
  meta: jsonb("meta"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("ledger_request_type_uq").on(t.requestId, t.type),
  index("ledger_user_idx").on(t.userId, t.createdAt),
]);

export const holds = pgTable("holds", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  requestId: text("request_id").notNull(),
  feature: text("feature").notNull(),
  purchased: integer("purchased").notNull(),
  reward: integer("reward").notNull(),
  // 记录从哪些奖励批次扣的,退还时原路退回
  rewardParts: jsonb("reward_parts").$type<{ grantId: string; amount: number }[]>().notNull().default([]),
  status: text("status").notNull().default("held"), // held | confirmed | refunded
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  settledAt: timestamp("settled_at", { withTimezone: true }),
}, (t) => [uniqueIndex("holds_request_uq").on(t.requestId)]);

// ---------- 角色与对话 ----------
export const characters = pgTable("characters", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull(),
  name: text("name").notNull(),
  tagline: jsonb("tagline").$type<Record<string, string>>().notNull().default({}),
  persona: text("persona").notNull(), // 系统提示词
  greeting: jsonb("greeting").$type<Record<string, string>>().notNull().default({}),
  imagePrompt: text("image_prompt").notNull().default(""),
  avatarUrl: text("avatar_url").notNull().default(""),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  isActive: boolean("is_active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  ownerId: uuid("owner_id"), // 为空 = 官方角色;有值 = 用户用画布创建的私人伴侣
  sourceCreationId: uuid("source_creation_id"),
  // 「大众情人」预设角色:分类(男 / 女 / 跨性别 / 后台自建的特殊栏目,可多选)、年龄、性格、知识库、热门标记
  categoryIds: jsonb("category_ids").$type<string[]>().notNull().default([]),
  age: integer("age").notNull().default(0), // 0 = 不显示;显示时必须 ≥ 18
  personality: text("personality").notNull().default(""), // 性格(说话方式、脾气、喜好),拼进系统提示词
  knowledge: text("knowledge").notNull().default(""), // 知识库(关于她/他自己的事实,一行一条),拼进系统提示词
  featured: boolean("featured").notNull().default(false), // 热门:排在前面、Bot 欢迎页直接显示
  voiceId: text("voice_id").notNull().default(""), // 语音回复用的音色(后台「语音与数字人视频」里的音色列表);空 = 按性别自动选
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("characters_slug_uq").on(t.slug), index("characters_owner_idx").on(t.ownerId)]);

/** 角色分类:内置 女 / 男 / 跨性别(kind = gender,可改名、隐藏,不能删),后台可自建特殊栏目(kind = special) */
export const characterCategories = pgTable("character_categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull(),
  name: jsonb("name").$type<Record<string, string>>().notNull().default({}),
  icon: text("icon").notNull().default(""),
  kind: text("kind").notNull().default("special"), // gender | special
  sort: integer("sort").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  hiddenCountries: jsonb("hidden_countries").$type<string[]>().notNull().default([]), // 在这些国家 / 地区不显示(两位国家代码)
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("char_cat_slug_uq").on(t.slug)]);

export const conversations = pgTable("conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  characterId: uuid("character_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
  // 互动记忆:超过保留天数(默认 7 天,后台可改)没有付费互动 → 双向清零,重新认识
  memorySince: timestamp("memory_since", { withTimezone: true }).notNull().defaultNow(), // 这一段感情从什么时候开始
  lastInteractionAt: timestamp("last_interaction_at", { withTimezone: true }), // 最近一次成功的付费互动(发消息 / 语音 / 要照片 / 要视频)
  remindedAt: timestamp("reminded_at", { withTimezone: true }), // 「快要忘记你了」提醒已发送
  resetCount: integer("reset_count").notNull().default(0),
  lastResetAt: timestamp("last_reset_at", { withTimezone: true }),
  // 亲密度:按互动类型加分,每天有上限;每天不互动扣一点;记忆清零时归零
  intimacy: integer("intimacy").notNull().default(0), // 上次互动时的数值(显示时再按没互动的天数扣减)
  intimacyDay: text("intimacy_day"), // 今天(UTC 日期)
  intimacyToday: integer("intimacy_today").notNull().default(0), // 今天已经加了多少(每日上限用)
}, (t) => [uniqueIndex("conv_user_char_uq").on(t.userId, t.characterId), index("conv_last_interaction_idx").on(t.lastInteractionAt)]);

export const messages = pgTable("messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  conversationId: uuid("conversation_id").notNull(),
  role: text("role").notNull(), // user | assistant
  kind: text("kind").notNull().default("text"), // text | image | voice | video
  content: text("content").notNull().default(""), // 语音消息 = 识别出的文字
  mediaUrl: text("media_url"),
  channel: text("channel").notNull(), // web | telegram
  creditsCost: integer("credits_cost").notNull().default(0),
  status: text("status").notNull().default("done"), // done | pending(视频生成中)| failed
  // 附加信息:audioUrl(角色语音回复)、lang(语音识别出的语言)、model / seconds / requestId / taskId(视频)、error
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** 记忆清零时归档:用户和角色都看不到了;保留期满后连同图片 / 语音 / 视频文件一起删除 */
  archivedAt: timestamp("archived_at", { withTimezone: true }),
}, (t) => [index("messages_conv_idx").on(t.conversationId, t.createdAt), index("messages_status_idx").on(t.status), index("messages_archived_idx").on(t.archivedAt)]);

export const providerCalls = pgTable("provider_calls", {
  id: uuid("id").primaryKey().defaultRandom(),
  requestId: text("request_id").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  feature: text("feature").notNull(),
  status: text("status").notNull(), // ok | error | blocked | timeout
  costUsdMicros: integer("cost_usd_micros").notNull().default(0),
  latencyMs: integer("latency_ms").notNull().default(0),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- 充值 ----------
export const creditPackages = pgTable("credit_packages", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  priceUsdCents: integer("price_usd_cents").notNull(),
  credits: integer("credits").notNull(),
  bonusCredits: integer("bonus_credits").notNull().default(0),
  starsPrice: integer("stars_price").notNull().default(0), // Telegram Stars 价格
  tierGrant: text("tier_grant"), // 会员卡:购买后获得的画布等级(silver / gold / diamond)
  tierDays: integer("tier_days").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
});

export interface PayDetails { coin: string; payAddress: string; payAmount: string; expiresAt: string | null; payoutAddress: string }
export const orders = pgTable("orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  packageId: uuid("package_id").notNull(),
  channel: text("channel").notNull(), // web | telegram
  provider: text("provider").notNull(), // nowpayments | telegram_stars | mock
  status: text("status").notNull().default("pending"), // pending | confirming | partially_paid | paid | failed | expired | refunded
  amountUsdCents: integer("amount_usd_cents").notNull(),
  credits: integer("credits").notNull(),
  bonusCredits: integer("bonus_credits").notNull().default(0),
  providerOrderId: text("provider_order_id"),
  payUrl: text("pay_url"),
  payDetails: jsonb("pay_details").$type<PayDetails>(), // 链上付款:付到哪、付多少、最终打到哪个收款地址(下单时的记录)
  payCurrency: text("pay_currency"),
  txHash: text("tx_hash"),
  raw: jsonb("raw"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  paidAt: timestamp("paid_at", { withTimezone: true }),
}, (t) => [
  index("orders_user_idx").on(t.userId),
  index("orders_created_idx").on(t.createdAt),
  uniqueIndex("orders_provider_ref_uq").on(t.provider, t.providerOrderId),
]);

export const paymentEvents = pgTable("payment_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  provider: text("provider").notNull(),
  eventKey: text("event_key").notNull(),
  payload: jsonb("payload"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("payment_events_uq").on(t.provider, t.eventKey)]);

// ---------- 运营 ----------
export const announcements = pgTable("announcements", {
  id: uuid("id").primaryKey().defaultRandom(),
  type: text("type").notNull(), // maintenance | event | feature | policy
  title: jsonb("title").$type<Record<string, string>>().notNull(),
  body: jsonb("body").$type<Record<string, string>>().notNull(),
  // web_banner | web_popup | web_inbox | telegram
  placements: jsonb("placements").$type<string[]>().notNull(),
  audience: jsonb("audience").$type<{ locales?: string[]; countries?: string[]; segment?: "all" | "free" | "paying" }>().notNull().default({}),
  requireAck: boolean("require_ack").notNull().default(false),
  pinned: boolean("pinned").notNull().default(false),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull().defaultNow(),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  telegramSentAt: timestamp("telegram_sent_at", { withTimezone: true }),
  telegramSentCount: integer("telegram_sent_count").notNull().default(0),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const announcementAcks = pgTable("announcement_acks", {
  announcementId: uuid("announcement_id").notNull(),
  userId: uuid("user_id").notNull(),
  ackedAt: timestamp("acked_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.announcementId, t.userId] })]);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  adminId: uuid("admin_id"),
  action: text("action").notNull(),
  targetType: text("target_type"),
  targetId: text("target_id"),
  before: jsonb("before"),
  after: jsonb("after"),
  ip: text("ip"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("audit_created_idx").on(t.createdAt)]);

export const linkCodes = pgTable("link_codes", {
  code: text("code").primaryKey(),
  userId: uuid("user_id").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

// ---------- 推广联盟(独立的佣金账本,单位:美分)----------
export const affiliateProfiles = pgTable("affiliate_profiles", {
  userId: uuid("user_id").primaryKey(),
  code: text("code").notNull(),
  referrerId: uuid("referrer_id"),
  selfReferral: boolean("self_referral").notNull().default(false), // 疑似自推荐:不计佣
  signupIpHash: text("signup_ip_hash"),
  star: integer("star").notNull().default(0), // 团队长星级 0-4
  starRatedAt: timestamp("star_rated_at", { withTimezone: true }),
  starStats: jsonb("star_stats"),
  customL1Bp: integer("custom_l1_bp"), // 代理(KOL)专属一级比例,万分比
  agentNote: text("agent_note"),
  status: text("status").notNull().default("active"), // active | frozen
  bep20Address: text("bep20_address"),
  trc20Address: text("trc20_address"),
  addressUpdatedAt: timestamp("address_updated_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("aff_code_uq").on(t.code), index("aff_referrer_idx").on(t.referrerId)]);

export const commissions = pgTable("commissions", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id").notNull(),
  buyerId: uuid("buyer_id").notNull(),
  beneficiaryId: uuid("beneficiary_id").notNull(),
  scheme: text("scheme").notNull(), // A | B
  kind: text("kind").notNull(), // l1 | l2 | l3 | team | peer | credit_l1 | credit_l2 | credit_l3
  rateBp: integer("rate_bp").notNull(),
  amountCents: integer("amount_cents").notNull(), // 现金佣金;积分类为等值美分
  creditAmount: integer("credit_amount").notNull().default(0), // 积分类奖励的积分数
  releaseMode: text("release_mode").notNull(), // on_paid | on_consume | credits
  releasedCents: integer("released_cents").notNull().default(0),
  status: text("status").notNull().default("active"), // active | clawed
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("comm_order_benef_kind_uq").on(t.orderId, t.beneficiaryId, t.kind),
  index("comm_benef_idx").on(t.beneficiaryId), index("comm_buyer_idx").on(t.buyerId),
]);

export const affiliateLedger = pgTable("affiliate_ledger", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  requestId: text("request_id").notNull(),
  type: text("type").notNull(), // release | clawback | convert | withdraw | withdraw_reject | admin_adjust
  deltaCents: integer("delta_cents").notNull(),
  availableAt: timestamp("available_at", { withTimezone: true }).notNull(), // 冻结期结束时间
  refType: text("ref_type"),
  refId: text("ref_id"),
  meta: jsonb("meta"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("affl_request_uq").on(t.requestId), index("affl_user_idx").on(t.userId, t.createdAt)]);

export const withdrawals = pgTable("withdrawals", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  source: text("source").notNull().default("affiliate"), // affiliate(推广佣金)| coins(直播收入)
  coinsMilli: bigint("coins_milli", { mode: "number" }),
  network: text("network").notNull(), // bep20 | trc20
  address: text("address").notNull(),
  amountCents: integer("amount_cents").notNull(),
  feeCents: integer("fee_cents").notNull(),
  netCents: integer("net_cents").notNull(),
  status: text("status").notNull().default("pending"), // pending | paid | rejected
  txHash: text("tx_hash"),
  reviewNote: text("review_note"),
  reviewedBy: uuid("reviewed_by"),
  eta: timestamp("eta", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
}, (t) => [index("wd_status_idx").on(t.status, t.createdAt)]);

// ---------- 角色画布 ----------
export const canvasOptions = pgTable("canvas_options", {
  id: uuid("id").primaryKey().defaultRandom(),
  category: text("category").notNull(), // gender | age | ethnicity | skin | hair_style | hair_color | face | body | outfit | era | scene | action_single | action_group
  key: text("key").notNull(),
  labels: jsonb("labels").$type<Record<string, string>>().notNull(),
  prompt: text("prompt").notNull(), // 英文提示词片段
  minTier: text("min_tier").notNull().default("free"),
  ethnicities: jsonb("ethnicities").$type<string[]>().notNull().default([]), // 仅"时代"使用:为空 = 适用所有种族
  sort: integer("sort").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
}, (t) => [uniqueIndex("canvas_opt_uq").on(t.category, t.key)]);

export const memberships = pgTable("memberships", {
  userId: uuid("user_id").notNull(),
  tier: text("tier").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  orderId: uuid("order_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("memberships_user_idx").on(t.userId, t.expiresAt), uniqueIndex("memberships_order_uq").on(t.orderId)]);

export const canvasCreations = pgTable("canvas_creations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  kind: text("kind").notNull(), // image | video
  size: text("size").notNull(), // single | duo | trio | group
  persons: integer("persons").notNull(),
  spec: jsonb("spec").notNull(),
  prompt: text("prompt").notNull(),
  parentId: uuid("parent_id"), // 视频的源图片
  seconds: integer("seconds"),
  resolution: text("resolution"),
  status: text("status").notNull(), // queued | running | done | failed
  providerTaskId: text("provider_task_id"),
  mediaUrl: text("media_url"),
  creditsCost: integer("credits_cost").notNull(),
  requestId: text("request_id").notNull(),
  error: text("error"),
  attempts: integer("attempts").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, (t) => [index("canvas_user_idx").on(t.userId, t.createdAt), index("canvas_status_idx").on(t.status), uniqueIndex("canvas_request_uq").on(t.requestId)]);

// ---------- 知音 Attune(数字人直播)----------
export const attuneActions = pgTable("attune_actions", {
  key: text("key").primaryKey(),
  labels: jsonb("labels").$type<Record<string, string>>().notNull(),
  anim: text("anim").notNull().default("idle"), // 没有视频时的前端动画:idle | wave | nod | laugh | dance | heart | sway
  videoUrl: text("video_url"), // 官方动作视频(循环 mp4,可选)
  isActive: boolean("is_active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
});

export const attuneScenes = pgTable("attune_scenes", {
  key: text("key").primaryKey(),
  labels: jsonb("labels").$type<Record<string, string>>().notNull(),
  imageUrl: text("image_url").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
});

export const attuneGifts = pgTable("attune_gifts", {
  id: uuid("id").primaryKey().defaultRandom(),
  labels: jsonb("labels").$type<Record<string, string>>().notNull(),
  emoji: text("emoji").notNull(),
  credits: integer("credits").notNull(),
  animation: text("animation").notNull().default("pop"), // pop | rain | fullscreen
  isActive: boolean("is_active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
});

export type ScriptSegment = { text: string; action: string; seconds?: number };
export type KnowledgeDoc = { title: string; content: string };

export const attuneHosts = pgTable("attune_hosts", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull(),
  ownerId: uuid("owner_id"), // 为空 = 官方主播
  name: text("name").notNull(),
  avatarUrl: text("avatar_url").notNull().default(""),
  gender: text("gender").notNull().default("female"),
  ethnicity: text("ethnicity").notNull().default(""),
  language: text("language").notNull().default("en"), // 口播语言;回复默认跟随观众语言
  replyLanguage: text("reply_language").notNull().default("auto"), // auto | 固定语言
  personality: text("personality").notNull().default("sweet"),
  persona: text("persona").notNull().default(""),
  voice: jsonb("voice").$type<{ name?: string; rate?: number; pitch?: number; id?: string }>().notNull().default({}), // name/rate/pitch:浏览器朗读;id:上游音色
  renderMode: text("render_mode").notNull().default("tts"), // browser 浏览器朗读 | tts 合成语音 | video 语音 + 口型视频
  sceneKey: text("scene_key").notNull().default(""),
  actionMedia: jsonb("action_media").$type<Record<string, string>>().notNull().default({}), // 动作 → 视频(用户可用画布视频)
  script: jsonb("script").$type<ScriptSegment[]>().notNull().default([]),
  knowledge: jsonb("knowledge").$type<KnowledgeDoc[]>().notNull().default([]),
  greeting: text("greeting").notNull().default(""),
  thankTemplate: text("thank_template").notNull().default(""), // 感谢打赏话术,{name} {gift}
  replyIntervalSec: integer("reply_interval_sec").notNull().default(8),
  status: text("status").notNull().default("offline"), // offline | live | banned
  liveSince: timestamp("live_since", { withTimezone: true }),
  sessionId: uuid("session_id"),
  isActive: boolean("is_active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("attune_host_slug_uq").on(t.slug), index("attune_host_owner_idx").on(t.ownerId)]);

export const attuneSessions = pgTable("attune_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  hostId: uuid("host_id").notNull(),
  ownerId: uuid("owner_id"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  unitsCharged: integer("units_charged").notNull().default(0),
  creditsCharged: integer("credits_charged").notNull().default(0),
  giftCredits: integer("gift_credits").notNull().default(0),
  peakViewers: integer("peak_viewers").notNull().default(0),
  endReason: text("end_reason"), // owner | insufficient_credits | admin | module_off
}, (t) => [index("attune_sess_host_idx").on(t.hostId, t.startedAt)]);

export const attuneEvents = pgTable("attune_events", {
  seq: bigint("seq", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  hostId: uuid("host_id").notNull(),
  sessionId: uuid("session_id"),
  type: text("type").notNull(), // chat | reply | gift | system
  userId: uuid("user_id"),
  name: text("name").notNull().default(""),
  text: text("text").notNull().default(""),
  giftId: uuid("gift_id"),
  credits: integer("credits").notNull().default(0),
  replyTo: bigint("reply_to", { mode: "number" }),
  audioUrl: text("audio_url"), // 回复的合成语音
  audioMs: integer("audio_ms"),
  handled: boolean("handled").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("attune_ev_host_seq_idx").on(t.hostId, t.seq)]);

export const attuneCreatorLimits = pgTable("attune_creator_limits", {
  userId: uuid("user_id").primaryKey(),
  maxHosts: integer("max_hosts").notNull(),
  note: text("note"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// coin 账本(单位:千分之一 coin),只追加、幂等
export const coinLedger = pgTable("coin_ledger", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  requestId: text("request_id").notNull(),
  type: text("type").notNull(), // gift_income | withdraw | withdraw_reject | admin_adjust
  deltaMilli: bigint("delta_milli", { mode: "number" }).notNull(),
  availableAt: timestamp("available_at", { withTimezone: true }).notNull(),
  refType: text("ref_type"),
  refId: text("ref_id"),
  meta: jsonb("meta"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("coin_request_uq").on(t.requestId), index("coin_user_idx").on(t.userId, t.createdAt)]);

// 语音 / 口型视频渲染缓存:同样的文字 + 音色 + 形象只渲染一次
export const attuneRenders = pgTable("attune_renders", {
  id: uuid("id").primaryKey().defaultRandom(),
  cacheKey: text("cache_key").notNull(),
  hostId: uuid("host_id").notNull(),
  ownerId: uuid("owner_id"), // 用户主播的主人(付费方);官方主播为空
  text: text("text").notNull(),
  language: text("language").notNull().default("en"),
  voiceId: text("voice_id").notNull().default(""),
  avatarUrl: text("avatar_url").notNull().default(""),
  wantVideo: boolean("want_video").notNull().default(false),
  status: text("status").notNull().default("queued"), // queued | tts | video | done | failed
  audioUrl: text("audio_url"),
  audioMs: integer("audio_ms"),
  videoUrl: text("video_url"),
  videoTaskId: text("video_task_id"),
  videoNote: text("video_note"), // 没出视频的原因(超长 / 积分不足 / 上游失败)
  error: text("error"),
  ttsProvider: text("tts_provider"),
  videoProvider: text("video_provider"),
  costUsdMicros: integer("cost_usd_micros").notNull().default(0),
  creditsCharged: integer("credits_charged").notNull().default(0),
  attempts: integer("attempts").notNull().default(0),
  startedAt: timestamp("started_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("attune_render_key_uq").on(t.cacheKey), index("attune_render_host_idx").on(t.hostId), index("attune_render_status_idx").on(t.status)]);

/** 邮箱验证码(注册激活);只存验证码的哈希 */
export const emailCodes = pgTable("email_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  purpose: text("purpose").notNull(), // verify(登录后验证邮箱)| reset(重设密码);老数据里还有 register
  codeHash: text("code_hash").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}), // { userId }
  attempts: integer("attempts").notNull().default(0),
  ipHash: text("ip_hash"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("email_codes_email_idx").on(t.email, t.purpose, t.createdAt)]);
