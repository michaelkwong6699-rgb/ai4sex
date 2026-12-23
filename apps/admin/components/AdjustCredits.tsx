"use client";
import { useState } from "react";
import { ApiError, api, errText, rid } from "@/lib/api";

type Bucket = "purchased" | "reward";
const BUCKET_CN: Record<Bucket, string> = { purchased: "购买积分", reward: "赠送积分" };

/** 人工加 / 扣积分。加还是扣用按钮选,数量只填正数,不靠负号区分 */
export function AdjustCredits({ userId, balance, onDone }: { userId: string; balance: Record<Bucket, number>; onDone: () => void }) {
  const [add, setAdd] = useState(true);
  const [amount, setAmount] = useState("");
  const [bucket, setBucket] = useState<Bucket>("reward");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const n = Number(amount);
  const valid = Number.isInteger(n) && n > 0;
  const tooMuch = !add && valid && n > balance[bucket];
  const action = `${add ? "增加" : "扣减"}${valid ? ` ${n} ` : ""}${BUCKET_CN[bucket]}`;

  async function submit() {
    if (!confirm(`确认给该用户${action}?`)) return;
    setBusy(true); setMsg(null);
    try {
      await api(`/users/${userId}/credits`, { body: { delta: add ? n : -n, bucket, reason: reason.trim(), requestId: rid() } });
      setAmount(""); setReason(""); setMsg({ ok: true, text: `✅ 已${action}` }); onDone();
    } catch (e) {
      const left = e instanceof ApiError && e.code === "LEDGER_NEGATIVE_BALANCE" ? `,现在只有 ${e.data.available}` : "";
      setMsg({ ok: false, text: errText(e) + left });
    } finally { setBusy(false); }
  }

  return (
    <div className="panel space-y-2 p-4 text-sm" data-testid="adjust-credits">
      <h2 className="font-semibold">人工加 / 扣积分(写入操作日志)</h2>
      <div className="flex gap-2" role="group" aria-label="增加还是扣减">
        {[true, false].map((v) => <button key={String(v)} type="button" aria-pressed={add === v} className={add === v ? "btn-dark" : "btn-line"} onClick={() => { setAdd(v); setMsg(null); }}>{v ? "+ 增加" : "− 扣减"}</button>)}
      </div>
      <div className="flex gap-2">
        <input className="field" type="number" min={1} step={1} aria-label="积分数量" placeholder="数量,如 500" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <select className="field" aria-label="积分类型" value={bucket} onChange={(e) => setBucket(e.target.value as Bucket)}>
          <option value="reward">赠送积分(会过期)</option><option value="purchased">购买积分(不过期)</option>
        </select>
      </div>
      <input className="field" aria-label="原因" placeholder="原因(必填,至少 2 个字),如:测试赠金" value={reason} onChange={(e) => setReason(e.target.value)} />
      {tooMuch && <p className="text-amber-700">该用户只有 {balance[bucket]} {BUCKET_CN[bucket]},不能扣这么多。</p>}
      <button className="btn-dark" disabled={busy || !valid || tooMuch || reason.trim().length < 2} onClick={submit}>{action}</button>
      {msg && <p role="status" className={msg.ok ? "" : "text-rose-600"}>{msg.text}</p>}
    </div>
  );
}
