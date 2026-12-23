import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { desc, eq } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage } from "../src/providers.js";
import { mockPayments, type CryptoPayments, type PaymentProvider } from "../src/payments.js";
import { payoutAddressProblem } from "../src/pay-coins.js";
import { auditLogs, orders } from "../src/db/schema.js";
import { seed } from "../src/seed.js";

const TRON = "TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW";
const BSC = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

describe("收款地址校验", () => {
  it("正确的地址通过", () => {
    expect(payoutAddressProblem("trc20", TRON)).toBeNull();
    expect(payoutAddressProblem("bep20", BSC)).toBeNull();
    expect(payoutAddressProblem("bep20", BSC.toLowerCase())).toBeNull(); // 全小写没有校验位,只能检查格式
  });
  it("抄错一个字、大小写错、填错链都拦下", () => {
    expect(payoutAddressProblem("trc20", TRON.slice(0, -1) + "X")).toBe("INVALID_ADDRESS");
    expect(payoutAddressProblem("bep20", BSC.replace("5aA", "5AA"))).toBe("INVALID_ADDRESS");
    expect(payoutAddressProblem("trc20", BSC)).toBe("INVALID_ADDRESS");
    expect(payoutAddressProblem("bep20", TRON)).toBe("INVALID_ADDRESS");
  });
  it("把代币合约地址、空地址当收款地址也拦下(转进去就找不回来)", () => {
    expect(payoutAddressProblem("trc20", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t")).toBe("CONTRACT_ADDRESS");
    expect(payoutAddressProblem("bep20", "0x55d398326f99059fF775485246999027B3197955")).toBe("CONTRACT_ADDRESS");
    expect(payoutAddressProblem("bep20", "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d")).toBe("CONTRACT_ADDRESS");
    expect(payoutAddressProblem("bep20", "0x" + "0".repeat(40))).toBe("INVALID_ADDRESS");
  });
});

describe("加密货币收款", () => {
  let ctx: Awaited<ReturnType<typeof freshDb>>;
  let core: ReturnType<typeof createCore>;
  let created: Parameters<CryptoPayments["create"]>[0][];
  let next: () => Promise<Awaited<ReturnType<CryptoPayments["status"]>>>;
  let failCreate: Error | null;
  let ready: boolean;
  let statusCalls: number;

  beforeEach(async () => {
    ctx = await freshDb();
    created = []; failCreate = null; ready = true; statusCalls = 0;
    const provider: PaymentProvider = {
      name: "fakepay",
      createInvoice: async () => { throw new Error("不该走跳转付款"); },
      crypto: {
        get ready() { return ready; }, sandbox: false,
        async create(i) {
          created.push(i);
          if (failCreate) throw failCreate;
          return { paymentId: `p${created.length}`, payAddress: "TPayHere", payAmount: "5.12", expiresAt: new Date(Date.now() + 600_000).toISOString() };
        },
        async status() { statusCalls++; return next(); },
        async coins() { return []; },
      },
    };
    core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, payments: provider, webUrl: "http://web", mediaDir: path.join(os.tmpdir(), "ai4sex-test-media"), mediaBaseUrl: "/media" });
    await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
  });
  afterEach(async () => { await ctx.close(); });

  const user = () => core.accounts.register({ email: "x@y.io", password: "password1", ageConfirmed: true, country: "US", locale: "en" });
  const configure = (over = {}) => core.settings.set("crypto_payout", { trc20: TRON, bep20: BSC, coins: { usdttrc20: true, usdtbsc: true, usdcbsc: true }, ...over });
  async function order(payCoin = "usdttrc20") {
    await configure();
    const u = await user();
    const pkg = (await core.billing.packages())[0]!;
    const { order: o } = await core.billing.createOrder({ userId: u.id, packageId: pkg.id, channel: "web", payCoin });
    return { u, pkg, o };
  }
  const paid = (o: { id: string }, over = {}) => core.billing.applyPaymentUpdate({
    provider: "fakepay", eventKey: `e${Math.random()}`, orderId: o.id, status: "paid", paymentId: "p1", payCurrency: "usdttrc20", paidAmount: 5.12, expectedAmount: 5.12, ...over,
  });
  const bought = async (uid: string) => (await core.ledger.balance(uid)).purchased;

  it("只列出填了地址、开着、并且支付服务已配置的币种", async () => {
    expect(await core.billing.payCoins()).toEqual([]);
    await configure({ bep20: "" });
    expect((await core.billing.payCoins())!.map((c) => c.key)).toEqual(["usdttrc20"]);
    await configure({ coins: { usdttrc20: false, usdtbsc: true, usdcbsc: true } });
    expect(await core.billing.payCoins()).toEqual([{ key: "usdtbsc", coin: "USDT", network: "BEP20" }, { key: "usdcbsc", coin: "USDC", network: "BEP20" }]);
    ready = false;
    expect(await core.billing.payCoins()).toEqual([]);
  });

  it("模拟支付没有选币这一步", async () => {
    const c = createCore({ db: ctx.db, chat: mockChat, image: mockImage, payments: mockPayments("http://web"), mediaDir: os.tmpdir(), mediaBaseUrl: "/media" });
    expect(await c.billing.payCoins()).toBeNull();
  });

  it("下单:钱打到后台填的地址,用户去我们自己的付款页", async () => {
    const { o, pkg } = await order("usdcbsc");
    expect(created[0]).toMatchObject({ orderId: o.id, coin: "usdcbsc", payoutAddress: BSC, amountUsdCents: pkg.priceUsdCents });
    expect(o).toMatchObject({ status: "pending", providerOrderId: "p1", payCurrency: "usdcbsc", payUrl: `http://web/pay/${o.id}` });
    expect(o.payDetails).toMatchObject({ coin: "usdcbsc", payAddress: "TPayHere", payAmount: "5.12", payoutAddress: BSC });
  });

  it("没选币种或选了没开放的币种,不能下单", async () => {
    const { u, pkg } = await order();
    await configure({ bep20: "" });
    for (const payCoin of [undefined, "usdtbsc", "btc"])
      await expect(core.billing.createOrder({ userId: u.id, packageId: pkg.id, channel: "web", payCoin })).rejects.toMatchObject({ code: "PAY_COIN_UNAVAILABLE" });
    expect(created).toHaveLength(1);
  });

  it("支付服务出错:订单标记失败,不留一个付不了的待支付订单", async () => {
    const { u, pkg } = await order();
    failCreate = new Error("boom");
    await expect(core.billing.createOrder({ userId: u.id, packageId: pkg.id, channel: "web", payCoin: "usdttrc20" })).rejects.toMatchObject({ code: "PAYMENT_UNAVAILABLE" });
    const [last] = await ctx.db.select().from(orders).orderBy(desc(orders.createdAt)).limit(1);
    expect(last!.status).toBe("failed");
  });

  it("付够了到账一次,重复通知不重复加", async () => {
    const { u, o, pkg } = await order();
    await paid(o); await paid(o);
    expect(await bought(u.id)).toBe(pkg.credits);
  });

  it("状态说付清、但实际少付:只算部分支付,不加积分", async () => {
    const { u, o } = await order();
    expect((await paid(o, { paidAmount: 1 })).order.status).toBe("partially_paid");
    expect((await paid(o, { paidAmount: undefined })).order.status).toBe("partially_paid");
    expect(await bought(u.id)).toBe(0);
  });

  it("应付金额以下单时记录的为准,不信通知里的", async () => {
    const { u, o } = await order();
    await paid(o, { paidAmount: 1, expectedAmount: 1 });
    expect(await bought(u.id)).toBe(0);
  });

  it("币种不对、付款编号不对、往旧地址重复付款:不自动加积分,留一条待人工处理的记录", async () => {
    const { u, o } = await order();
    for (const over of [{ payCurrency: "trx" }, { paymentId: "p9" }, { paymentId: "p2", parentPaymentId: "p1" }]) {
      const r = await paid(o, over);
      expect(r).toMatchObject({ credited: false, order: { status: "pending" } });
    }
    expect(await bought(u.id)).toBe(0);
    const logs = await ctx.db.select().from(auditLogs).where(eq(auditLogs.action, "payment.needs_review"));
    expect(logs).toHaveLength(3);
    await paid(o); // 正常的那笔照样到账
    expect(await bought(u.id)).toBeGreaterThan(0);
  });

  it("通知丢了:用户停在付款页时主动查一次,20 秒内不重复查", async () => {
    const { u, o, pkg } = await order();
    next = async () => ({ paymentId: "p1", status: "paid", payCurrency: "usdttrc20", paidAmount: 5.12, payload: {} });
    expect((await core.billing.refreshOrder(o)).status).toBe("paid");
    expect(await bought(u.id)).toBe(pkg.credits);
    await core.billing.refreshOrder(o);
    expect(statusCalls).toBe(1);
  });

  it("主动查询出错时,页面照样能打开", async () => {
    const { o } = await order();
    next = async () => { throw new Error("down"); };
    expect((await core.billing.refreshOrder(o)).status).toBe("pending");
  });
});
