import { api } from "./api";

const MAX_EDGE = 1600;
const KEEP_BYTES = 1_500_000;

/**
 * 上传前在浏览器里把大图缩小(最长边 1600 像素)。
 * 手机照片常有 5–10MB,而线上平台(Vercel)一次请求最多收 4.5MB,不缩小会直接上传失败;小图也让网站打开更快。
 */
async function shrink(file: File): Promise<Blob> {
  const img = await createImageBitmap(file).catch(() => { throw new Error("UNSUPPORTED_IMAGE"); });
  const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
  if (scale === 1 && file.size <= KEEP_BYTES) return file;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#fff"; // JPEG 没有透明,透明处填白
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error("UNSUPPORTED_IMAGE"))), "image/jpeg", 0.88));
}

/** 读图片 → 缩小 → 上传 → 返回地址 */
export async function uploadImage(file: File): Promise<string> {
  const small = await shrink(file);
  const dataUrl = await new Promise<string>((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = bad;
    r.readAsDataURL(small);
  });
  return (await api<{ url: string }>("/upload-image", { body: { dataUrl } })).url;
}
