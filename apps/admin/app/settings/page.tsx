"use client";
import { useEffect, useState } from "react";
import { api, errText } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

export default function Settings() {
  const [s, setS] = useState<any>(null);
  const [msg, setMsg] = useState<Record<string, string>>({});
  useEffect(() => { api("/settings").then((r) => setS(r.settings)); }, []);
  if (!s) return null;
  async function save(key: string, value: any) {
    try { await api(`/settings/${key}`, { method: "PUT", body: { value } }); setMsg({ ...msg, [key]: "已保存" }); }
    catch (e) { setMsg({ ...msg, [key]: errText(e) }); }
  }
  const Num = ({ v, on }: { v: number; on: (n: number) => void }) => <input className="field max-w-28" type="number" value={v} onChange={(e) => on(Number(e.target.value))} />;
  return (
    <div className="max-w-3xl space-y-4 text-sm">
      <PageTitle title="系统参数" sub="只有超级管理员可以修改;每次修改都会记录到操作日志" />
      <div className="panel space-y-2 p-4">
        <h2 className="font-semibold">功能价格(积分)</h2>
        <div className="flex gap-6"><label>文字消息 <Num v={s.prices.chat_message} on={(n) => setS({ ...s, prices: { ...s.prices, chat_message: n } })} /></label>
          <span className="text-xs text-gray-500">照片、视频、语音按模型定价,在「<a className="text-sky-700" href="/companion-media">聊天语音 · 照片 · 视频</a>」里改</span></div>
        <button className="btn-dark" onClick={() => save("prices", s.prices)}>保存</button> <span>{msg.prices}</span>
      </div>
      <div className="panel space-y-2 p-4">
        <h2 className="font-semibold">注册赠送(免费额度)</h2>
        <div className="flex gap-6"><label>赠送积分 <Num v={s.signup_bonus.credits} on={(n) => setS({ ...s, signup_bonus: { ...s.signup_bonus, credits: n } })} /></label>
          <label>有效天数 <Num v={s.signup_bonus.validDays} on={(n) => setS({ ...s, signup_bonus: { ...s.signup_bonus, validDays: n } })} /></label></div>
        <button className="btn-dark" onClick={() => save("signup_bonus", s.signup_bonus)}>保存</button> <span>{msg.signup_bonus}</span>
      </div>
      <div className="panel space-y-2 p-4">
        <h2 className="font-semibold">地区屏蔽</h2>
        <p className="text-gray-500">两位国家代码,逗号分隔。屏蔽地区无法访问网站和注册(依据 Cloudflare 国家头)。默认 CN。</p>
        <input className="field" value={s.region.blocked.join(",")} onChange={(e) => setS({ ...s, region: { blocked: e.target.value.toUpperCase().split(",").map((x: string) => x.trim()).filter(Boolean) } })} />
        <button className="btn-dark" onClick={() => save("region", s.region)}>保存</button> <span>{msg.region}</span>
      </div>
      <div className="panel space-y-2 p-4">
        <h2 className="font-semibold">免责声明版本</h2>
        <p className="text-gray-500">修改版本号后,所有用户(网站和 Telegram)下次使用时必须重新勾选 18+ 与同意条款。</p>
        <input className="field max-w-48" value={s.disclaimer_version} onChange={(e) => setS({ ...s, disclaimer_version: e.target.value })} />
        <button className="btn-danger" onClick={() => confirm("确认更新版本?所有用户都需要重新确认。") && save("disclaimer_version", s.disclaimer_version)}>更新版本</button> <span>{msg.disclaimer_version}</span>
      </div>
      <div className="panel space-y-2 p-4">
        <h2 className="font-semibold">支付</h2>
        <div className="flex gap-6"><label>加密货币少付容差(%) <Num v={s.payments.underpay_tolerance_pct} on={(n) => setS({ ...s, payments: { ...s.payments, underpay_tolerance_pct: n } })} /></label>
          <label>积分包赠送有效天数 <Num v={s.payments.package_bonus_valid_days} on={(n) => setS({ ...s, payments: { ...s.payments, package_bonus_valid_days: n } })} /></label></div>
        <button className="btn-dark" onClick={() => save("payments", s.payments)}>保存</button> <span>{msg.payments}</span>
      </div>
    </div>
  );
}
