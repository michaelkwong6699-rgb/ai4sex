import { Bot, InlineKeyboard, InputFile, GrammyError, type Context, type Transformer } from "grammy";
import { and, desc, eq } from "drizzle-orm";
import { AppError, schema, toOggOpus, type Core } from "@ai4sex/core";
import fs from "node:fs";
import { t, LANG_LABELS } from "./strings.js";

/**
 * Ai4Sex Telegram Bot(MVP):
 * 18+ 确认 → 选角色 → 文字聊天 / 要照片 → 余额 → Telegram Stars 充值 → 绑定网站账号。
 * 与网站共用同一套 core(账号、积分账本、订单、后台公告)。
 * Telegram 内只用 Stars 收款(Telegram 对数字商品的要求);加密货币只在独立站提供。
 */
export interface BotOptions {
  /** 测试用:替换真实的 Telegram 请求(装在最里层,protect_content 等会先作用) */
  apiTransformers?: Transformer[];
  token: string;
  webUrl: string;
  publicBaseUrl?: string; // 预留
  log?: (msg: string, extra?: unknown) => void;
  /** 自建 Bot API 服务器或测试用的 Telegram 接口地址(默认 https://api.telegram.org) */
  apiRoot?: string;
  /** 测试用:提供 botInfo 可跳过联网 getMe */
  botInfo?: ConstructorParameters<typeof Bot>[1] extends infer O ? O extends { botInfo?: infer B } ? B : never : never;
}

export function createBot(core: Core, opts: BotOptions) {
  const apiRootUrl = (opts.apiRoot ?? "https://api.telegram.org").replace(/\/$/, "");
  const bot = new Bot(opts.token, { ...(opts.botInfo ? { botInfo: opts.botInfo } : {}), ...(opts.apiRoot ? { client: { apiRoot: opts.apiRoot } } : {}) });
  for (const tr of opts.apiTransformers ?? []) bot.api.config.use(tr); // 测试用:先装的在最里层
  const log = opts.log ?? ((m, e) => console.log(`[bot] ${m}`, e ?? ""));
  const termsUrl = `${opts.webUrl}/legal`;

  async function userOf(ctx: Context, refCode?: string | null) {
    const from = ctx.from!;
    const { user } = await core.accounts.upsertTelegram({ id: from.id, username: from.username, firstName: from.first_name, languageCode: from.language_code, refCode });
    return user;
  }

  // 所有发出的消息都禁止转发和保存(PRD:全局 protect_content)
  bot.api.config.use((prev, method, payload, signal) => {
    if (["sendMessage", "sendPhoto", "sendVoice", "sendAudio", "sendVideo", "sendDocument", "sendInvoice", "copyMessage"].includes(method) && payload && (payload as any).protect_content === undefined) {
      (payload as any).protect_content = true;
    }
    return prev(method, payload, signal);
  });

  // 防刷屏:每个用户每分钟最多 N 条(后台可设),超过只提醒一次
  const recent = new Map<number, { times: number[]; warned: boolean }>();
  async function throttled(ctx: Context) {
    const max = (await core.settings.get("telegram")).maxMessagesPerMinute;
    if (!max || !ctx.from) return false;
    const now = Date.now();
    const r = recent.get(ctx.from.id) ?? { times: [], warned: false };
    r.times = r.times.filter((x) => now - x < 60_000);
    if (r.times.length >= max) {
      if (!r.warned) { r.warned = true; recent.set(ctx.from.id, r); const u = await userOf(ctx); await ctx.reply(t(u.locale, "slow_down")); }
      return true;
    }
    r.times.push(now); r.warned = false; recent.set(ctx.from.id, r);
    if (recent.size > 50_000) recent.clear();
    return false;
  }
  bot.on("message", async (ctx, next) => { if (await throttled(ctx)) return; await next(); });

  async function currentCharacter(userId: string) {
    const [row] = await core.db.select({ id: schema.characters.id, name: schema.characters.name, slug: schema.characters.slug })
      .from(schema.conversations).innerJoin(schema.characters, eq(schema.characters.id, schema.conversations.characterId))
      .where(and(eq(schema.conversations.userId, userId), eq(schema.characters.isActive, true)))
      .orderBy(desc(schema.conversations.lastMessageAt)).limit(1);
    return row;
  }

  const mainKeyboard = (l: string) => new InlineKeyboard()
    .text(t(l, "photo_btn"), "photo").text(t(l, "video_btn"), "video").row()
    .text(t(l, "voice_btn"), "voice").text(t(l, "topup_btn"), "topup").row()
    .text(t(l, "chars_btn"), "chars");

  /** 发角色的语音回复(Telegram 语音条要求 OGG/Opus,用 ffmpeg 转) */
  async function sendVoiceReply(chatId: number, audioUrl: string | null | undefined) {
    const file = audioUrl ? core.mediaPath(audioUrl) : null;
    if (!file || !fs.existsSync(file)) return;
    let ogg: string | null = null;
    try { ogg = await toOggOpus(file); await bot.api.sendVoice(chatId, new InputFile(ogg)); }
    catch (e) { log("voice send failed", e); }
    finally { if (ogg) fs.rmSync(ogg, { force: true }); }
  }

  async function sendGate(ctx: Context, locale: string) {
    await ctx.reply(t(locale, "gate", { terms: termsUrl }), {
      parse_mode: "HTML", link_preview_options: { is_disabled: true },
      reply_markup: new InlineKeyboard().text(t(locale, "gate_btn"), "gate:ok"),
    });
  }

  /**
   * 角色列表:先显示自己的私人伴侣(⭐)和热门角色(🔥),下面是分类按钮(女 / 男 / 跨性别 / 特殊栏目)。
   * 点分类再列出这个分类的全部角色。没有任何分类时直接列出全部角色。
   */
  async function sendCharacters(ctx: Context, locale: string, userId?: string) {
    const u = userId ? await core.accounts.byId(userId) : undefined;
    const mine = userId ? (await core.canvas.myCompanions(userId)).map((c) => ({ slug: c.slug, label: `⭐ ${c.name}` })) : [];
    const cat = await core.chars.catalog(locale, u?.country ?? null);
    const kb = new InlineKeyboard();
    const rows: { slug: string; label: string }[] = [...mine];
    const label = (c: { name: string; age: number | null; tagline: string }) => `${c.name}${c.age ? ` (${c.age})` : ""} · ${c.tagline}`;
    if (cat.categories.length === 0) rows.push(...cat.characters.map((c) => ({ slug: c.slug, label: label(c) })));
    else rows.push(...cat.characters.filter((c) => c.featured).slice(0, 6).map((c) => ({ slug: c.slug, label: `🔥 ${label(c)}` })));
    rows.forEach((r, i) => { if (i > 0) kb.row(); kb.text(r.label.slice(0, 60), `pick:${r.slug}`); });
    cat.categories.forEach((c, i) => { if (i % 2 === 0 && (i > 0 || rows.length > 0)) kb.row(); kb.text(`${c.icon} ${c.name} (${c.count})`.slice(0, 40), `cat:${c.slug}`); });
    await ctx.reply(t(locale, cat.categories.length ? "welcome_cats" : "welcome"), { reply_markup: kb });
  }

  async function sendCategory(ctx: Context, locale: string, slug: string, country: string | null) {
    const cat = await core.chars.catalog(locale, country);
    const c = cat.categories.find((x) => x.slug === slug);
    const list = cat.characters.filter((x) => x.categories.includes(slug));
    const kb = new InlineKeyboard();
    list.forEach((x, i) => { if (i > 0) kb.row(); kb.text(`${x.featured ? "🔥 " : ""}${x.name}${x.age ? ` (${x.age})` : ""} · ${x.tagline}`.slice(0, 60), `pick:${x.slug}`); });
    if (list.length) kb.row();
    kb.text(t(locale, "back"), "chars");
    await ctx.reply(c ? `${c.icon} ${c.name}` : t(locale, "welcome"), { reply_markup: kb });
  }

  /** 前置检查:开关、封号、18+。返回 null 表示已处理(不继续)。 */
  async function guard(ctx: Context) {
    const tg = await core.settings.get("telegram");
    const u = await userOf(ctx);
    if (!tg.enabled) { await ctx.reply(t(u.locale, "maintenance")); return null; }
    if (u.status !== "active") { await ctx.reply(t(u.locale, "banned")); return null; }
    if (await core.gate.needsConfirm(u)) { await sendGate(ctx, u.locale); return null; }
    return u;
  }

  async function handleError(ctx: Context, locale: string, e: unknown) {
    if (e instanceof AppError) {
      if (e.code === "DUPLICATE_REQUEST") return; // Telegram 重复推送同一条消息:已经处理过,不再回复
      if (e.code === "INSUFFICIENT_CREDITS") return ctx.reply(t(locale, "no_credits"), { reply_markup: new InlineKeyboard().text(t(locale, "topup_btn"), "topup") });
      if (e.code === "CONTENT_BLOCKED") return ctx.reply(t(locale, "err_blocked"));
      if (e.code === "COMING_SOON") return ctx.reply(t(locale, "coming_soon"));
      if (e.code === "UPSTREAM_ERROR" || e.code === "UPSTREAM_TIMEOUT") return ctx.reply(t(locale, "err_upstream"));
      if (e.code === "AGE_GATE_REQUIRED") return sendGate(ctx, locale);
      if (e.code === "ACCOUNT_BANNED") return ctx.reply(t(locale, "banned"));
    }
    log("error", e);
    return ctx.reply(t(locale, "err_generic"));
  }

  // ---------- 命令 ----------
  bot.command("start", async (ctx) => {
    const tg = await core.settings.get("telegram");
    // 推广链接 t.me/<bot>?start=ref_XXXX:新用户记录推广人(老用户不变)
    const ref = /^ref_([A-Za-z0-9]{4,20})$/.exec(String(ctx.match ?? "").trim())?.[1] ?? null;
    const u = await userOf(ctx, ref);
    if (!tg.enabled) return ctx.reply(t(u.locale, "maintenance"));
    if (await core.gate.needsConfirm(u)) return sendGate(ctx, u.locale);
    const welcome = tg.welcome[u.locale] ?? tg.welcome.en;
    if (welcome) await ctx.reply(welcome);
    return sendCharacters(ctx, u.locale, u.id);
  });

  bot.callbackQuery("gate:ok", async (ctx) => {
    const u = await userOf(ctx);
    const first = !u.ageConfirmedAt;
    if (await core.gate.needsConfirm(u)) {
      if (first) await core.accounts.confirmTelegramGate(u.id);
      else await core.gate.record({ userId: u.id, channel: "telegram" });
    }
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    if (first) await ctx.reply(t(u.locale, "gate_done", { n: (await core.settings.get("signup_bonus")).credits }));
    return sendCharacters(ctx, u.locale, u.id);
  });

  bot.command(["characters", "chars"], async (ctx) => { const u = await guard(ctx); if (u) await sendCharacters(ctx, u.locale, u.id); });
  bot.callbackQuery("chars", async (ctx) => { await ctx.answerCallbackQuery(); const u = await guard(ctx); if (u) await sendCharacters(ctx, u.locale, u.id); });
  bot.callbackQuery(/^cat:([a-z0-9-]{2,40})$/, async (ctx) => { await ctx.answerCallbackQuery(); const u = await guard(ctx); if (u) await sendCategory(ctx, u.locale, ctx.match![1]!, u.country ?? null); });

  bot.callbackQuery(/^pick:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const u = await guard(ctx);
    if (!u) return;
    const c = await core.chars.bySlug(ctx.match[1]!);
    if (!c || !c.isActive || (c.ownerId && c.ownerId !== u.id)) return; // 别人的私人伴侣不能选
    await core.db.insert(schema.conversations).values({ userId: u.id, characterId: c.id }).onConflictDoNothing();
    await core.db.update(schema.conversations).set({ lastMessageAt: new Date() })
      .where(and(eq(schema.conversations.userId, u.id), eq(schema.conversations.characterId, c.id)));
    const it = (await core.chat.memory(u.id, c.id, u.locale)).intimacy;
    const status = it?.enabled ? `\n${t(u.locale, "int_status", { emoji: it.emoji, level: escapeHtml(it.name), v: it.value })}` : "";
    await ctx.reply(t(u.locale, "picked", { name: c.name }) + status, { parse_mode: "HTML", reply_markup: mainKeyboard(u.locale) });
  });

  /** 亲密度升级:在角色回复之后发一条 */
  async function intimacyUpNotice(ctx: Context, locale: string, name: string, up: { level: number; emoji: string; names: Record<string, string> } | null | undefined) {
    if (!up) return;
    await ctx.reply(t(locale, "int_up", { name: escapeHtml(name), emoji: up.emoji, level: escapeHtml(core.chat.intimacyLevelName(up, locale)) }), { parse_mode: "HTML" });
  }

  /** 照片:有多个模型时先选模型(每个模型价格不同) */
  async function doPhoto(ctx: Context, modelKey?: string) {
    const u = await guard(ctx);
    if (!u) return;
    const c = await currentCharacter(u.id);
    if (!c) return sendCharacters(ctx, u.locale, u.id);
    const { imageModels: models, imageFallback, comingSoon } = await core.chat.options(u.id);
    if (comingSoon.photo) return ctx.reply(t(u.locale, "coming_soon"), { reply_markup: mainKeyboard(u.locale) });
    if (!modelKey && models.length > 1) {
      const kb = new InlineKeyboard();
      models.forEach((m, i) => { if (i > 0) kb.row(); kb.text(`${m.label} · ${m.credits} 💎`, `ph:${m.key}`); });
      await ctx.reply(t(u.locale, "pick_photo_model") + (imageFallback ? `\n${t(u.locale, "photo_fallback")}` : ""), { reply_markup: kb });
      return;
    }
    await ctx.replyWithChatAction("upload_photo");
    try {
      const r = await core.chat.photo({ userId: u.id, characterId: c.id, requestId: `tg:photo:${ctx.chat!.id}:${ctx.update.update_id}`, channel: "telegram", model: modelKey });
      if (r.memoryReset) await memoryResetNotice(ctx, u.locale, c.name);
      await ctx.replyWithPhoto(new InputFile(r.file), { caption: `${c.name} 💋`, has_spoiler: true, reply_markup: mainKeyboard(u.locale) });
      await intimacyUpNotice(ctx, u.locale, c.name, r.intimacyUp);
    } catch (e) { await handleError(ctx, u.locale, e); }
  }
  bot.command("photo", (ctx) => doPhoto(ctx));
  bot.callbackQuery("photo", async (ctx) => { await ctx.answerCallbackQuery(); await doPhoto(ctx); });
  bot.callbackQuery(/^ph:([a-z0-9.-]{2,40})$/, async (ctx) => { await ctx.answerCallbackQuery(); await doPhoto(ctx, ctx.match![1]!); });

  /** 视频:先选模型,再选时长(超过会员等级上限的显示 🔒) */
  async function doVideo(ctx: Context) {
    const u = await guard(ctx);
    if (!u) return;
    if (!(await currentCharacter(u.id))) return sendCharacters(ctx, u.locale, u.id);
    const { videoModels, comingSoon } = await core.chat.options(u.id);
    if (comingSoon.video) return ctx.reply(t(u.locale, "coming_soon"), { reply_markup: mainKeyboard(u.locale) });
    const kb = new InlineKeyboard();
    videoModels.forEach((m, i) => { if (i > 0) kb.row(); kb.text(`${m.label} · ${m.creditsPerSec} 💎/s`, `vm:${m.key}`); });
    await ctx.reply(t(u.locale, "pick_video_model"), { reply_markup: kb });
  }
  bot.command("video", doVideo);
  bot.callbackQuery("video", async (ctx) => { await ctx.answerCallbackQuery(); await doVideo(ctx); });
  bot.callbackQuery(/^vm:([a-z0-9.-]{2,40})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const u = await guard(ctx);
    if (!u) return;
    const o = await core.chat.options(u.id);
    if (o.comingSoon.video) { await ctx.reply(t(u.locale, "coming_soon"), { reply_markup: mainKeyboard(u.locale) }); return; }
    const m = o.videoModels.find((x) => x.key === ctx.match![1]);
    if (!m) { await ctx.reply(t(u.locale, "model_unavailable")); return; }
    const kb = new InlineKeyboard();
    o.durations.filter((sec) => sec <= m.maxSeconds).forEach((sec, i) => {
      if (i > 0 && i % 3 === 0) kb.row();
      kb.text(sec <= o.tier.maxSeconds ? `${sec}s · ${Math.ceil(sec * m.creditsPerSec)} 💎` : `🔒 ${sec}s`, `vd:${m.key}:${sec}`);
    });
    await ctx.reply(`${m.label}\n${t(u.locale, "pick_duration", { tier: o.tier.label, max: o.tier.maxSeconds })}`, { parse_mode: "HTML", reply_markup: kb });
  });
  bot.callbackQuery(/^vd:([a-z0-9.-]{2,40}):(\d{1,2})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const u = await guard(ctx);
    if (!u) return;
    const c = await currentCharacter(u.id);
    if (!c) return sendCharacters(ctx, u.locale, u.id);
    const sec = Number(ctx.match![2]);
    try {
      await core.chat.video({ userId: u.id, characterId: c.id, model: ctx.match![1]!, seconds: sec, requestId: `tg:video:${ctx.chat!.id}:${ctx.update.update_id}`, channel: "telegram" });
      await ctx.reply(t(u.locale, "video_queued", { name: c.name, sec }), { reply_markup: mainKeyboard(u.locale) });
    } catch (e) {
      if (e instanceof AppError && e.code === "DURATION_LOCKED") {
        const tiers = (await core.settings.get("canvas")).tiers;
        const need = tiers.find((x) => x.maxSeconds >= sec);
        await ctx.reply(t(u.locale, "video_locked", { sec, tier: need?.label ?? "" }), { parse_mode: "HTML", reply_markup: new InlineKeyboard().text(t(u.locale, "topup_btn"), "topup") });
        return;
      }
      if (e instanceof AppError && (e.code === "MODEL_NOT_AVAILABLE" || e.code === "DURATION_NOT_SUPPORTED")) { await ctx.reply(t(u.locale, "model_unavailable")); return; }
      if (e instanceof AppError && e.code === "NO_REFERENCE_IMAGE") { await ctx.reply(t(u.locale, "no_reference")); return; }
      await handleError(ctx, u.locale, e);
    }
  });

  /** 「语音回复」开关:打开后角色每次都用语音回(网站同一个开关) */
  async function toggleVoice(ctx: Context) {
    const u = await guard(ctx);
    if (!u) return;
    if ((await core.chat.options(u.id)).comingSoon.voice) return ctx.reply(t(u.locale, "coming_soon"), { reply_markup: mainKeyboard(u.locale) });
    const on = !u.voiceReply;
    await core.chat.setVoiceReply(u.id, on);
    const c = await currentCharacter(u.id);
    const cfg = await core.settings.get("companion_media");
    await ctx.reply(t(u.locale, on ? "voice_on" : "voice_off", { name: c?.name ?? "💋", n: cfg.voice.replyCredits }), { reply_markup: mainKeyboard(u.locale) });
  }
  bot.command("voice", toggleVoice);
  bot.callbackQuery("voice", async (ctx) => { await ctx.answerCallbackQuery(); await toggleVoice(ctx); });

  bot.command("balance", async (ctx) => {
    const u = await guard(ctx);
    if (!u) return;
    const b = await core.ledger.balance(u.id);
    const o = await core.chat.options(u.id);
    const photo = o.imageModels.length ? Math.min(...o.imageModels.map((m) => m.credits)) : 0;
    await ctx.reply(t(u.locale, "balance", { total: b.total, reward: b.reward, chat: o.chatPrice, photo }), { parse_mode: "HTML", reply_markup: mainKeyboard(u.locale) });
  });

  async function doTopup(ctx: Context) {
    const u = await guard(ctx);
    if (!u) return;
    const kb = new InlineKeyboard();
    // 每个积分包一行(先换行再加按钮,避免末尾出现空行)
    (await core.billing.packages()).filter((p) => p.starsPrice > 0).forEach((p, i) => {
      if (i > 0) kb.row();
      kb.text(`${p.credits}${p.bonusCredits ? `+${p.bonusCredits}` : ""} 💎 · ${p.starsPrice} ⭐`, `buy:${p.id}`);
    });
    await ctx.reply(t(u.locale, "topup"), { reply_markup: kb });
  }
  bot.command("topup", doTopup);
  bot.callbackQuery("topup", async (ctx) => { await ctx.answerCallbackQuery(); await doTopup(ctx); });

  bot.callbackQuery(/^buy:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const u = await guard(ctx);
    if (!u) return;
    try {
      const [pkg] = await core.db.select().from(schema.creditPackages).where(eq(schema.creditPackages.id, ctx.match[1]!));
      if (!pkg || !pkg.isActive || pkg.starsPrice <= 0) return;
      const { order } = await core.billing.createOrder({ userId: u.id, packageId: pkg.id, channel: "telegram", provider: "telegram_stars" });
      await ctx.api.sendInvoice(ctx.chat!.id, `${pkg.name} · ${pkg.credits} credits`, `Ai4Sex ${pkg.credits}${pkg.bonusCredits ? ` + ${pkg.bonusCredits} bonus` : ""} credits`,
        order.id, "XTR", [{ label: `${pkg.credits} credits`, amount: pkg.starsPrice }]);
    } catch (e) { await handleError(ctx, u.locale, e); }
  });

  // Stars 付款前确认:订单必须存在、未支付、金额一致
  bot.on("pre_checkout_query", async (ctx) => {
    const q = ctx.preCheckoutQuery;
    const o = await core.billing.orderById(q.invoice_payload).catch(() => undefined);
    const [pkg] = o ? await core.db.select().from(schema.creditPackages).where(eq(schema.creditPackages.id, o.packageId)) : [];
    const ok = !!o && o.status === "pending" && o.provider === "telegram_stars" && q.currency === "XTR" && pkg?.starsPrice === q.total_amount;
    await ctx.answerPreCheckoutQuery(ok, ok ? undefined : { error_message: "Order expired, please try again." });
  });

  bot.on("message:successful_payment", async (ctx) => {
    const p = ctx.message.successful_payment;
    const u = await userOf(ctx);
    try {
      await core.billing.applyPaymentUpdate({
        provider: "telegram_stars", eventKey: p.telegram_payment_charge_id, orderId: p.invoice_payload, status: "paid",
        payload: p, payCurrency: "XTR", providerOrderId: p.telegram_payment_charge_id,
      });
      const o = await core.billing.orderById(p.invoice_payload);
      const b = await core.ledger.balance(u.id);
      await ctx.reply(t(u.locale, "paid", { credits: (o?.credits ?? 0) + (o?.bonusCredits ?? 0), total: b.total }), { reply_markup: mainKeyboard(u.locale) });
    } catch (e) { await handleError(ctx, u.locale, e); }
  });

  bot.command("link", async (ctx) => {
    const u = await userOf(ctx);
    const code = (ctx.match ?? "").trim();
    if (!/^\d{6}$/.test(code)) return ctx.reply(t(u.locale, "link_usage"));
    try {
      await core.accounts.linkTelegram(code, u.id);
      await ctx.reply(t(u.locale, "link_ok"));
    } catch (e) {
      const code = e instanceof AppError ? e.code : "ERROR";
      const friendly = t(u.locale, `link_e_${code}`);
      await ctx.reply(friendly !== `link_e_${code}` ? friendly : t(u.locale, "link_err", { e: code }));
    }
  });

  bot.command("language", async (ctx) => {
    const u = await userOf(ctx);
    const kb = new InlineKeyboard();
    Object.entries(LANG_LABELS).forEach(([k, v], i) => { if (i > 0 && i % 2 === 0) kb.row(); kb.text(v, `lang:${k}`); }); // 每行 2 个
    await ctx.reply(t(u.locale, "lang"), { reply_markup: kb });
  });
  bot.callbackQuery(/^lang:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const u = await userOf(ctx);
    const nu = await core.accounts.updateProfile(u.id, { locale: ctx.match[1]! });
    await ctx.reply(t(nu!.locale, "lang_ok"));
  });

  bot.command("help", async (ctx) => { const u = await userOf(ctx); await ctx.reply(t(u.locale, "help")); });
  // Telegram 要求:支持 /paysupport(Stars 付款问题)、隐私政策;另有 /support
  const contact = async () => (await core.settings.get("telegram")).supportContact || `${opts.webUrl}/legal`;
  bot.command("support", async (ctx) => { const u = await userOf(ctx); await ctx.reply(t(u.locale, "support", { contact: await contact() }), { link_preview_options: { is_disabled: true } }); });
  bot.command("paysupport", async (ctx) => { const u = await userOf(ctx); await ctx.reply(t(u.locale, "paysupport", { contact: await contact(), terms: termsUrl }), { link_preview_options: { is_disabled: true } }); });
  bot.command("privacy", async (ctx) => { const u = await userOf(ctx); await ctx.reply(t(u.locale, "privacy", { url: termsUrl }), { link_preview_options: { is_disabled: true } }); });

  // 普通文字 → 和当前角色聊天
  bot.on("message:text", async (ctx) => {
    if (ctx.message.text.startsWith("/")) return;
    const u = await guard(ctx);
    if (!u) return;
    const c = await currentCharacter(u.id);
    if (!c) { await ctx.reply(t(u.locale, "pick_first")); return sendCharacters(ctx, u.locale, u.id); }
    await ctx.replyWithChatAction("typing");
    try {
      const r = await core.chat.send({ userId: u.id, characterId: c.id, text: ctx.message.text, requestId: `tg:msg:${ctx.chat.id}:${ctx.message.message_id}`, channel: "telegram" });
      if (r.memoryReset) await memoryResetNotice(ctx, u.locale, c.name);
      await ctx.reply(r.message.content);
      if (r.audioUrl) { await ctx.replyWithChatAction("record_voice"); await sendVoiceReply(ctx.chat.id, r.audioUrl); }
      await intimacyUpNotice(ctx, u.locale, c.name, r.intimacyUp);
    } catch (e) { await handleError(ctx, u.locale, e); }
  });

  // 语音消息 → 识别 → 角色回复(文字 + 语音);听不懂时角色用英语说明支持哪些语言
  bot.on(["message:voice", "message:audio"], async (ctx) => {
    const u = await guard(ctx);
    if (!u) return;
    const c = await currentCharacter(u.id);
    if (!c) { await ctx.reply(t(u.locale, "pick_first")); return sendCharacters(ctx, u.locale, u.id); }
    const cfg = await core.settings.get("companion_media");
    if (!cfg.voice.enabled) { await ctx.reply(t(u.locale, "voice_disabled")); return; }
    if ((await core.chat.options(u.id)).comingSoon.voice) { await ctx.reply(t(u.locale, "coming_soon")); return; }
    const v = ctx.message.voice ?? ctx.message.audio!;
    if ((v.duration ?? 0) > cfg.voice.maxInputSeconds) { await ctx.reply(t(u.locale, "voice_too_long", { n: cfg.voice.maxInputSeconds })); return; }
    await ctx.replyWithChatAction("typing");
    try {
      const f = await ctx.getFile();
      const res = await fetch(`${apiRootUrl}/file/bot${opts.token}/${f.file_path}`);
      if (!res.ok) throw new Error(`download voice HTTP ${res.status}`);
      const audio = Buffer.from(await res.arrayBuffer());
      const mime = ctx.message.voice ? "audio/ogg" : (ctx.message.audio?.mime_type ?? "audio/mpeg");
      const r = await core.chat.voice({ userId: u.id, characterId: c.id, audio, mime, requestId: `tg:voice:${ctx.chat.id}:${ctx.message.message_id}`, channel: "telegram" });
      if (r.memoryReset) await memoryResetNotice(ctx, u.locale, c.name);
      await ctx.reply(r.message.content);
      if (r.audioUrl) { await ctx.replyWithChatAction("record_voice"); await sendVoiceReply(ctx.chat.id, r.audioUrl); }
      await intimacyUpNotice(ctx, u.locale, c.name, r.intimacyUp);
    } catch (e) {
      if (e instanceof AppError && e.code === "VOICE_TOO_LONG") { await ctx.reply(t(u.locale, "voice_too_long", { n: cfg.voice.maxInputSeconds })); return; }
      await handleError(ctx, u.locale, e);
    }
  });

  /** 记忆刚刚清零:先告诉用户角色已经忘记了他 */
  async function memoryResetNotice(ctx: Context, locale: string, name: string) {
    const d = (await core.settings.get("companion_memory")).retentionDays;
    await ctx.reply(t(locale, "mem_reset", { name, d }));
  }

  /** 记忆快到期:角色发一条「快要忘记你了」,带「和 TA 聊天」按钮(由 API 的记忆任务调用) */
  async function notifyMemory(r: { telegramId: number | null; locale: string; characterName: string; slug: string; expiresAt: Date }) {
    if (!r.telegramId || !(await core.settings.get("telegram")).enabled) return false;
    const h = Math.max(1, Math.round((r.expiresAt.getTime() - Date.now()) / 3600_000));
    try {
      await bot.api.sendMessage(r.telegramId, t(r.locale, "mem_remind", { name: escapeHtml(r.characterName), h }), {
        parse_mode: "HTML", reply_markup: new InlineKeyboard().text(t(r.locale, "mem_chat_btn", { name: r.characterName }).slice(0, 60), `pick:${r.slug}`),
      });
      return true;
    } catch (e) {
      if (!(e instanceof GrammyError && e.error_code === 403)) log("memory remind error", e);
      return false;
    }
  }

  /** 视频生成完成 / 失败后,由 API 的后台任务调用,把视频发给 Telegram 用户 */
  async function notifyVideo(d: { message: typeof schema.messages.$inferSelect; userId: string; ok: boolean }) {
    const u = await core.accounts.byId(d.userId);
    if (!u?.telegramId) return;
    const meta = d.message.meta as Record<string, any>;
    const c = meta.characterId ? await core.chars.byId(String(meta.characterId)) : undefined;
    const file = d.message.mediaUrl ? core.mediaPath(d.message.mediaUrl) : null;
    if (d.ok && file && fs.existsSync(file)) {
      await bot.api.sendVideo(u.telegramId, new InputFile(file), { caption: t(u.locale, "video_done", { name: c?.name ?? "" }), has_spoiler: true, reply_markup: mainKeyboard(u.locale) });
    } else {
      await bot.api.sendMessage(u.telegramId, t(u.locale, "video_failed"), { reply_markup: mainKeyboard(u.locale) });
    }
  }

  bot.catch((err) => log("unhandled", err.error));

  // ---------- 后台公告推送到 Telegram ----------
  let broadcasting = false;
  async function broadcastTick() {
    if (broadcasting) return;
    broadcasting = true;
    try {
      const tg = await core.settings.get("telegram");
      if (!tg.enabled) return;
      for (const a of await core.notices.pendingTelegram()) {
        await core.notices.markTelegramSent(a.id, 0); // 先标记,防止重复推送
        const recipients = await core.notices.telegramRecipients(a);
        let sent = 0;
        for (const r of recipients) {
          const title = a.title[r.locale] ?? a.title.en ?? Object.values(a.title)[0] ?? "";
          const body = a.body[r.locale] ?? a.body.en ?? Object.values(a.body)[0] ?? "";
          try {
            await bot.api.sendMessage(r.telegramId!, `📢 <b>${escapeHtml(title)}</b>\n\n${escapeHtml(body)}`, { parse_mode: "HTML" });
            sent++;
          } catch (e) {
            if (!(e instanceof GrammyError && e.error_code === 403)) log("broadcast error", e);
          }
          await new Promise((res) => setTimeout(res, Math.ceil(1000 / Math.max(1, tg.broadcast_per_second))));
        }
        await core.notices.markTelegramSent(a.id, sent);
        log(`broadcast ${a.id} sent to ${sent}/${recipients.length}`);
      }
    } catch (e) { log("broadcast tick error", e); } finally { broadcasting = false; }
  }

  let timer: NodeJS.Timeout | undefined;
  let username: string | undefined;
  return {
    bot,
    get username() { return username; },
    async start() {
      await bot.init();
      username = bot.botInfo.username;
      await bot.api.setMyCommands([
        { command: "start", description: "Start" }, { command: "characters", description: "Companions" },
        { command: "photo", description: "Ask for a photo" }, { command: "video", description: "Ask for a video" }, { command: "voice", description: "Voice replies on/off" }, { command: "balance", description: "Credits" },
        { command: "topup", description: "Buy credits" }, { command: "link", description: "Link website account" },
        { command: "language", description: "Language" }, { command: "help", description: "Help" },
        { command: "support", description: "Support" }, { command: "paysupport", description: "Payment support" }, { command: "privacy", description: "Privacy Policy" },
      ]).catch(() => {});
      bot.start({ drop_pending_updates: false, onStart: () => log(`@${username} polling started`) }).catch((e) => log("polling stopped", e));
      timer = setInterval(broadcastTick, 30_000);
    },
    async stop() { if (timer) clearInterval(timer); await bot.stop(); },
    broadcastTick, notifyVideo, notifyMemory,
  };
}

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
