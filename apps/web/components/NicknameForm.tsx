"use client";
import { useEffect, useState } from "react";
import { useApp } from "@/lib/app";
import { api, ApiError } from "@/lib/api";
import { authErr, authT } from "./authText";

/** 设置公开昵称(直播间和「我的」共用)。全站不能重复 */
export function NicknameForm({ prompt, onSaved }: { prompt?: boolean; onSaved?: () => void }) {
  const { t, locale, me, refresh } = useApp();
  const [nick, setNick] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => { setNick(me?.nickname ?? ""); }, [me?.id, me?.nickname]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      await api("/api/me", { method: "PATCH", body: { nickname: nick } });
      await refresh();
      setSaved(true); setTimeout(() => setSaved(false), 2000);
      onSaved?.();
    } catch (x) { setErr(authErr(locale, x instanceof ApiError ? x.code : "") ?? t("err_generic")); }
    finally { setBusy(false); }
  }

  return (
    <form onSubmit={save} className="space-y-2" data-testid="nickname-form">
      <label className="block text-sm" htmlFor="public-nickname">{prompt ? authT(locale, "nick_prompt") : authT(locale, "nick_label")}</label>
      <div className="flex gap-2">
        <input id="public-nickname" className="input" dir={nick ? "auto" : undefined} value={nick} required minLength={2} maxLength={20} autoComplete="off" placeholder={authT(locale, "nick_ph")}
          onChange={(e) => setNick(e.target.value)} data-testid="nickname" />
        <button className="btn-primary shrink-0" disabled={busy || !nick.trim()} data-testid="nickname-save">{saved ? t("saved") : t("save")}</button>
      </div>
      <p className="text-xs text-white/50">{authT(locale, "nick_hint")}</p>
      {err && <p className="text-xs text-rose-300" role="alert" data-testid="nickname-err">{err}</p>}
    </form>
  );
}
