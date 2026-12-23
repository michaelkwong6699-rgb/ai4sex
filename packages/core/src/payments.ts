import crypto from "node:crypto";
import type { PayCoinKey } from "./pay-coins.js";

/**
 * 支付适配层。
 * - mock:本地模拟支付(开发验收用),PAYMENT_MODE=mock 时启用
 * - nowpayments:加密货币(USDT TRC20/BEP20、BNB、BTC、ETH 等),链上网络费由用户在付款页自行承担
 * - telegram_stars:在 Bot 内完成(见 apps/bot),这里只定义状态
 */

export type OrderStatus = "pending" | "confirming" | "partially_paid" | "paid" | "failed" | "expired" | "refunded";

export interface CreateInvoiceInput {
  orderId: string;
  amountUsdCents: number;
  description: string;
}

export interface PaymentProvider {
  name: string;
  createInvoice(input: CreateInvoiceInput): Promise<{ payUrl: string; providerOrderId: string }>;
  /** 有这一项 = 用户先选币种,再在我们自己的付款页转账,钱打到后台填的收款地址 */
  crypto?: CryptoPayments;
}

/** 一笔链上付款的最新情况(支付服务通知或主动查询) */
export interface CryptoPaymentStatus {
  paymentId: string;
  /** 往旧地址重复付款时,原来那笔的编号 */
  parentPaymentId?: string;
  status: OrderStatus;
  payCurrency?: string;
  paidAmount?: number;
  txHash?: string;
  payload?: unknown;
}

export interface CryptoPayments {
  ready: boolean; // 密钥都填了
  sandbox: boolean; // 测试网
  create(input: CreateInvoiceInput & { coin: PayCoinKey; payoutAddress: string }): Promise<{ paymentId: string; payAddress: string; payAmount: string; expiresAt: string | null }>;
  status(paymentId: string): Promise<CryptoPaymentStatus>;
  /** 后台「检查连接」:账户里开通了哪些币、每笔最低多少美元 */
  coins(): Promise<{ key: PayCoinKey; enabled: boolean; minUsd: number | null }[]>;
}

/** 支付服务明确拒绝时抛出,code 会显示给用户(例如金额低于该网络的最低限额) */
export class PaymentError extends Error {
  constructor(public code: "PAY_BELOW_MINIMUM" | "PAYMENT_UNAVAILABLE", message?: string) { super(message ?? code); }
}

export function mockPayments(webUrl: string): PaymentProvider {
  return {
    name: "mock",
    async createInvoice(input) {
      return { payUrl: `${webUrl}/pay/mock/${input.orderId}`, providerOrderId: `mock_${input.orderId}` };
    },
  };
}

export function nowPayments(opts: { apiKey: string; sandbox: boolean; ipnUrl: string; webUrl: string }): PaymentProvider {
  const base = opts.sandbox ? "https://api-sandbox.nowpayments.io" : "https://api.nowpayments.io";
  return {
    name: "nowpayments",
    async createInvoice(input) {
      const res = await fetch(`${base}/v1/invoice`, {
        method: "POST",
        headers: { "x-api-key": opts.apiKey, "content-type": "application/json" },
        body: JSON.stringify({
          price_amount: input.amountUsdCents / 100,
          price_currency: "usd",
          order_id: input.orderId,
          order_description: input.description,
          ipn_callback_url: opts.ipnUrl,
          success_url: `${opts.webUrl}/wallet?paid=${input.orderId}`,
          cancel_url: `${opts.webUrl}/wallet`,
          is_fee_paid_by_user: true,
        }),
      });
      const json = (await res.json()) as any;
      if (!res.ok || !json?.invoice_url) throw new Error(`NOWPAYMENTS_INVOICE_FAILED: ${JSON.stringify(json)}`);
      return { payUrl: json.invoice_url, providerOrderId: String(json.id) };
    },
  };
}

/** 递归按 key 排序后序列化(NOWPayments IPN 签名规则)。 */
function sortedStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(sortedStringify).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${sortedStringify((v as any)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/** 校验 NOWPayments 回调签名(header: x-nowpayments-sig)。 */
export function verifyNowPaymentsSignature(payload: unknown, signature: string | undefined, ipnSecret: string): boolean {
  if (!signature || !ipnSecret) return false;
  const expected = crypto.createHmac("sha512", ipnSecret).update(sortedStringify(payload)).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function signNowPaymentsForTest(payload: unknown, ipnSecret: string) {
  return crypto.createHmac("sha512", ipnSecret).update(sortedStringify(payload)).digest("hex");
}

/** NOWPayments 状态 → 订单状态 */
export function mapNowPaymentsStatus(s: string): OrderStatus {
  switch (s) {
    case "finished": return "paid";
    case "partially_paid": return "partially_paid";
    case "confirming": case "confirmed": case "sending": return "confirming";
    case "failed": return "failed";
    case "expired": return "expired";
    case "refunded": return "refunded";
    default: return "pending";
  }
}
