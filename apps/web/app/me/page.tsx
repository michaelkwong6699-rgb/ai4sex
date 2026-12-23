"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useApp } from "@/lib/app";
import { api } from "@/lib/api";
import { NicknameForm } from "@/components/NicknameForm";
import { VerifyEmail } from "@/components/VerifyEmail";

export default function Me() {
  const { t, me, refresh } = useApp();
  const [nick, setNick] = useState("");
  const [saved, setSaved] = useState(false);
  const [code, setCode] = useState<{ code: string; bot: string | null } | null>(null);
  useEffect(() => { setNick(me?.nicknameForAi ?? ""); }, [me?.id]);
  if (!me) return <div className="text-center"><Link className="btn-primary" href="/login?next=/me">{t("nav_login")}</Link></div>;

  async function save() {
    await api("/api/me", { method: "PATCH", body: { nicknameForAi: nick || null } });
    await refresh(); setSaved(true); setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="mx-auto max-w-lg space-y-6">
      <h1 className="text-2xl font-bold">{t("me_title")}</h1>
      <VerifyEmail />
      <div className="card space-y-3 p-5">
        <div className="text-sm text-white/60">{me.email}</div>
        <NicknameForm />
      </div>
      <div className="card space-y-3 p-5">
        <label className="block text-sm">{t("nickname")}</label>
        <input className="input" value={nick} maxLength={40} onChange={(e) => setNick(e.target.value)} />
        <button className="btn-primary" onClick={save}>{saved ? t("saved") : t("save")}</button>
      </div>
      <div className="card space-y-3 p-5">
        <h2 className="font-semibold">{t("link_tg")}</h2>
        {me.telegramLinked ? <p className="text-sm text-emerald-300">✅ @{me.telegramUsername}</p> : (
          <>
            <p className="text-sm text-white/60">{t("link_tg_desc")}</p>
            {code ? (
              <p className="font-mono text-lg">/link {code.code}{code.bot && <> → <a className="text-rose-300 underline" href={`https://t.me/${code.bot}`} target="_blank">@{code.bot}</a></>}</p>
            ) : <button className="btn-ghost" disabled={me.needsEmailVerify} onClick={async () => setCode(await api("/api/me/link-code", { body: {} }))}>{t("link_get")}</button>}
          </>
        )}
      </div>
    </div>
  );
}
