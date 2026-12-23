export class ApiError extends Error {
  constructor(public code: string, public status: number, public data: any) { super(code); }
}
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/admin-api${path}`, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers: opts.body !== undefined ? { "content-type": "application/json" } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined" && !location.pathname.startsWith("/login")) location.href = "/login";
    throw new ApiError(data?.error ?? "ERROR", res.status, data);
  }
  return data as T;
}
export const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const dt = (s?: string | null) => (s ? new Date(s).toLocaleString("zh-CN", { hour12: false }) : "—");
export const rid = () => crypto.randomUUID();
export const LOCALES = ["en", "es", "ar", "hi", "ja", "ko", "zh-CN", "zh-TW"] as const;
export const LOCALE_LABEL: Record<string, string> = { en: "英语", es: "西班牙语", ar: "阿拉伯语", hi: "印地语", ja: "日语", ko: "韩语", "zh-CN": "简体中文", "zh-TW": "繁体中文" };
export const ERR_CN: Record<string, string> = {
  INVALID_URL: "地址不对:要以 https:// 开头,不能带用户名和密码", SECRET_REQUIRED: "换了地址,请重新填一次连接密钥",
  WRONG_PASSWORD: "登录密码不对,没有保存", CONTRACT_ADDRESS: "这是代币合约地址,不是收款地址,转进去的钱找不回来。请到钱包或交易所的「充值 / 收款」里复制你自己的地址",
  PAYMENT_NOT_CONFIGURED: "支付服务的密钥还没有配置好", PAYMENT_UNAVAILABLE: "连不上支付服务,请检查密钥是否正确,或稍后再试",
  REMIND_TOO_EARLY: "提醒时间必须短于记忆保留期",
  INTIMACY_FIRST_LEVEL_ZERO: "第一级的门槛必须是 0",
  INTIMACY_LEVELS_ORDER: "等级门槛必须一级比一级高",
  AUTH_ALL_DISABLED: "Google 和邮箱至少要保留一种注册登录方式",
  INVALID_LOGIN: "邮箱或密码错误", TOTP_REQUIRED: "请输入两步验证码", TOTP_INVALID: "验证码错误", FORBIDDEN: "没有权限",
  INVALID_INPUT: "输入不完整或格式不对", REASON_REQUIRED: "必须填写原因", LEDGER_NEGATIVE_BALANCE: "扣减后余额会变成负数,已拒绝",
  INSUFFICIENT_COMMISSION: "佣金余额不足", TX_HASH_REQUIRED: "请填写打款交易哈希", ALREADY_REVIEWED: "已审核过", RATE_OVER_CAP: "比例超过 35% 上限",
  CAP_OVER_35: "合计上限不能超过 35%", EMAIL_TAKEN: "邮箱已存在", PASSWORD_TOO_SHORT: "密码至少 10 位", CANNOT_DEMOTE_SELF: "不能降低自己的权限",
  NOT_FOUND: "找不到该用户(请用邮箱或推荐码)", ORDER_NOT_PAID: "只有已支付订单可以退款",
  INVALID_SLUG: "网址标识只能用小写字母、数字和横线", AGE_UNDER_18: "角色必须是成年人:年龄填 18 以上(或填 0 表示不显示),外貌描述里也不能出现未成年人的说法", CATEGORY_NOT_FOUND: "分类不存在,请刷新后重试",
  SLUG_TAKEN: "这个标识已被使用,请换一个", IMAGE_PROMPT_REQUIRED: "请先填写「照片 / 视频提示词」,写清楚外貌", PORTRAIT_DAILY_LIMIT: "24 小时内最多生成 60 次形象图(失败的也算),请明天再试", PORTRAIT_NOT_CONFIGURED: "还没有接上真实的图片服务,现在只能上传图片",
  UPSTREAM_ERROR: "图片服务出错了,没有生成。请稍后再试(也可能是余额不足)", UPSTREAM_TIMEOUT: "图片服务太久没有回应,请稍后再试", CONTENT_BLOCKED: "图片服务认为内容不合适,没有给出图片。请改一下外貌描述", RATE_LIMITED: "操作太快了,请等一分钟", NAME_REQUIRED: "至少填写一种语言的名称", BUILTIN_CATEGORY: "内置分类(女 / 男 / 跨性别)不能删除,可以设为隐藏",
  BUILTIN_CATEGORY_SLUG: "内置分类的标识不能改", UNSUPPORTED_IMAGE: "只支持 PNG、JPG、WebP 图片", IMAGE_TOO_LARGE: "图片不能超过 5MB", MODEL_NOT_AVAILABLE: "这个模型现在不可用,请刷新页面再选", DUPLICATE_MODEL_KEY: "模型标识重复了,每个模型的标识要不一样", PLACEMENT_REQUIRED: "至少选择一个展示位置", TITLE_REQUIRED: "至少填写一种语言的标题",
};
export const errText = (e: unknown) => (e instanceof ApiError ? ERR_CN[e.code] ?? e.code : ERR_CN[(e as Error)?.message] ?? "出错了");
export const pct = (bp: number) => `${(bp / 100).toString()}%`;
export const KIND_CN: Record<string, string> = { l1: "一级", l2: "二级", l3: "三级", team: "团队长级差", peer: "平级奖", credit_l1: "一级(积分)", credit_l2: "二级(积分)", credit_l3: "三级(积分)" };
