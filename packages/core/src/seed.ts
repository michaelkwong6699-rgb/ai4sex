import { count } from "drizzle-orm";
import type { Core } from "./services.js";
import { creditPackages, announcements } from "./db/schema.js";
import { seedCompanions } from "./seed-companions.js";
import { seedCanvas } from "./seed-canvas.js";
import { seedAttune } from "./seed-attune.js";

/** 首次启动写入演示数据(已有数据则跳过)。 */
export async function seed(core: Core, opts: { adminEmail: string; adminPassword: string }) {
  await core.admin.ensureAdmin(opts.adminEmail, opts.adminPassword, "super");
  const db = core.db;

  // 「大众情人」预设角色库(分类 + 12 个官方角色),只在第一次启动时写入
  await seedCompanions(db);

  const [{ n: np } = { n: 0 }] = await db.select({ n: count() }).from(creditPackages);
  if (Number(np) === 0) {
    await db.insert(creditPackages).values([
      { name: "Starter", priceUsdCents: 500, credits: 100, bonusCredits: 0, starsPrice: 350, sort: 1 },
      { name: "Plus", priceUsdCents: 1000, credits: 200, bonusCredits: 10, starsPrice: 700, sort: 2 },
      { name: "Silver", priceUsdCents: 3000, credits: 600, bonusCredits: 60, starsPrice: 2100, sort: 3 },
      { name: "Gold", priceUsdCents: 5000, credits: 1000, bonusCredits: 150, starsPrice: 3500, sort: 4 },
      { name: "Diamond", priceUsdCents: 10000, credits: 2000, bonusCredits: 400, starsPrice: 7000, sort: 5 },
    ]);
  }

  const [{ n: na } = { n: 0 }] = await db.select({ n: count() }).from(announcements);
  if (Number(na) === 0) {
    await db.insert(announcements).values({
      type: "event", placements: ["web_banner", "web_inbox"], audience: {},
      title: { en: "Welcome bonus: 30 free credits for new members", "zh-CN": "新用户免费领 30 积分", "zh-TW": "新用戶免費領 30 積分" },
      body: { en: "Verify your email to get them, then chat with any companion. Credits are valid for 30 days.", "zh-CN": "验证邮箱后到账,可与任意角色聊天,30 天内有效。", "zh-TW": "驗證信箱後入帳,可與任意角色聊天,30 天內有效。" },
      startsAt: new Date(Date.now() - 60_000),
    });
  }
  await seedCanvas(db);
  // 首次启动:官方数字人主播自动开播(循环直播),之后由后台控制开关
  for (const id of await seedAttune(db)) await core.attune.goLive(null, id);
}
