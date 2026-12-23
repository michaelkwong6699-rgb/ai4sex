"use client";
import { useEffect, useState } from "react";
import { api, errText } from "@/lib/api";
import { PageTitle } from "@/components/Layout";
import { AttuneLink } from "@/components/AttuneLink";

const FEATURES: [string, string, string][] = [
  ["live", "数字人直播间", "数字人、知识库、动作库、直播间、点歌、实时互动"],
  ["create", "AI 创作", "图生视频、口播视频、姿势参考"],
  ["director", "导演台(短剧)", "小说 → 剧本 → 分镜 → 成片 → 自动剪辑"],
  ["output", "推流到其他平台", "直播输出窗口(OBS / 抖音 / TikTok)、弹幕回传"],
  ["widget", "网站客服挂件", "会员把数字人放到自己的网站当客服"],
];
const TIER_ZH: Record<string, string> = { off: "关闭", free: "免费", standard: "标准", silver: "白银", gold: "黄金", diamond: "钻石" };

export default function AttuneEmbed() {
  const [s, setS] = useState<any>(null);
  const [tiers, setTiers] = useState<string[]>([]);
  const [st, setSt] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const loadStatus = () => api("/attune/embed-status").then(setSt).catch(() => setSt(null));
  useEffect(() => {
    api("/settings").then((r) => { setS(r.settings.attune_embed); setTiers(r.settings.canvas.tiers.map((t: any) => t.key)); });
    loadStatus();
  }, []);
  if (!s) return null;
  async function save() {
    setMsg("");
    try { await api("/settings/attune_embed", { method: "PUT", body: { value: s } }); setMsg("✅ 已保存"); loadStatus(); } catch (e) { setMsg(errText(e)); }
  }
  return (
    <div className="max-w-4xl space-y-4 text-sm">
      <PageTitle title="完整知音(嵌入版)" sub="完整的知音系统作为独立服务运行,和本站共用账号、积分和会员等级。会员在「直播」和「我的主播」里进入知音工作台。" />

      <div className="panel flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <div className="font-semibold">知音服务状态:{st ? (st.online ? <span className="text-emerald-700">● 在线</span> : <span className="text-rose-700">● 连不上</span>) : "…"}</div>
          {st && <div className="text-xs text-gray-500">浏览器访问地址 {st.publicUrl} · 内部地址 {st.internalUrl} · 正在直播 {st.liveRooms} 间</div>}
        </div>
        <div className="flex gap-2">
          <button className="btn-line" onClick={loadStatus}>刷新</button>
          <a className="btn-dark" href="/admin-api/attune/sso?to=/admin" target="_blank" rel="noreferrer" data-testid="ae-admin-open">打开知音管理后台 ↗</a>
        </div>
      </div>
      <div className="panel p-4 text-xs leading-relaxed text-gray-600">
        在知音管理后台里管理:上游服务(大模型、语音、视频、口播、图像、配乐的 API Key)、价格与模型(AI 创作、导演台、动作生成、客服消息等每项消耗多少积分)、礼物、公告、系统设置。
        充值、积分余额、会员等级、开播价格($ / 小时、计费单位)、打赏抽成和 coin 提现仍以本站为准:「Attune 设置」「积分规则中心」「提现审核」。知音里的充值卡和加密货币充值在嵌入模式下自动关闭。
      </div>

      <AttuneLink onChange={loadStatus} />

      <div className="panel space-y-3 p-4">
        <h2 className="font-semibold">使用哪个版本</h2>
        <label className="flex items-center gap-2"><input type="radio" checked={s.engine === "embedded"} onChange={() => setS({ ...s, engine: "embedded" })} />完整知音(推荐):直播、AI 创作、导演台、推流、网站客服</label>
        <label className="flex items-center gap-2"><input type="radio" checked={s.engine === "builtin"} onChange={() => setS({ ...s, engine: "builtin" })} />本站内置简化版:循环口播 + 互动 + 语音 / 口型视频(知音服务不可用时的备用)</label>
        <label className="block max-w-md">会员在浏览器里打开的知音地址(一般留空,和上面「连接设置」里的地址一样;另有域名时再填)<input className="field" placeholder="https://live.你的域名" value={s.publicUrl} onChange={(e) => setS({ ...s, publicUrl: e.target.value.trim() })} /></label>
      </div>

      <div className="panel space-y-2 p-4">
        <h2 className="font-semibold">各功能开放给哪些会员</h2>
        <p className="text-xs text-gray-500">选最低等级,该等级及以上都能用;选「关闭」则所有会员都不能用。会员升级后最多 30 秒生效。主播数量上限沿用「Attune 设置」里的默认数量和单个用户的调整。</p>
        <table className="w-full"><tbody>{FEATURES.map(([k, name, desc]) => (
          <tr key={k}>
            <td className="td w-48 font-medium">{name}</td>
            <td className="td text-xs text-gray-500">{desc}</td>
            <td className="td w-40"><select className="field" value={s.features[k]} onChange={(e) => setS({ ...s, features: { ...s.features, [k]: e.target.value } })} data-testid={`ae-tier-${k}`}>
              {["off", ...tiers].map((t) => <option key={t} value={t}>{TIER_ZH[t] ?? t}{t !== "off" ? " 及以上" : ""}</option>)}</select></td>
          </tr>
        ))}</tbody></table>
      </div>

      <div className="panel space-y-2 p-4">
        <h2 className="font-semibold">扣费确认</h2>
        <label className="block w-72">知音的扣费先预扣,超过几小时自动确认<input className="field" type="number" min={0.5} step={0.5} value={s.autoConfirmHours} onChange={(e) => setS({ ...s, autoConfirmHours: Number(e.target.value) })} /></label>
        <p className="text-xs text-gray-500">视频、口播、导演台任务失败时会原路退回积分;确认之后再失败也会退回。开播费和打赏是即时确认的。</p>
      </div>

      <div className="sticky bottom-0 flex items-center gap-3 border-t border-gray-200 bg-[#f6f7f9] py-3"><button className="btn-dark" onClick={save} data-testid="ae-save">保存</button><span>{msg}</span></div>
    </div>
  );
}
