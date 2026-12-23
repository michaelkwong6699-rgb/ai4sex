import type { ImageProvider, VideoProvider } from "./providers.js";
import type { MediaRouter } from "./media-router.js";
import type { TtsProvider } from "./media-providers.js";

/** 还没接真实上游、只能给占位内容的功能:对外显示「即将开放」,不能生成也不扣积分 */
export interface ComingSoon { canvasImage: boolean; canvasVideo: boolean; chatPhoto: boolean; chatVideo: boolean; voice: boolean }
export const ALL_OPEN: ComingSoon = { canvasImage: false, canvasVideo: false, chatPhoto: false, chatVideo: false, voice: false };

export function comingSoonFor(p: { image: ImageProvider; video: VideoProvider; tts: TtsProvider; media: MediaRouter }): ComingSoon {
  const image = p.image.name === "mock";
  return {
    canvasImage: image, canvasVideo: p.video.name === "mock",
    chatPhoto: !p.media.live && image, // 聊天照片没有自己的上游时,用的是画布那个出图上游
    chatVideo: !p.media.live,
    voice: p.tts.name === "mock" || p.media.stt.name === "mock", // 「听」和「说」都接好才算能用
  };
}
