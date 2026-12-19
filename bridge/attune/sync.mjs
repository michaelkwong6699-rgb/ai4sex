// 更新知音:用新版 attune-mvp.zip 替换 apps/attune,再自动加上 Ai4Sex 桥接。
// 用法(在 Ai4Sex 根目录):
//   pnpm attune:sync 路径/attune-mvp.zip
//   pnpm attune:sync 路径/attune-mvp-1of2.zip 路径/attune-mvp-2of2.zip   (分卷压缩包,一起给)
//   pnpm attune:sync 路径/attune-mvp-2of2.zip                            (只补素材包的那一卷:只合并 refpack,不动代码)
// 需要系统里有 unzip 命令(Ubuntu:sudo apt install unzip)。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const zips = process.argv.slice(2);
if (!zips.length || zips.some((z) => !fs.existsSync(z))) { console.error('用法:pnpm attune:sync 路径/attune-mvp.zip [第 2 卷.zip …]'); process.exit(1); }
const target = path.join(root, 'apps/attune');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'attune-sync-'));
// 所有分卷解压到同一个目录(-o:同名文件以后面的为准)
for (const z of zips) execFileSync('unzip', ['-q', '-o', path.resolve(z), '-d', tmp], { stdio: 'inherit' });
// 压缩包里可能多一层 attune/ 目录
let src = tmp;
const top = fs.readdirSync(tmp).filter((n) => !n.startsWith('__MACOSX'));
if (top.length === 1 && fs.statSync(path.join(tmp, top[0])).isDirectory()) src = path.join(tmp, top[0]);

const count = (dir) => { let n = 0; if (!fs.existsSync(dir)) return 0; for (const e of fs.readdirSync(dir, { withFileTypes: true })) n += e.isDirectory() ? count(path.join(dir, e.name)) : 1; return n; };

if (!fs.existsSync(path.join(src, 'server/index.js'))) {
  // 只有素材包的分卷:合并进现有的 refpack,代码不动
  if (fs.existsSync(path.join(src, 'refpack'))) {
    fs.cpSync(path.join(src, 'refpack'), path.join(target, 'refpack'), { recursive: true });
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(`已把素材包合并进 apps/attune/refpack(现在共 ${count(path.join(target, 'refpack'))} 个文件)。重启知音后自动导入。`);
    process.exit(0);
  }
  console.error('这不像知音的代码包(找不到 server/index.js,也没有 refpack/)');
  process.exit(1);
}

// 旧版备份一份,再整体替换(保留依赖目录 node_modules;参考素材包 refpack 太大,不备份、不删除,新版的素材合并进去)
const backup = path.join(root, 'data', `attune-backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`);
fs.mkdirSync(backup, { recursive: true });
for (const name of fs.readdirSync(target)) {
  if (name === 'node_modules' || name === 'refpack' || name === 'data') continue;
  fs.cpSync(path.join(target, name), path.join(backup, name), { recursive: true });
  fs.rmSync(path.join(target, name), { recursive: true, force: true });
}
for (const name of fs.readdirSync(src)) {
  if (name === 'node_modules' || name === 'data') continue;
  fs.cpSync(path.join(src, name), path.join(target, name), { recursive: true });
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`新版知音已放进 apps/attune(旧版备份在 ${path.relative(root, backup)})`);
const mf = path.join(target, 'refpack', 'manifest.json');
if (fs.existsSync(mf)) {
  try {
    const n = (JSON.parse(fs.readFileSync(mf, 'utf8')).items || []).length;
    console.log(`参考素材包:清单 ${n} 个素材,文件 ${count(path.join(target, 'refpack', 'files'))} 个。如果是分卷压缩包,记得把其余分卷也 sync 一次。`);
  } catch { /* 清单坏了让知音启动时报 */ }
}
console.log('');
execFileSync(process.execPath, [path.join(here, 'apply.mjs'), target], { stdio: 'inherit' });
console.log('\n下一步:pnpm install(新版如果加了依赖),然后 pnpm dev 或重新部署知音。');
