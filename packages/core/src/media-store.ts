import fs from "node:fs";
import path from "node:path";

/**
 * 媒体文件的远程副本(Vercel Blob)。
 *
 * 本地开发和自己的服务器:文件只存在 MEDIA_DIR,这里什么都不做。
 * Vercel 等没有固定硬盘的平台:同时设置 BLOB_READ_WRITE_TOKEN 和 MEDIA_BLOB_BASE
 * (Blob 存储的公开地址,例如 https://xxxx.public.blob.vercel-storage.com),
 * 新文件写本地后再传一份到 Blob 的 media/ 目录;本地没有时(换了一台函数实例)从 Blob 取回。
 */
export interface MediaStore {
  remote: boolean;
  upload(name: string, data: Buffer, mime: string): Promise<void>;
  remoteUrl(name: string): string | null;
  /** 确保本地有这个文件;本地没有就从 Blob 下载。返回文件是否可用 */
  hydrate(file: string): Promise<boolean>;
  remove(name: string): Promise<void>;
}

export function mediaStoreFromEnv(env: NodeJS.ProcessEnv = process.env): MediaStore {
  const base = env.MEDIA_BLOB_BASE?.replace(/\/$/, "");
  const token = env.BLOB_READ_WRITE_TOKEN;
  const remote = !!(base && token);
  const safe = (name: string) => path.basename(name);
  const remoteUrl = (name: string) => (remote ? `${base}/media/${encodeURIComponent(safe(name))}` : null);
  return {
    remote,
    remoteUrl,
    async upload(name, data, mime) {
      if (!remote) return;
      const { put } = await import("@vercel/blob");
      await put(`media/${safe(name)}`, data, { access: "public", addRandomSuffix: false, allowOverwrite: true, contentType: mime, token });
    },
    async hydrate(file) {
      if (fs.existsSync(file)) return true;
      const url = remoteUrl(file);
      if (!url) return false;
      const res = await fetch(url);
      if (!res.ok) return false;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      return true;
    },
    async remove(name) {
      if (!remote) return;
      const { del } = await import("@vercel/blob");
      await del(remoteUrl(name)!, { token }).catch(() => {});
    },
  };
}
