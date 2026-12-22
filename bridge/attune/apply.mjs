// 把 Ai4Sex 桥接加到 apps/attune(知音)上。可以重复运行:已经加过的改动会跳过。
// 用法(在 Ai4Sex 根目录):node bridge/attune/apply.mjs [知音目录,默认 apps/attune]
// 任何一处找不到插入位置都会报错并列出来,说明新版知音改了那段代码,需要人工看一下。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.resolve(process.argv[2] || path.join(here, '../../apps/attune'));
const MARK = '[Ai4Sex 桥接]';
const problems = [];
const done = [];

// 1. 新增文件(直接覆盖)
const filesDir = path.join(here, 'files');
(function copy(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const src = path.join(dir, e.name);
    const rel = path.relative(filesDir, src);
    if (e.isDirectory()) { copy(src); continue; }
    fs.mkdirSync(path.dirname(path.join(target, rel)), { recursive: true });
    fs.copyFileSync(src, path.join(target, rel));
    done.push('复制 ' + rel);
  }
})(filesDir);

// 2. 修改已有文件:每条 [文件, 说明, 已经改过的判断, 修改函数]
const edits = [
  ['server/db.js', '积分改记到 Ai4Sex', (s) => s.includes('bridge-credits'), (s) => s.replace(/^(module\.exports = \{[^\n]*addCredits[^\n]*\};)$/m,
    `$1\n// ${MARK} 设置了 AI4SEX_BRIDGE_URL 时,积分改记到 Ai4Sex 的账本(见 bridge-credits.js)\nif (process.env.AI4SEX_BRIDGE_URL) Object.assign(module.exports, require('./bridge-credits')(module.exports));`)],
  ['server/auth.js', '会话 cookie 名可配置', (s) => s.includes('SESSION_COOKIE'), (s) => s
    .replace('function readToken(req) {', `// ${MARK} 嵌入模式用 atsid,避免和 Ai4Sex 的 sid 冲突(本机开发时同一个 localhost)\nconst SESSION_COOKIE = process.env.ATTUNE_SESSION_COOKIE || (process.env.AI4SEX_BRIDGE_URL ? 'atsid' : 'sid');\nfunction readToken(req) {`)
    .replace("/(?:^|;\\s*)sid=([a-f0-9]+)/", "new RegExp('(?:^|;\\\\s*)' + SESSION_COOKIE + '=([a-f0-9]+)')")
    .replace(/module\.exports = \{ /, 'module.exports = { SESSION_COOKIE, ')
    .replace("res.cookie('sid', token,", 'res.cookie(SESSION_COOKIE, token,')], // 新版(v0.8 起)登录 cookie 统一由 setSession 写
  ['server/routes.js', '登录 / 退出用可配置的 cookie 名', (s) => s.includes('SESSION_COOKIE'), (s) => s
    .replace(/const \{([^}]*)\} = require\('\.\/auth'\);/, (m, names) => `const {${names.trimEnd()}, SESSION_COOKIE } = require('./auth');`)
    .replaceAll("res.cookie('sid',", 'res.cookie(SESSION_COOKIE,')
    .replaceAll("res.clearCookie('sid')", 'res.clearCookie(SESSION_COOKIE)')
    .replaceAll("res.clearCookie('sid', ", 'res.clearCookie(SESSION_COOKIE, ')],
  ['server/index.js', '挂上桥接', (s) => s.includes("require('./bridge')"), (s) => s.replace("app.use(express.json({ limit: '2mb' }));",
    `app.use(express.json({ limit: '2mb' }));\nrequire('./bridge').mount(app); // ${MARK} 未设置 AI4SEX_BRIDGE_URL 时不做任何事`)],
  ['server/index.js', '端口优先读 ATTUNE_PORT', (s) => s.includes('ATTUNE_PORT'), (s) => s.replace('const PORT = Number(process.env.PORT) || 3000;',
    `const PORT = Number(process.env.ATTUNE_PORT || process.env.PORT) || 3000; // ${MARK} ATTUNE_PORT 优先`)],
  ['web/src/i18n/dict.js', '合并桥接文案', (s) => s.includes('ai4sex.js'), (s) => s
    .replace(/^(const base = )/m, `import ai4sex from './ai4sex.js'; // ${MARK}\n$1`)
    .replace(/(export const DICT = [^\n]*)( \}\]\)\);)$/m, '$1, ...(ai4sex[k] || {})$2')],
  ['web/src/i18n/load.js', '嵌入时换成子品牌 Ai4Live', (s) => s.includes('ai4live.js'), (s) => s
    .replace(/^(const LOAD = )/m, `import { liveBrand } from './ai4live.js'; // ${MARK}\n$1`)
    .replace('ready[l] = (await LOAD[l]()).default;', 'ready[l] = { ...(await LOAD[l]()).default, ...liveBrand(l) };')],
  ['web/src/main.jsx', '登录页跳转到 Ai4Sex', (s) => s.includes('/api/bridge/info'), (s) => s
    .replace(/^  const \[busy, setBusy\] = React\.useState\(false\);\n(?=[\s\S]{0,1500}?^  const submit = async \(e\) => \{)/m, `  const [busy, setBusy] = React.useState(false);
  // ${MARK} 嵌入 Ai4Sex 时不用知音自己的登录:跳到 Ai4Sex 登录后再回来(?local=1 可用本地管理员登录)
  const [bridged, setBridged] = React.useState(null);
  React.useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (q.get('local') === '1') return setBridged(false);
    fetch('/api/bridge/info').then((r) => (r.ok ? r.json() : null)).then((b) => {
      if (b && b.enabled) location.replace(b.web + '/api/attune/sso?to=' + encodeURIComponent(q.get('next') || '/app'));
      else setBridged(false);
    }).catch(() => setBridged(false));
  }, []);
`)
    .replace(`  return <div className="auth">`, `  if (bridged !== false) return <div className="main muted">{t('ai4sex.redirecting')}</div>;
  return <div className="auth">`)],
  ['web/src/main.jsx', '侧栏按会员等级上锁、去掉充值菜单', (s) => s.includes('const br = me.bridge'), (s) => s
    .replace(`  if (!me) return <Navigate to="/login" replace />;`, `  if (!me) return <Navigate to={'/login?next=' + encodeURIComponent(location.pathname)} replace />;`)
    .replace(/^  const items = admin/m, `  // ${MARK} 充值、钱包在 Ai4Sex;按会员等级显示功能(没解锁的显示🔒,点了去升级)
  const br = me.bridge;
  if (br && !admin && location.pathname === '/app/billing') { window.location.replace(br.wallet); return null; }
  const ANY = ['live', 'widget', 'create', 'director'];
  const NEED = { '/app/characters': ANY, '/app/knowledge': ANY, '/app/rooms': ['live'], '/app/music': ['live'], '/app/director': ['director'], '/app/actors': ['director', 'create'], '/app/sets': ['director', 'create'], '/app/refs': ['director', 'create'], '/app/create': ['create'], '/app/widgets': ['widget'] };
  const locked = (to) => br && !admin && NEED[to] && !NEED[to].some((f) => br.features?.[f]);
  const lockTip = (to) => t('ai4sex.lockedTip', { tier: br?.tier || '-', required: br?.required?.[NEED[to]?.[0]] || '-' });
  let items = admin`)
    .replace(/^(  const logout = async \(\) => \{)[^\n]*$/m, `  if (br) items = items.filter(([to]) => !['/app/billing', '/admin/finance', '/admin/cards'].includes(to));
$1 const r = await post('/auth/logout').catch(() => null); localStorage.removeItem('me_cache'); if (r && r.redirect) { window.location.href = r.redirect; return; } setMe(null); nav('/login'); };`)
    .replace(`      {items.map(([to, icon, key, end]) => <NavLink key={to} to={to} end={end} className={({ isActive }) => 'nav' + (isActive ? ' active' : '')}><Icon name={icon} />{t(key)}</NavLink>)}`,
      `      {items.map(([to, icon, key, end]) => locked(to)
        ? <a key={to} className="nav" style={{ opacity: 0.45 }} href={br.wallet} title={lockTip(to)}><Icon name={icon} />{t(key)} 🔒</a>
        : <NavLink key={to} to={to} end={end} className={({ isActive }) => 'nav' + (isActive ? ' active' : '')}><Icon name={icon} />{t(key)}</NavLink>)}`)
    .replace(`        <InstallNav />`, `        <InstallNav />
        {br && !admin && <a className="nav" href={br.wallet}><Icon name="wallet" />{t('ai4sex.wallet')}</a>}
        {br && <a className="nav" href={br.live}><Icon name="ext" />{t('ai4sex.back')}</a>}`)
    .replace('{me.user.email}</span>', '{br ? me.user.name : me.user.email}</span>')],
  ['web/src/pages/Customer.jsx', '隐藏修改密码、第三方账号绑定', (s) => s.includes("t('ai4sex.managed')"), (s) => s
    .replace(/^    <ChangePassword \/>$/m, `    {me.bridge ? <div className="notice" style={{ maxWidth: 560, marginTop: 18 }}>{t('ai4sex.managed')}</div> : <ChangePassword />}`)
    // 新版(v0.8 起):多了 Google / Apple / Discord 账号绑定
    .replace(/^    <LinkedAccounts ([^\n]*)\/>\n    <ChangePassword ([^\n]*)\/>$/m,
      `    {me.bridge ? <div className="notice" style={{ maxWidth: 560, marginTop: 18 }}>{t('ai4sex.managed')}</div> : <><LinkedAccounts $1/><ChangePassword $2/></>}`)],
  ['web/src/pages/Public.jsx', '观看页登录回跳、充值链接', (s) => s.includes('me.bridge'), (s) => s.replace(
    `{me ? <span>{t('watch.balance', { n: bal ?? me.balance })}</span> : <Link to="/login" style={{ color: '#d9bf8f' }}>{t('watch.loginToGift')}</Link>}`,
    `{me ? <span>{t('watch.balance', { n: bal ?? me.balance })}{me.bridge && <> · <a href={me.bridge.wallet} style={{ color: '#d9bf8f' }}>{t('ai4sex.wallet')}</a></>}</span> : <Link to={'/login?next=' + encodeURIComponent('/live/' + id)} style={{ color: '#d9bf8f' }}>{t('watch.loginToGift')}</Link>}`)],
];
for (const [file, label, already, edit] of edits) {
  const p = path.join(target, file);
  if (!fs.existsSync(p)) { problems.push(`${file}:文件不存在(${label})`); continue; }
  const s = fs.readFileSync(p, 'utf8');
  if (already(s)) { done.push(`已有 ${file}:${label}`); continue; }
  const out = edit(s);
  if (out === s || !already(out)) { problems.push(`${file}:找不到插入位置(${label})`); continue; }
  fs.writeFileSync(p, out);
  done.push(`修改 ${file}:${label}`);
}
// 检查上面多段替换是否每段都生效(找不到的那段会原样留下)
const checks = [
  ['web/src/main.jsx', "t('ai4sex.redirecting')"], ['web/src/main.jsx', 'if (br) items = items.filter'], ['web/src/main.jsx', 'locked(to)'], ['web/src/main.jsx', "t('ai4sex.back')"],
  ['web/src/main.jsx', "'/login?next=' + encodeURIComponent(location.pathname)"], ['web/src/main.jsx', 'br ? me.user.name'],
  ['web/src/i18n/dict.js', '...(ai4sex[k] || {})'], ['web/src/i18n/load.js', '...liveBrand(l)'], ['server/auth.js', "new RegExp('(?:^|;\\\\s*)' + SESSION_COOKIE"], ['server/auth.js', 'module.exports = { SESSION_COOKIE'],
  ['web/src/pages/Customer.jsx', "t('ai4sex.managed')"],
];
// 这些写死的 'sid' 必须全部换掉,否则嵌入模式下知音会话会和 Ai4Sex 的 sid 冲突
const absent = [['server/auth.js', "res.cookie('sid'"], ['server/routes.js', "res.cookie('sid'"], ['server/routes.js', "res.clearCookie('sid'"]];
for (const [file, needle] of absent) {
  const p = path.join(target, file);
  if (fs.existsSync(p) && fs.readFileSync(p, 'utf8').includes(needle)) problems.push(`${file}:还有 ${needle}`);
}
for (const [file, needle] of checks) {
  const p = path.join(target, file);
  if (fs.existsSync(p) && !fs.readFileSync(p, 'utf8').includes(needle)) problems.push(`${file}:缺少 ${needle}`);
}

// 3. package.json 脚本
const pj = path.join(target, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pj, 'utf8'));
pkg.scripts = {
  ...pkg.scripts,
  dev: 'vite build web --logLevel warn && AI4SEX_BRIDGE_URL=${AI4SEX_BRIDGE_URL:-http://localhost:4000} AI4SEX_WEB_URL=${AI4SEX_WEB_URL:-http://localhost:3000} ATTUNE_PORT=${ATTUNE_PORT:-3100} DATA_DIR=${ATTUNE_DATA_DIR:-$(cd ../.. && pwd)/data/attune} node --no-warnings --env-file-if-exists=../../.env --watch server/index.js',
  'dev:standalone': 'node --no-warnings --watch server/index.js',
  'start:ai4sex': 'node --no-warnings server/index.js',
};
fs.writeFileSync(pj, JSON.stringify(pkg, null, 2) + '\n');
done.push('修改 package.json:脚本');

console.log(done.map((d) => '  ✓ ' + d).join('\n'));
if (problems.length) {
  console.error('\n有 ' + problems.length + ' 处没加上,请检查:\n' + problems.map((p) => '  ✗ ' + p).join('\n'));
  process.exit(1);
}
console.log('\n桥接已全部加上:' + target);
