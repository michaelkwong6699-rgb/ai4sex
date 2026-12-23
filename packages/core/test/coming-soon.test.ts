import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freshDb } from "./helpers.js";
import { createCore } from "../src/services.js";
import { mockChat, mockImage, mockVideo, type ImageProvider, type VideoProvider } from "../src/providers.js";
import { mockMediaRouter, mockStt, type MediaRouter } from "../src/media-router.js";
import { mockTts } from "../src/media-providers.js";
import { mockPayments } from "../src/payments.js";
import { seed } from "../src/seed.js";
import { comingSoonFor } from "../src/coming-soon.js";
import type { CanvasSpec } from "../src/canvas.js";

const real: ImageProvider = { ...mockImage, name: "real" };
const realVideo: VideoProvider = { ...mockVideo, name: "real" };
const router = (image: ImageProvider, live: boolean): MediaRouter => ({ ...mockMediaRouter(image, mockStt), live });

describe("占位内容不对外开放", () => {
  it("只关上游还是模拟的功能", () => {
    const allMock = { image: mockImage, video: mockVideo, tts: mockTts, media: router(mockImage, false) };
    expect(comingSoonFor(allMock)).toEqual({ canvasImage: true, canvasVideo: true, chatPhoto: true, chatVideo: true, voice: true });
    expect(comingSoonFor({ ...allMock, image: real, media: router(real, false) })).toEqual({ canvasImage: false, canvasVideo: true, chatPhoto: false, chatVideo: true, voice: true });
    expect(comingSoonFor({ ...allMock, video: realVideo, media: router(mockImage, true) })).toEqual({ canvasImage: true, canvasVideo: false, chatPhoto: false, chatVideo: false, voice: true });
    // 语音要「听」和「说」都接好才开放
    const realTts = { ...mockTts, name: "real" }, realStt = { ...mockStt, name: "real" };
    expect(comingSoonFor({ ...allMock, tts: realTts }).voice).toBe(true);
    expect(comingSoonFor({ ...allMock, tts: realTts, media: { ...router(mockImage, false), stt: realStt } }).voice).toBe(false);
  });
});

describe("即将开放的功能", () => {
  let ctx: Awaited<ReturnType<typeof freshDb>>, core: ReturnType<typeof createCore>, user: { id: string };
  const make = async (comingSoon?: Parameters<typeof createCore>[0]["comingSoon"]) => {
    core = createCore({ db: ctx.db, chat: mockChat, image: mockImage, video: mockVideo, payments: mockPayments("http://web"), mediaDir: path.join(os.tmpdir(), "soon-test"), mediaBaseUrl: "/media", staticDir: path.resolve("../../apps/api/static"), comingSoon });
    await seed(core, { adminEmail: "a@a.io", adminPassword: "password1" });
    user = await core.accounts.register({ email: `s${Date.now()}@t.io`, password: "password1", ageConfirmed: true, country: "US" });
    await core.ledger.creditPurchased(user.id, 500, `t-${user.id}`);
  };
  beforeEach(async () => { ctx = await freshDb(); });
  afterEach(async () => { await ctx.close(); });
  const person = { gender: "female", age: "a22_29", ethnicity: "east_asian", skin: "fair", hair_style: "long_straight", hair_color: "black", face: "oval", body: "slim", outfit: "casual" };
  const spec: CanvasSpec = { persons: [person], era: "modern", scene: "cafe", action: "smile" };

  it("五个入口都拒绝,不扣积分,也不留下记录", async () => {
    await make({ canvasImage: true, canvasVideo: true, chatPhoto: true, chatVideo: true, voice: true });
    const c = (await core.chars.listActive("en"))[0]!, before = await core.ledger.balance(user.id);
    const soon = { code: "COMING_SOON", status: 403 };
    await expect(core.canvas.createImage(user.id, spec, "r-image-1")).rejects.toMatchObject(soon);
    await expect(core.canvas.createVideo(user.id, "00000000-0000-0000-0000-000000000000", 5, "768p", "r-video-1")).rejects.toMatchObject(soon);
    await expect(core.chat.photo({ userId: user.id, characterId: c.id, requestId: "r-photo-1", channel: "web" })).rejects.toMatchObject(soon);
    await expect(core.chat.video({ userId: user.id, characterId: c.id, model: "any", seconds: 5, requestId: "r-chat-video-1", channel: "web" })).rejects.toMatchObject(soon);
    await expect(core.chat.voice({ userId: user.id, characterId: c.id, audio: Buffer.from("MOCKSTT:en:hello there, how are you"), mime: "audio/webm", requestId: "r-voice-1", channel: "web" })).rejects.toMatchObject(soon);
    expect(await core.ledger.balance(user.id)).toEqual(before);
    expect(await core.canvas.list(user.id)).toHaveLength(0);
    expect(await core.chat.history(user.id, c.id)).toHaveLength(0);
  });

  it("选项里告诉前台哪些即将开放", async () => {
    await make({ canvasImage: false, canvasVideo: true, chatPhoto: false, chatVideo: true, voice: true });
    expect((await core.canvas.options(user.id, "en")).comingSoon).toEqual({ image: false, video: true });
    expect((await core.chat.options(user.id)).comingSoon).toEqual({ photo: false, video: true, voice: true });
  });

  it("之前打开过语音回复的用户:文字照常聊,只收文字的积分,不出语音", async () => {
    await make({ canvasImage: false, canvasVideo: false, chatPhoto: false, chatVideo: false, voice: true });
    await core.chat.setVoiceReply(user.id, true);
    const c = (await core.chars.listActive("en"))[0]!, before = (await core.ledger.balance(user.id)).total;
    const r = await core.chat.send({ userId: user.id, characterId: c.id, text: "hi", requestId: "r-text-1", channel: "web" });
    expect(r.audioUrl).toBeNull();
    expect(before - r.balance.total).toBe((await core.settings.get("prices")).chat_message);
    expect((await core.chat.options(user.id)).voiceReply).toBe(false);
  });

  it("不设置时照常可用(本地开发)", async () => {
    await make();
    expect((await core.canvas.options(user.id, "en")).comingSoon).toEqual({ image: false, video: false });
    expect((await core.canvas.createImage(user.id, spec, "r-image-2")).status).toBe("done");
  });
});

describe("文案", () => {
  it("8 种语言都有「即将开放」", () => {
    const dir = path.resolve("../../apps/web/lib"), files = ["dict.ts", ...["ar", "es", "hi", "ja", "ko", "zh-CN", "zh-TW"].map((l) => `locales/${l}.ts`)];
    const texts = files.map((f) => /"?coming_soon"?: "([^"]+)"/.exec(fs.readFileSync(path.join(dir, f), "utf8"))?.[1]);
    expect(texts.every(Boolean)).toBe(true);
    expect(new Set(texts).size).toBe(8);
  });
});
