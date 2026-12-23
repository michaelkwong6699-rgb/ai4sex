"use client";
import { useEffect, useState } from "react";
import { api, errText } from "@/lib/api";
import { PageTitle } from "@/components/Layout";

interface Model { key: string; label: string; usdIn?: number; usdOut?: number; usd?: number; credits?: number }
interface Group { provider: string; models: Model[]; order: string[] }
interface Status { chat: Group; image: Group }
type Kind = keyof Status;

const chatCost = (m: Model) => (m.usdIn || m.usdOut ? `每百万 token:输入 $${m.usdIn},输出 $${m.usdOut}` : "成本以服务商账单为准");
const imageCost = (m: Model) => `成本 $${m.usd} / 张,向用户收 ${m.credits} 积分`;

/** 一组模型:开着的按优先顺序排在前面,关掉的排在后面 */
function ModelList({ kind, group, order, setOrder }: { kind: Kind; group: Group; order: string[]; setOrder: (o: string[]) => void }) {
  const rows = [...order.flatMap((k) => group.models.find((m) => m.key === k) ?? []), ...group.models.filter((m) => !order.includes(m.key))];
  const move = (i: number, d: number) => { const o = [...order]; [o[i], o[i + d]] = [o[i + d]!, o[i]!]; setOrder(o); };
  if (!rows.length) return <p className="rounded bg-amber-50 p-3 text-amber-900">还没接上真实的服务,现在是模拟内容。</p>;
  return (
    <ul className="divide-y divide-gray-100">
      {rows.map((m) => {
        const i = order.indexOf(m.key), on = i >= 0;
        return (
          <li key={m.key} className="flex flex-wrap items-center gap-3 py-2" data-testid={`${kind}-${m.key}`}>
            <label className="flex min-w-0 flex-1 items-center gap-2">
              <input type="checkbox" checked={on} disabled={on && order.length === 1} onChange={() => setOrder(on ? order.filter((k) => k !== m.key) : [...order, m.key])} />
              <span className={on ? "font-medium" : "text-gray-500"}>{m.label}</span>
              <span className="truncate font-mono text-xs text-gray-500">{m.key}</span>
            </label>
            <span className="text-xs text-gray-500">{kind === "chat" ? chatCost(m) : imageCost(m)}</span>
            <span className="w-16 text-xs">{!on ? "已关闭" : i === 0 ? "首选" : `备用 ${i}`}</span>
            <button type="button" className="btn-line" aria-label={`${m.label} 往前排`} disabled={i <= 0} onClick={() => move(i, -1)}>↑</button>
            <button type="button" className="btn-line" aria-label={`${m.label} 往后排`} disabled={!on || i === order.length - 1} onClick={() => move(i, 1)}>↓</button>
          </li>
        );
      })}
    </ul>
  );
}

/** 文字回复和图片用哪些模型、谁先谁后。保存后立即生效 */
export default function AiModels() {
  const [status, setStatus] = useState<Status | null>(null);
  const [order, setOrder] = useState<Record<Kind, string[]>>({ chat: [], image: [] });
  const [msg, setMsg] = useState("");
  const load = () => api<Status>("/ai-models").then((s) => { setStatus(s); setOrder({ chat: s.chat.order, image: s.image.order }); }).catch((e) => setMsg(errText(e)));
  useEffect(() => { void load(); }, []);
  if (!status) return <p>{msg || "加载中…"}</p>;
  const dirty = JSON.stringify(order) !== JSON.stringify({ chat: status.chat.order, image: status.image.order });
  const preset = { chat: status.chat.models.map((m) => m.key), image: status.image.models.map((m) => m.key) };

  async function save() {
    setMsg("");
    try { await api("/settings/ai_models", { method: "PUT", body: { value: order } }); await load(); setMsg("✅ 已保存,立即生效"); } catch (e) { setMsg(errText(e)); }
  }

  return (
    <div className="max-w-4xl space-y-4 text-sm">
      <PageTitle title="AI 模型" sub="从上往下依次使用:首选出错或超时,自动换下一个。内容被拦截时不换。只有超级管理员能保存。"
        right={<span className={dirty ? "text-amber-700" : "text-gray-500"}>{dirty ? "有未保存修改" : "无修改"}</span>} />
      <section className="panel p-4">
        <h2 className="mb-1 font-semibold">💬 文字回复</h2>
        <p className="mb-2 text-xs text-gray-500">用于大众情人聊天、私人伴侣和直播间回复观众。</p>
        <ModelList kind="chat" group={status.chat} order={order.chat} setOrder={(chat) => setOrder({ ...order, chat })} />
      </section>
      <section className="panel p-4">
        <h2 className="mb-1 font-semibold">🖼 图片</h2>
        <p className="mb-2 text-xs text-gray-500">用于聊天照片、角色画布和角色形象图。用户按实际用到的模型付积分。</p>
        <ModelList kind="image" group={status.image} order={order.image} setOrder={(image) => setOrder({ ...order, image })} />
      </section>
      <div className="flex items-center gap-3">
        <button className="btn-dark" disabled={!dirty} onClick={save} data-testid="models-save">保存</button>
        <button type="button" className="btn-line" onClick={() => setOrder(preset)}>恢复预设顺序</button>
        <span role="status">{msg}</span>
      </div>
    </div>
  );
}
