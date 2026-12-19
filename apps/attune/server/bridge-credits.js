// Ai4Sex 桥接:积分。设置了 AI4SEX_BRIDGE_URL 时,db.js 的 balance() / addCredits() 换成这里的实现,
// 所有扣费 / 退费都记到 Ai4Sex 的积分账本(一个用户只有一份余额)。
const { callSync } = require('./bridge-sync');

const BRIDGE = (process.env.AI4SEX_BRIDGE_URL || '').replace(/\/$/, '');
const SECRET = process.env.ATTUNE_BRIDGE_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'dev-attune-bridge-secret');
if (BRIDGE && !SECRET) throw new Error('ATTUNE_BRIDGE_SECRET is required when AI4SEX_BRIDGE_URL is set');
const UNLIMITED = 1e9; // 平台自己的账号(管理员 / 官方主播)不计费

const call = (method, path, body) => callSync(BRIDGE + path, { method, body, headers: { 'content-type': 'application/json', 'x-attune-bridge': SECRET } });

module.exports = function bridgeCredits(dbm) {
  const owner = (attuneUserId) => {
    const u = dbm.get('SELECT role, source FROM users WHERE id=?', attuneUserId);
    if (!u) return { kind: 'none' };
    const m = /^ai4sex:([0-9a-f-]{36})$/.exec(u.source || '');
    if (m) return { kind: 'member', uid: m[1] };
    return u.role === 'admin' ? { kind: 'platform' } : { kind: 'none' };
  };

  // 查询失败一律当作余额 0(宁可暂停服务,也不白送)
  function balance(userId) {
    const o = owner(userId);
    if (o.kind === 'platform') return UNLIMITED;
    if (o.kind !== 'member') return 0;
    const r = call('GET', '/internal/attune/balance/' + o.uid);
    if (r.status !== 200) { console.error('[ai4sex-bridge] balance failed', r.status, r.error || r.data); return 0; }
    return Number(r.data.balance) || 0;
  }

  function addCredits(userId, delta, reason, ref = '', idem = null) {
    const o = owner(userId);
    if (o.kind === 'platform') return true;
    if (o.kind !== 'member') return false;
    // 知音的单价可以有小数(例如 2.5 积分):扣费向上取整,退款按原扣费金额原路退回
    const amount = delta < 0 ? -Math.ceil(-delta - 1e-9) : Math.round(delta);
    const r = call('POST', '/internal/attune/ledger', { userId: o.uid, delta: amount, reason: String(reason).slice(0, 40), ref: String(ref ?? '').slice(0, 200), idem: idem ? String(idem).slice(0, 200) : null });
    if (r.status === 200) {
      // 在知音本地账本也记一笔(只做记录,余额仍以 Ai4Sex 为准):
      // 知音有些地方会查本地账本决定要不要退款(例如生成失败的动作视频),也让知音后台的消耗统计有数据
      if (!r.data.duplicate) {
        try { dbm.run('INSERT INTO ledger(user_id,delta,reason,ref,idem,created_at) VALUES(?,?,?,?,?,?)', userId, amount, String(reason), String(ref ?? ''), idem, dbm.now()); }
        catch (e) { if (!String(e.message).includes('UNIQUE')) console.error('[ai4sex-bridge] local ledger mirror', e.message); }
      }
      return !r.data.duplicate;
    }
    console.error('[ai4sex-bridge] ledger failed', reason, r.status, r.error || r.data);
    // 扣费没成功:请求里直接报"积分不足";直播计时器里不抛错(下一分钟查余额时自动下播)
    if (delta < 0 && reason !== 'live_minute') { const e = new Error(r.status === 402 ? 'insufficient_credits' : 'billing_unavailable'); e.code = r.status === 402 ? 402 : 503; throw e; }
    return false;
  }

  return { balance, addCredits, bridgeOwner: owner };
};
module.exports.enabled = !!BRIDGE;
module.exports.call = call;
module.exports.SECRET = SECRET;
