import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage, mockVideo } from "../src/providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { creditPackages, rewardGrants } from "../src/db/schema.js";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let core: ReturnType<typeof createCore>;
let k = 0;
beforeEach(async () => {
  ctx = await freshDb();
  core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, video: mockVideo, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "rules-test"), mediaBaseUrl: "/media" });
  await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
});
afterEach(async () => { await ctx.close(); });
async function user(paidUsd = 0, ref?: string) {
  const u = await core.accounts.register({ email: `r${++k}@t.io`, password: "password1", ageConfirmed: true, country: "US", refCode: ref, ip: `9.9.9.${k}` });
  if (paidUsd) {
    const [p] = await ctx.db.insert(creditPackages).values({ name: `P${k}`, priceUsdCents: paidUsd * 100, credits: paidUsd * 20, sort: 50 }).returning();
    const { order } = await core.billing.createOrder({ userId: u.id, packageId: p!.id, channel: "web" });
    await core.billing.applyPaymentUpdate({ provider: "mock", eventKey: `e${k}`, orderId: order.id, status: "paid" });
  }
  return u;
}

describe("积分规则全部可在后台调整", () => {
  it("全站 积分/美元 改为 25:直播每 6 分钟积分、佣金转积分随之变化", async () => {
    await core.settings.set("credits", { ...(await core.settings.get("credits")), perUsd: 25 });
    expect(await core.attune.unitCredits()).toBe(13); // $5/h × 25 × 6/60 = 12.5 → 13
    const A = await user(100);
    const B = await user(10, (await core.affiliate.profile(A.id))!.code);
    void B;
    await ctx.db.execute((await import("drizzle-orm")).sql`update affiliate_ledger set available_at = now() - interval '1 day'`);
    const r = await core.affiliate.convertToCredits(A.id, 100, "c1");
    expect(r.credits).toBe(25);
  });

  it("赠送积分有效期:被邀请人首充加送、后台人工赠送都按设置天数", async () => {
    await core.settings.set("credits", { ...(await core.settings.get("credits")), inviteeBonusValidDays: 10, adminGrantValidDays: 3 });
    const A = await user();
    const B = await user(10, (await core.affiliate.profile(A.id))!.code);
    const grants = await ctx.db.select().from(rewardGrants).where(eq(rewardGrants.userId, B.id));
    const invitee = grants.find((g) => g.reason === "invitee_first_topup")!;
    expect(Math.round((invitee.expiresAt.getTime() - Date.now()) / 86400_000)).toBe(10);
    const admin = await core.admin.login("a@a.io", "password1");
    await core.admin.adjustCredits(admin.id, A.id, 50, "reward", "活动", "adm-1");
    const g = (await ctx.db.select().from(rewardGrants).where(eq(rewardGrants.userId, A.id))).find((x) => x.reason.startsWith("admin"))!;
    expect(Math.round((g.expiresAt.getTime() - Date.now()) / 86400_000)).toBe(3);
  });

  it("画布设为伴侣可收费;直播打赏可放开赠送积分", async () => {
    const s = await core.settings.get("canvas");
    await core.settings.set("canvas", { ...s, prices: { ...s.prices, companionCreateCredits: 5 } });
    const u = await user();
    const img = await core.canvas.createImage(u.id, { persons: [{ gender: "female", age: "a22_29", ethnicity: "east_asian", skin: "fair", hair_style: "bob", hair_color: "black", face: "oval", body: "slim", outfit: "casual" }], era: "modern", scene: "cafe", action: "smile" }, "img");
    const before = (await core.ledger.balance(u.id)).total;
    await core.canvas.makeCompanion(u.id, img.id, { name: "A", personality: "sweet", locale: "en" });
    expect((await core.ledger.balance(u.id)).total).toBe(before - 5);

    const at = await core.settings.get("attune");
    await core.settings.set("attune", { ...at, giftsPurchasedOnly: false });
    const host = (await core.attune.liveHosts("en"))[0]!;
    const rose = (await core.attune.libraries()).gifts[0]!;
    await core.attune.gift(u.id, "u", host.id, rose.id, "free-gift");
    expect((await core.ledger.balance(u.id)).total).toBe(before - 5 - rose.credits);
  });
});
