// 打包 API 给 Vercel:src/serverless.ts → dist/serverless.mjs,并复制运行时要读的文件
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const core = path.resolve(app, "../../packages/core");
const dist = path.join(app, "dist");
fs.rmSync(dist, { recursive: true, force: true });

await build({
  entryPoints: [path.join(app, "src/serverless.ts")],
  outfile: path.join(dist, "serverless.mjs"),
  bundle: true, platform: "node", format: "esm", target: "node22", sourcemap: false, logLevel: "warning",
  // 带二进制 / wasm 的包不打进去,由 Vercel 按依赖关系带上
  external: ["ffmpeg-static", "@electric-sql/pglite", "pg-native"],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});

const copy = (from, to) => fs.cpSync(from, path.join(dist, to), { recursive: true });
copy(path.join(core, "drizzle"), "drizzle");
copy(path.join(core, "assets/placeholders"), "placeholders");
copy(path.join(app, "static"), "static");
// ffmpeg 程序直接复制进 dist/bin(Vercel 不会自动带上外部包里的二进制)
const ffmpegBin = createRequire(path.join(app, "package.json"))("ffmpeg-static");
if (!ffmpegBin || !fs.existsSync(ffmpegBin)) throw new Error("ffmpeg-static binary missing");
fs.mkdirSync(path.join(dist, "bin"), { recursive: true });
fs.copyFileSync(ffmpegBin, path.join(dist, "bin/ffmpeg"));
fs.chmodSync(path.join(dist, "bin/ffmpeg"), 0o755);
console.log("built", path.relative(app, dist));
