"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, errText } from "@/lib/api";
import { PageTitle } from "@/components/Layout";
import { I18nFields } from "@/components/I18nFields";

export default function Telegram() {
  const [s, setS] = useState<any>(null);
  const [bot, setBot] = useState<string | null>(null);
  const [users, setUsers] = useState<number>(0);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    api("/settings").then((r) => { setS(r.settings.telegram); setBot(r.telegramBot); });
    api("/dashboard").then((d) => setUsers(d.channels.find((c: any) => c.source === "telegram")?.users ?? 0));
  }, []);
  if (!s) return null;
  async function save() {
    try { await api("/settings/telegram", { method: "PUT", body: { value: { ...s, broadcast_per_second: Number(s.broadcast_per_second), maxMessagesPerMinute: Number(s.maxMessagesPerMinute ?? 0), supportContact: String(s.supportContact ?? "").trim() } } }); setMsg("已保存"); }
    catch (e) { setMsg(errText(e)); }
  }
  return (
    <div className="max-w-3xl space-y-4">
      <PageTitle title="Telegram Bot" sub="Bot 与独立站共用账号、积分钱包、角色和公告;在这里管理 Bot 的开关与欢迎语" />
      <div className="panel grid grid-cols-3 gap-4 p-4 text-sm">
        <div><div className="text-gray-500">Bot</div><div className="text-lg font-semibold">{bot ? <a className="text-sky-700" href={`https://t.me/${bot}`} target="_blank">@{bot}</a> : <span className="text-amber-600">未连接</span>}</div></div>
        <div><div className="text-gray-500">Telegram 用户</div><div className="text-lg font-semibold">{users}</div></div>
        <div><div className="text-gray-500">收款方式</div><div className="text-lg font-semibold">Telegram Stars ⭐</div></div>
      </div>
      {!bot && <div className="panel bg-amber-50 p-4 text-sm">尚未设置 Bot token。在服务器 <code>.env</code> 里填写 <code>TELEGRAM_BOT_TOKEN</code>(从 @BotFather 获取)后重启 API 即可连接。</div>}
      <div className="panel space-y-3 p-4 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> 开启 Bot(关闭后 Bot 对所有消息回复"维护中")</label>
        <I18nFields label="/start 欢迎语" value={s.welcome} onChange={(v) => setS({ ...s, welcome: v })} multiline />
        <label className="block">公告推送速度(条/秒,Telegram 上限约 30)<input className="field max-w-32" value={s.broadcast_per_second} onChange={(e) => setS({ ...s, broadcast_per_second: e.target.value })} /></label>
        <label className="block">客服联系方式(/support、/paysupport 显示,例如 @ai4sex_support 或 support@xxx.com;留空则显示网站条款页)<input className="field" value={s.supportContact ?? ""} onChange={(e) => setS({ ...s, supportContact: e.target.value })} /></label>
        <label className="block">防刷屏:每个用户每分钟最多发几条(0 = 不限)<input className="field max-w-32" value={s.maxMessagesPerMinute ?? 20} onChange={(e) => setS({ ...s, maxMessagesPerMinute: e.target.value })} /></label>
        <div className="text-xs text-gray-500">Bot 发出的消息一律禁止转发/保存(protect_content)。推广链接格式:<code>https://t.me/{bot ?? "你的bot"}?start=ref_推广码</code>,新用户通过它进入会自动记到推广人名下。</div>
        <button className="btn-dark" onClick={save}>保存</button> {msg && <span className="ms-2">{msg}</span>}
      </div>
      <div className="panel p-4 text-sm text-gray-600">
        向 Telegram 用户发通知:到 <Link className="text-sky-700" href="/announcements">公告管理</Link> 新建公告,勾选"Telegram 推送"。按用户语言发送对应文案,每条公告只推送一次。<br />
        Stars 价格在 <Link className="text-sky-700" href="/packages">积分包</Link> 里设置;Telegram 订单在 <Link className="text-sky-700" href="/orders">订单</Link> 里按"Telegram Stars"筛选。
      </div>
    </div>
  );
}
