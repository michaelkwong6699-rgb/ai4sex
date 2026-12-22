import React, { Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate, NavLink, useNavigate, useLocation, Link } from 'react-router-dom';
import './styles.css';
import { I18nProvider, SessionProvider, Toaster, useSession, useT, LangSelect, Icon, post, api, useErr, toast, detectLang } from './lib.jsx';
import { loadLang } from './i18n/load.js';
import { HumanCheck, SocialButtons, useAuthOptions, useOauthNotice, AdminAuth } from './pages/Human.jsx';
import { registerSW, InstallNav, InstallBanner, OfflineBar } from './Pwa.jsx';

registerSW();

// Pages are downloaded when they are opened. After an update an old tab asks for files that no longer exist: reload once to get the new version.
window.addEventListener('vite:preloadError', (e) => {
  const last = Number(sessionStorage.getItem('reloaded_at')) || 0;
  if (!navigator.onLine || Date.now() - last < 30000) return;
  sessionStorage.setItem('reloaded_at', String(Date.now())); e.preventDefault(); location.reload();
});
const page = (load, name) => React.lazy(() => load().then((m) => ({ default: m[name] })));
const CustomerPages = () => import('./pages/Customer.jsx');
const Home = page(CustomerPages, 'Home'); const Characters = page(CustomerPages, 'Characters'); const CharacterEdit = page(CustomerPages, 'CharacterEdit'); const Knowledge = page(CustomerPages, 'Knowledge'); const KnowledgeEdit = page(CustomerPages, 'KnowledgeEdit'); const Rooms = page(CustomerPages, 'Rooms'); const Studio = page(CustomerPages, 'Studio'); const Widgets = page(CustomerPages, 'Widgets'); const Billing = page(CustomerPages, 'Billing'); const Account = page(CustomerPages, 'Account'); const Music = page(CustomerPages, 'Music'); const Create = page(CustomerPages, 'Create');
const AdminPages = () => import('./pages/Admin.jsx');
const AdminHome = page(AdminPages, 'AdminHome'); const Upstreams = page(AdminPages, 'Upstreams'); const Users = page(AdminPages, 'Users'); const Finance = page(AdminPages, 'Finance'); const Announcements = page(AdminPages, 'Announcements'); const Gifts = page(AdminPages, 'Gifts'); const SiteSettings = page(AdminPages, 'SiteSettings'); const Audit = page(AdminPages, 'Audit');
const PublicPages = () => import('./pages/Public.jsx');
const Watch = page(PublicPages, 'Watch'); const CsChat = page(PublicPages, 'CsChat');
const DirectorPages = () => import('./pages/Director.jsx');
const DirectorList = page(DirectorPages, 'DirectorList'); const DirectorProject = page(DirectorPages, 'DirectorProject');
const AdminMorePages = () => import('./pages/AdminMore.jsx');
const Pricing = page(AdminMorePages, 'Pricing'); const Cards = page(AdminMorePages, 'Cards'); const Library = page(AdminMorePages, 'Library');
const AssetsPages = () => import('./pages/Assets.jsx');
const AssetStudio = page(AssetsPages, 'AssetStudio');
const OutputPages = () => import('./pages/Output.jsx');
const StageOutput = page(OutputPages, 'StageOutput');
const RefLibPages = () => import('./pages/RefLib.jsx');
const RefLibPage = page(RefLibPages, 'RefLibPage'); const AdminRefLib = page(RefLibPages, 'AdminRefLib');
const LoraPages = () => import('./pages/Lora.jsx');
const AdminLora = page(LoraPages, 'AdminLora');
const PromptsPages = () => import('./pages/Prompts.jsx');
const AdminPrompts = page(PromptsPages, 'AdminPrompts');
const StoragePages = () => import('./pages/Storage.jsx');
const AdminStorage = page(StoragePages, 'AdminStorage');

class PageError extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidUpdate(prev) { if (this.state.failed && prev.at !== this.props.at) this.setState({ failed: false }); }
  render() { return this.state.failed ? <Oops /> : this.props.children; }
}
function Oops() {
  const { t } = useT();
  return <div className="card col gap-lg" style={{ maxWidth: 460, margin: '40px auto' }}><p>{t('common.pageFailed')}</p><div><button className="btn primary" onClick={() => location.reload()}>{t('common.reload')}</button></div></div>;
}
function Page({ children }) {
  const { t } = useT();
  return <PageError at={useLocation().pathname}><Suspense fallback={<div className="muted" style={{ padding: 24 }}>{t('common.loading')}</div>}>{children}</Suspense></PageError>;
}

function Auth({ mode }) {
  const { t } = useT();
  const { refresh } = useSession();
  const nav = useNavigate();
  const onErr = useErr();
  const [f, setF] = React.useState({ email: '', password: '', name: '', website: '' });
  const [busy, setBusy] = React.useState(false);
  // [Ai4Sex 桥接] 嵌入 Ai4Sex 时不用知音自己的登录:跳到 Ai4Sex 登录后再回来(?local=1 可用本地管理员登录)
  const [bridged, setBridged] = React.useState(null);
  React.useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (q.get('local') === '1') return setBridged(false);
    fetch('/api/bridge/info').then((r) => (r.ok ? r.json() : null)).then((b) => {
      if (b && b.enabled) location.replace(b.web + '/api/attune/sso?to=' + encodeURIComponent(q.get('next') || '/app'));
      else setBridged(false);
    }).catch(() => setBridged(false));
  }, []);
  const opts = useAuthOptions();
  useOauthNotice();
  const [human, setHuman] = React.useState(null);
  const [needHuman, setNeedHuman] = React.useState(false); // login: shown after a few wrong passwords
  const [hk, setHk] = React.useState(0);
  const cm = opts?.captcha?.mode || 'builtin';
  const showHuman = cm !== 'off' && (mode === 'register' || opts?.captcha?.login === 'always' || needHuman);
  const submit = async (e) => {
    e.preventDefault();
    if (showHuman && !human) return toast(t('hc.need'), true);
    setBusy(true);
    try {
      const r = await post('/auth/' + mode, { ...f, human: human || undefined, lang: localStorage.getItem('lang') || 'zh', region: Intl.DateTimeFormat().resolvedOptions().timeZone });
      await refresh(); nav(r.role === 'admin' ? '/admin' : '/app');
    } catch (err) {
      if (err.code === 'human_check_required') { setNeedHuman(true); toast(t('hc.need'), true); } else onErr(err);
      if (showHuman || err.code === 'human_check_required') { setHuman(null); setHk((x) => x + 1); } // each check is single-use
    } finally { setBusy(false); }
  };
  const closed = mode === 'register' && opts && !opts.register_open;
  if (bridged !== false) return <div className="main muted">{t('ai4sex.redirecting')}</div>;
  return <div className="auth">
    <div className="auth-art">
      <div className="brand" style={{ padding: 0 }}><img src="/favicon.svg" alt="" /><div>{t('brand.name')}<small>{t('brand.tagline')}</small></div></div>
      <div style={{ position: 'relative', zIndex: 1 }}>
        <h1>{t('auth.hero')}</h1>
        <div className="feat" style={{ marginTop: 28 }}>{['auth.f1', 'auth.f2', 'auth.f3', 'auth.f4'].map((k) => <div key={k}>— {t(k)}</div>)}</div>
      </div>
      <div className="faint small" style={{ position: 'relative', zIndex: 1 }}>© {t('brand.full')}</div>
    </div>
    <div className="auth-form">
      <form className="box" onSubmit={submit}>
        <div className="row between"><h1>{t(mode === 'login' ? 'auth.login' : 'auth.register')}</h1><LangSelect /></div>
        <p className="muted">{t(mode === 'login' ? 'auth.loginSub' : 'auth.registerSub')}</p>
        {mode === 'register' && <div className="field"><label>{t('auth.name')}</label><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>}
        <div className="field"><label>{t('auth.email')}</label><input className="input" type="email" required autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
        <div className="field"><label>{t('auth.password')}</label><input className="input" type="password" required minLength={8} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          {mode === 'register' && <div className="hint">{t('auth.pwHint')}</div>}</div>
        <input className="hp" tabIndex={-1} autoComplete="off" aria-hidden="true" name="website" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} />
        {showHuman && <HumanCheck mode={cm} siteKey={opts?.captcha?.site_key} onChange={setHuman} resetKey={hk} />}
        {closed && <div className="notice warn small">{t('err.register_closed')}</div>}
        <button className="btn primary lg" disabled={busy || closed}>{t(mode === 'login' ? 'auth.login' : 'auth.createAccount')}</button>
        {!closed && <SocialButtons providers={opts?.providers} />}
        <p className="muted small" style={{ textAlign: 'center' }}>
          {mode === 'login' ? <>{t('auth.noAccount')} <Link to="/register" style={{ color: 'var(--ink)', fontWeight: 600 }}>{t('auth.register')}</Link></>
            : <>{t('auth.haveAccount')} <Link to="/login" style={{ color: 'var(--ink)', fontWeight: 600 }}>{t('auth.login')}</Link></>}
        </p>
      </form>
    </div>
  </div>;
}

function Shell({ admin, children }) {
  const { t } = useT();
  const { me, setMe } = useSession();
  const nav = useNavigate();
  if (me === undefined) return <div className="main muted"><OfflineBar />{t('common.loading')}</div>;
  if (!me) return <Navigate to={'/login?next=' + encodeURIComponent(location.pathname)} replace />;
  if (admin && me.user.role !== 'admin') return <Navigate to="/app" replace />;
  // [Ai4Sex 桥接] 充值、钱包在 Ai4Sex;按会员等级显示功能(没解锁的显示🔒,点了去升级)
  const br = me.bridge;
  if (br && !admin && location.pathname === '/app/billing') { window.location.replace(br.wallet); return null; }
  const ANY = ['live', 'widget', 'create', 'director'];
  const NEED = { '/app/characters': ANY, '/app/knowledge': ANY, '/app/rooms': ['live'], '/app/music': ['live'], '/app/director': ['director'], '/app/actors': ['director', 'create'], '/app/sets': ['director', 'create'], '/app/refs': ['director', 'create'], '/app/create': ['create'], '/app/widgets': ['widget'] };
  const locked = (to) => br && !admin && NEED[to] && !NEED[to].some((f) => br.features?.[f]);
  const lockTip = (to) => t('ai4sex.lockedTip', { tier: br?.tier || '-', required: br?.required?.[NEED[to]?.[0]] || '-' });
  let items = admin
    ? [['/admin', 'chart', 'adm.nav.overview', true], ['/admin/upstreams', 'plug', 'adm.nav.upstreams'], ['/admin/users', 'users', 'adm.nav.users'], ['/admin/finance', 'money', 'adm.nav.finance'], ['/admin/cards', 'card', 'adm.nav.cards'], ['/admin/pricing', 'tag', 'adm.nav.pricing'], ['/admin/library', 'grid', 'adm.nav.library'], ['/admin/refs', 'grid', 'adm.nav.refs'], ['/admin/lora', 'spark', 'adm.nav.lora'], ['/admin/prompts', 'spark', 'adm.nav.prompts'], ['/admin/storage', 'disk', 'adm.nav.storage'], ['/admin/auth', 'shield', 'adm.nav.auth'],
      ['/admin/announcements', 'bell', 'adm.nav.announcements'], ['/admin/gifts', 'gift', 'adm.nav.gifts'], ['/admin/settings', 'gear', 'adm.nav.settings'], ['/admin/audit', 'shield', 'adm.nav.audit']]
    : [['/app', 'home', 'nav.home', true], ['/app/characters', 'user', 'nav.characters'], ['/app/knowledge', 'book', 'nav.knowledge'], ['/app/rooms', 'live', 'nav.rooms'], ['/app/director', 'film', 'nav.director'], ['/app/actors', 'actor', 'nav.actors'], ['/app/sets', 'set', 'nav.sets'], ['/app/refs', 'grid', 'nav.refs'], ['/app/create', 'spark', 'nav.create'], ['/app/music', 'music', 'nav.music'],
      ['/app/widgets', 'chat', 'nav.widgets'], ['/app/billing', 'wallet', 'nav.billing'], ['/app/account', 'gear', 'nav.account']];
  if (br) items = items.filter(([to]) => !['/app/billing', '/admin/finance', '/admin/cards'].includes(to));
  const logout = async () => { const r = await post('/auth/logout').catch(() => null); localStorage.removeItem('me_cache'); if (r && r.redirect) { window.location.href = r.redirect; return; } setMe(null); nav('/login'); };
  return <div className="shell">
    <aside className="side">
      <div className="brand"><img src="/favicon.svg" alt="" /><div>{me.site_name || t('brand.name')}<small>{admin ? t('adm.console') : t('nav.studio')}</small></div></div>
      {items.map(([to, icon, key, end]) => locked(to)
        ? <a key={to} className="nav" style={{ opacity: 0.45 }} href={br.wallet} title={lockTip(to)}><Icon name={icon} />{t(key)} 🔒</a>
        : <NavLink key={to} to={to} end={end} className={({ isActive }) => 'nav' + (isActive ? ' active' : '')}><Icon name={icon} />{t(key)}</NavLink>)}
      <div className="side-foot">
        <InstallNav />
        {br && !admin && <a className="nav" href={br.wallet}><Icon name="wallet" />{t('ai4sex.wallet')}</a>}
        {br && <a className="nav" href={br.live}><Icon name="ext" />{t('ai4sex.back')}</a>}
        {me.user.role === 'admin' && <NavLink className="nav" to={admin ? '/app' : '/admin'}><Icon name="ext" />{t(admin ? 'nav.toStudio' : 'nav.toAdmin')}</NavLink>}
        <div className="row between" style={{ padding: '0 6px' }}><span className="small muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{br ? me.user.name : me.user.email}</span></div>
        <div className="row" style={{ padding: '0 6px' }}><LangSelect /><button className="btn ghost sm" onClick={logout} title={t('nav.logout')}><Icon name="logout" size={16} /></button></div>
      </div>
    </aside>
    <main className="main"><OfflineBar /><InstallBanner /><Page>{children}</Page></main>
  </div>;
}

function Root() {
  const { me } = useSession();
  if (me === undefined) return null;
  return <Navigate to={me ? (me.user.role === 'admin' ? '/admin' : '/app') : '/login'} replace />;
}

function App() {
  return <Routes>
    <Route path="/" element={<Root />} />
    <Route path="/login" element={<Auth mode="login" />} />
    <Route path="/register" element={<Auth mode="register" />} />
    <Route path="/live/:id" element={<Page><Watch /></Page>} />
    <Route path="/stage/:id" element={<Page><StageOutput /></Page>} />
    <Route path="/cs/:id" element={<Page><CsChat /></Page>} />
    <Route path="/app" element={<Shell><Home /></Shell>} />
    <Route path="/app/characters" element={<Shell><Characters /></Shell>} />
    <Route path="/app/characters/:id" element={<Shell><CharacterEdit /></Shell>} />
    <Route path="/app/knowledge" element={<Shell><Knowledge /></Shell>} />
    <Route path="/app/knowledge/:id" element={<Shell><KnowledgeEdit /></Shell>} />
    <Route path="/app/rooms" element={<Shell><Rooms /></Shell>} />
    <Route path="/app/rooms/:id" element={<Shell><Studio /></Shell>} />
    <Route path="/app/widgets" element={<Shell><Widgets /></Shell>} />
    <Route path="/app/director" element={<Shell><DirectorList /></Shell>} />
    <Route path="/app/actors" element={<Shell><AssetStudio kind="actor" /></Shell>} />
    <Route path="/app/sets" element={<Shell><AssetStudio kind="set" /></Shell>} />
    <Route path="/app/director/:id" element={<Shell><DirectorProject /></Shell>} />
    <Route path="/admin/cards" element={<Shell admin><Cards /></Shell>} />
    <Route path="/admin/pricing" element={<Shell admin><Pricing /></Shell>} />
    <Route path="/admin/library" element={<Shell admin><Library /></Shell>} />
    <Route path="/admin/refs" element={<Shell admin><AdminRefLib /></Shell>} />
    <Route path="/admin/lora" element={<Shell admin><AdminLora /></Shell>} />
    <Route path="/admin/prompts" element={<Shell admin><AdminPrompts /></Shell>} />
    <Route path="/admin/storage" element={<Shell admin><AdminStorage /></Shell>} />
    <Route path="/admin/auth" element={<Shell admin><AdminAuth /></Shell>} />
    <Route path="/app/refs" element={<Shell><RefLibPage /></Shell>} />
    <Route path="/app/create" element={<Shell><Create /></Shell>} />
    <Route path="/app/music" element={<Shell><Music /></Shell>} />
    <Route path="/app/billing" element={<Shell><Billing /></Shell>} />
    <Route path="/app/account" element={<Shell><Account /></Shell>} />
    <Route path="/admin" element={<Shell admin><AdminHome /></Shell>} />
    <Route path="/admin/upstreams" element={<Shell admin><Upstreams /></Shell>} />
    <Route path="/admin/users" element={<Shell admin><Users /></Shell>} />
    <Route path="/admin/finance" element={<Shell admin><Finance /></Shell>} />
    <Route path="/admin/announcements" element={<Shell admin><Announcements /></Shell>} />
    <Route path="/admin/gifts" element={<Shell admin><Gifts /></Shell>} />
    <Route path="/admin/settings" element={<Shell admin><SiteSettings /></Shell>} />
    <Route path="/admin/audit" element={<Shell admin><Audit /></Shell>} />
    <Route path="*" element={<Root />} />
  </Routes>;
}

loadLang(detectLang()).then(() => createRoot(document.getElementById('root')).render(
  <I18nProvider><SessionProvider><BrowserRouter><App /><Toaster /></BrowserRouter></SessionProvider></I18nProvider>
));
