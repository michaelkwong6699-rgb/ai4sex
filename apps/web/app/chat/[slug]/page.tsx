"use client";
import Link from "next/link";
import { use, useEffect, useRef, useState } from "react";
import { memLeft, memT, type Intimacy, type Memory } from "@/components/memoryText";
import { useApp } from "@/lib/app";
import { authT } from "@/components/authText";
import { api, ApiError, rid } from "@/lib/api";

interface Msg {
  id: string; role: "user" | "assistant"; kind: "text" | "image" | "voice" | "video"; content: string; mediaUrl?: string | null; pending?: boolean;
  status?: string; audioUrl?: string | null; model?: string | null; seconds?: number | null; lang?: string | null; unintelligible?: boolean; voiceFailed?: boolean;
}
interface Char { id: string; slug: string; name: string; avatarUrl: string; tagline: string; greeting: string; age?: number | null }
interface Media {
  chatPrice: number;
  voice: { enabled: boolean; inputCredits: number; replyCredits: number; maxInputSeconds: number; languages: string[] };
  imageModels: { key: string; label: string; credits: number }[];
  imageFallback?: boolean;
  videoModels: { key: string; label: string; creditsPerSec: number; maxSeconds: number }[];
  durations: number[];
  tier: { key: string; label: string; maxSeconds: number; next: { label: string; maxSeconds: number } | null };
  voiceReply: boolean;
  comingSoon?: { photo: boolean; video: boolean; voice: boolean };
}
type Panel = null | "photo" | "video";

export default function ChatPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { t, me, setBalance, locale, config } = useApp();
  const [char, setChar] = useState<Char | null>(null);
  const [memory, setMemory] = useState<Memory | null>(null);
  const [justReset, setJustReset] = useState(false);
  const [levelUp, setLevelUp] = useState<{ emoji: string; name: string } | null>(null);
  const [, setTick] = useState(0);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [media, setMedia] = useState<Media | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [notice, setNotice] = useState<{ kind: "credits" | "error" | "verify"; text: string } | null>(null);
  const [photoModel, setPhotoModel] = useState("");
  const [videoModel, setVideoModel] = useState("");
  const [seconds, setSeconds] = useState(5);
  const [extra, setExtra] = useState("");
  const [rec, setRec] = useState<{ start: number; elapsed: number } | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const autoplay = useRef<string | null>(null);

  useEffect(() => {
    if (!me) return;
    api<{ character: Char; messages: Msg[]; media: Media; memory: Memory }>(`/api/chat/${slug}`).then((r) => {
      setChar(r.character); setMsgs(r.messages); setMedia(r.media); setMemory(r.memory);
      setPhotoModel(r.media.imageModels[0]?.key ?? ""); setVideoModel(r.media.videoModels[0]?.key ?? "");
    }).catch(() => {});
  }, [slug, me?.id]);
  useEffect(() => { const el = box.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); }, [msgs.length, busy]);
  useEffect(() => { const id = setInterval(() => setTick((x) => x + 1), 60_000); return () => clearInterval(id); }, []); // 倒计时每分钟刷新
  /** 每次互动后服务器返回最新记忆;刚好过期清零时,把屏幕上的旧聊天也清掉 */
  const afterInteract = (r: { memory?: Memory; memoryReset?: boolean; intimacyUp?: { emoji: string; name: string } | null }, keep: (m: Msg[]) => Msg[]) => {
    if (r.memory) setMemory(r.memory);
    if (r.intimacyUp) { setLevelUp(r.intimacyUp); setTimeout(() => setLevelUp(null), 8000); }
    if (r.memoryReset) { setJustReset(true); setMsgs((m) => keep(m)); }
  };

  // 生成中的视频:每 4 秒查一次,好了就换成视频
  const pendingIds = msgs.filter((m) => m.kind === "video" && m.status === "pending").map((m) => m.id).join(",");
  useEffect(() => {
    if (!pendingIds) return;
    const timer = setInterval(async () => {
      for (const id of pendingIds.split(",")) {
        try {
          const r = await api<{ message: Msg; balance: any }>(`/api/chat/messages/${id}`);
          if (r.message.status !== "pending") { setMsgs((m) => m.map((x) => (x.id === id ? r.message : x))); setBalance(r.balance); }
        } catch { /* 下次再查 */ }
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [pendingIds]);

  // 录音计时,到上限自动停止
  useEffect(() => {
    if (!rec) return;
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - rec.start) / 1000);
      setRec((r) => (r ? { ...r, elapsed } : r));
      if (media && elapsed >= media.voice.maxInputSeconds) stopRecording();
    }, 250);
    return () => clearInterval(timer);
  }, [rec?.start]);

  if (!me) return (
    <div className="card mx-auto mt-10 max-w-sm p-6 text-center">
      <p className="mb-4">{t("login_to_chat")}</p>
      <Link className="btn-primary" href={`/login?next=/chat/${slug}`}>{t("nav_login")}</Link>
    </div>
  );

  function onError(e: unknown) {
    const code = e instanceof ApiError ? e.code : "";
    const data = e instanceof ApiError ? e.data : {};
    const bonus = config?.signupBonus.credits ?? 0;
    if (code === "INSUFFICIENT_CREDITS" && me?.needsEmailVerify && bonus > 0) setNotice({ kind: "verify", text: authT(locale, "verify_bonus", { n: bonus }) }); // 新用户还没领注册积分:先领,不用急着充值
    else if (code === "INSUFFICIENT_CREDITS") setNotice({ kind: "credits", text: t("no_credits") });
    else if (code === "CONTENT_BLOCKED") setNotice({ kind: "error", text: t("err_blocked") });
    else if (code === "COMING_SOON") setNotice({ kind: "error", text: t("coming_soon") });
    else if (code.startsWith("UPSTREAM")) setNotice({ kind: "error", text: t("err_refunded") });
    else if (code === "DURATION_LOCKED") setNotice({ kind: "credits", text: t("vd_upgrade", { sec: seconds, tier: data?.next?.label ?? "" }) });
    else if (code === "VOICE_TOO_LONG") setNotice({ kind: "error", text: t("err_voice_long", { n: media?.voice.maxInputSeconds ?? 60 }) });
    else setNotice({ kind: "error", text: t("err_generic") });
  }
  const play = (url?: string | null) => { if (url) autoplay.current = url; };

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setText(""); setBusy(true); setNotice(null);
    const tmp: Msg = { id: `tmp-${Date.now()}`, role: "user", kind: "text", content: body, pending: true };
    setMsgs((m) => [...m, tmp]);
    try {
      const r = await api<{ message: Msg; balance: any; memory: Memory; memoryReset: boolean }>(`/api/chat/${slug}/messages`, { body: { text: body, requestId: rid() } });
      play(r.message.audioUrl);
      setMsgs((m) => [...m.map((x) => (x.id === tmp.id ? { ...x, pending: false } : x)), r.message]);
      afterInteract(r, (m) => m.slice(-2));
      setBalance(r.balance);
    } catch (err) {
      setMsgs((m) => m.filter((x) => x.id !== tmp.id));
      setText(body);
      onError(err);
    } finally { setBusy(false); }
  }

  async function toggleVoiceReply() {
    if (!media) return;
    const on = !media.voiceReply;
    setMedia({ ...media, voiceReply: on });
    await api("/api/me/voice-reply", { body: { on } }).catch(() => setMedia({ ...media, voiceReply: !on }));
  }

  async function startRecording() {
    setNotice(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunks.current = [];
      mr.ondataavailable = (ev) => { if (ev.data.size) chunks.current.push(ev.data); };
      mr.onstop = () => { stream.getTracks().forEach((tr) => tr.stop()); void sendVoice(new Blob(chunks.current, { type: mr.mimeType || "audio/webm" })); };
      recorder.current = mr;
      mr.start();
      setRec({ start: Date.now(), elapsed: 0 });
    } catch { setNotice({ kind: "error", text: t("mic_denied") }); }
  }
  function stopRecording() {
    const mr = recorder.current;
    recorder.current = null;
    setRec(null);
    if (mr && mr.state !== "inactive") mr.stop();
  }
  async function sendVoice(blob: Blob) {
    if (blob.size < 200) return;
    setBusy(true);
    const localUrl = URL.createObjectURL(blob);
    const tmp: Msg = { id: `tmp-${Date.now()}`, role: "user", kind: "voice", content: "", mediaUrl: localUrl, pending: true };
    setMsgs((m) => [...m, tmp]);
    try {
      const audio = await new Promise<string>((ok, bad) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result)); fr.onerror = bad; fr.readAsDataURL(blob); });
      const r = await api<{ userMessage: Msg; message: Msg; balance: any; memory: Memory; memoryReset: boolean }>(`/api/chat/${slug}/voice`, { body: { audio, requestId: rid() } });
      play(r.message.audioUrl);
      setMsgs((m) => [...m.filter((x) => x.id !== tmp.id), r.userMessage, r.message]);
      afterInteract(r, (m) => m.slice(-2));
      setBalance(r.balance);
    } catch (err) {
      setMsgs((m) => m.filter((x) => x.id !== tmp.id));
      onError(err);
    } finally { setBusy(false); }
  }

  async function photo() {
    if (busy) return;
    setBusy(true); setNotice(null); setPanel(null);
    try {
      const r = await api<{ message: Msg; balance: any; memory: Memory; memoryReset: boolean }>(`/api/chat/${slug}/photo`, { body: { requestId: rid(), model: photoModel, prompt: extra.trim() || undefined } });
      setMsgs((m) => [...m, r.message]);
      afterInteract(r, (m) => m.slice(-1));
      setBalance(r.balance); setExtra("");
    } catch (err) { onError(err); } finally { setBusy(false); }
  }

  async function video() {
    if (busy) return;
    setBusy(true); setNotice(null);
    try {
      const r = await api<{ message: Msg; balance: any; memory: Memory; memoryReset: boolean }>(`/api/chat/${slug}/video`, { body: { requestId: rid(), model: videoModel, seconds, prompt: extra.trim() || undefined } });
      setMsgs((m) => [...m, r.message]);
      afterInteract(r, (m) => m.slice(-1));
      setBalance(r.balance); setExtra(""); setPanel(null);
    } catch (err) { onError(err); } finally { setBusy(false); }
  }

  const vm = media?.videoModels.find((m) => m.key === videoModel);
  const pm = media?.imageModels.find((m) => m.key === photoModel);
  const minPhoto = media?.imageModels.length ? Math.min(...media.imageModels.map((m) => m.credits)) : 0;

  return (
    <div className="mx-auto flex h-[calc(100dvh-13rem)] max-w-3xl flex-col sm:h-[calc(100dvh-11rem)]">
      <div className="mb-3 flex items-center gap-3">
        {char?.avatarUrl && <img src={char.avatarUrl} alt="" className="h-12 w-12 rounded-full object-cover" />}
        <div>
          <div className="font-semibold">{char?.name}{char?.age ? <span className="ms-2 inline-block text-sm font-normal text-white/50">{t("age_n", { n: char.age })}</span> : null}</div>
          <div className="text-xs text-white/50">{char?.tagline}</div>
        </div>
        <div className="ms-auto text-end text-xs text-white/50">
          {t("cost_chat", { n: media?.chatPrice ?? 1 })}<br />{t("cost_photo", { n: pm?.credits ?? minPhoto })}
        </div>
      </div>
      {memory?.intimacy?.enabled && char && <IntimacyBar it={memory.intimacy} locale={locale} days={memory.retentionDays} />}
      {levelUp && char && <p className="mb-2 animate-pulse rounded-xl bg-gradient-to-r from-rose-500/30 to-fuchsia-500/30 px-3 py-2 text-center text-sm font-semibold text-white" data-testid="intimacy-up">{memT(locale, "int_up", { name: char.name, emoji: levelUp.emoji, level: levelUp.name })}</p>}
      {memory?.enabled && char && <MemoryBar memory={memory} name={char.name} locale={locale} showReset={justReset || (!!memory.resetAt && !memory.expiresAt && msgs.length === 0)} />}
      <div ref={box} className="card flex-1 space-y-3 overflow-y-auto p-4" data-testid="messages">
        {msgs.length === 0 && char?.greeting && <Bubble role="assistant">{char.greeting}</Bubble>}
        {msgs.map((m) => (
          <Bubble key={m.id} role={m.role} pending={m.pending} testId={`msg-${m.kind}`}>
            {m.kind === "image" && m.mediaUrl ? <img src={m.mediaUrl} alt="" className="max-h-80 rounded-lg" />
              : m.kind === "video" ? (
                m.status === "pending" ? <div className="flex items-center gap-2 text-sm" data-testid="video-pending"><span className="inline-block h-3 w-3 animate-pulse rounded-full bg-rose-400" />🎬 {t("vd_pending")} <span className="text-white/40">· {m.model} · {m.seconds}s</span></div>
                : m.status === "failed" ? <div className="text-sm text-rose-200" data-testid="video-failed">😢 {t("vd_failed")}</div>
                : <video src={m.mediaUrl ?? undefined} controls playsInline className="max-h-96 rounded-lg" data-testid="video-done" />
              )
              : m.kind === "voice" ? (
                <div className="space-y-1">
                  {m.mediaUrl && <audio src={m.mediaUrl} controls className="h-9 max-w-[240px]" />}
                  {m.content && <div className="text-xs opacity-80" data-testid="transcript">🎙 {m.content}</div>}
                </div>
              )
              : (
                <div className="space-y-1">
                  <div>{m.content}</div>
                  {m.audioUrl && <AudioReply url={m.audioUrl} auto={autoplay.current === m.audioUrl} onPlayed={() => { autoplay.current = null; }} />}
                  {m.voiceFailed && <div className="text-xs text-white/40">{t("voice_failed")}</div>}
                </div>
              )}
          </Bubble>
        ))}
        {busy && <div className="text-sm text-white/40">{char?.name} {t("thinking")}</div>}
      </div>
      {notice && (
        <div className={`mt-2 flex items-center justify-between gap-2 rounded-xl px-4 py-2 text-sm ${notice.kind !== "error" ? "bg-amber-500/15 text-amber-200" : "bg-rose-500/15 text-rose-200"}`} data-testid="notice">
          <span>{notice.text}</span>
          {notice.kind === "credits" && <Link href="/wallet" className="btn-primary shrink-0 !py-1 text-sm">{t("topup_now")}</Link>}
          {notice.kind === "verify" && <Link href="/me" className="btn-primary shrink-0 !py-1 text-sm">{authT(locale, "verify_title")}</Link>}
        </div>
      )}

      {panel === "photo" && media && (
        <div className="card mt-2 space-y-2 p-3" data-testid="photo-panel">
          <div className="text-sm font-semibold">📸 {t("ph_title")}</div>
          <div className="flex flex-wrap gap-2">
            {media.imageModels.map((m) => (
              <button key={m.key} type="button" onClick={() => setPhotoModel(m.key)} data-testid={`pm-${m.key}`}
                className={`rounded-full border px-3 py-1 text-sm ${photoModel === m.key ? "border-rose-400 bg-rose-500/20" : "border-white/15 text-white/70"}`}>{m.label} · {t("per_photo", { n: m.credits })}</button>
            ))}
          </div>
          {media.imageFallback && <p className="text-xs text-white/60">{t("im_fallback")}</p>}
          <input className="input" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder={t("ph_prompt")} maxLength={300} />
          <div className="flex gap-2"><button type="button" className="btn-primary" disabled={busy || !pm} onClick={photo} data-testid="photo-go">{t("ph_go", { n: pm?.credits ?? 0 })}</button><button type="button" className="btn-ghost" onClick={() => setPanel(null)}>{t("cancel")}</button></div>
        </div>
      )}
      {panel === "video" && media && (
        <div className="card mt-2 space-y-2 p-3" data-testid="video-panel">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="text-sm font-semibold">🎬 {t("vd_title")}</span><span className="text-xs text-white/50">{t("vd_tier", { tier: media.tier.label, max: media.tier.maxSeconds })}</span></div>
          <div className="text-xs text-white/50">{t("vd_model")}</div>
          <div className="flex flex-wrap gap-2">
            {media.videoModels.map((m) => (
              <button key={m.key} type="button" onClick={() => { setVideoModel(m.key); if (seconds > m.maxSeconds) setSeconds(media.durations.filter((d) => d <= m.maxSeconds).at(-1) ?? 5); }} data-testid={`vm-${m.key}`}
                className={`rounded-full border px-3 py-1 text-sm ${videoModel === m.key ? "border-rose-400 bg-rose-500/20" : "border-white/15 text-white/70"}`}>{m.label} · {t("per_sec", { n: m.creditsPerSec })}</button>
            ))}
          </div>
          <div className="text-xs text-white/50">{t("vd_len")}{vm ? ` · ${t("vd_model_max", { max: vm.maxSeconds })}` : ""}</div>
          <div className="flex flex-wrap gap-2">
            {media.durations.filter((d) => !vm || d <= vm.maxSeconds).map((d) => {
              const locked = d > media.tier.maxSeconds;
              return (
                <button key={d} type="button" onClick={() => setSeconds(d)} data-testid={`sec-${d}`}
                  className={`rounded-full border px-3 py-1 text-sm ${seconds === d ? "border-rose-400 bg-rose-500/20" : "border-white/15 text-white/70"} ${locked ? "opacity-60" : ""}`}>{locked ? "🔒 " : ""}{d}s</button>
              );
            })}
          </div>
          <input className="input" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder={t("vd_prompt")} maxLength={300} />
          <div className="flex gap-2"><button type="button" className="btn-primary" disabled={busy || !vm} onClick={video} data-testid="video-go">{t("vd_go", { n: vm ? Math.ceil(vm.creditsPerSec * seconds) : 0 })}</button><button type="button" className="btn-ghost" onClick={() => setPanel(null)}>{t("cancel")}</button></div>
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        <button type="button" onClick={() => setPanel(panel === "photo" ? null : "photo")} disabled={busy || media?.comingSoon?.photo} className="btn-ghost !px-3 !py-1.5" data-testid="photo">📸 {t("ask_photo")}{media?.comingSoon?.photo && ` · ${t("coming_soon")}`}</button>
        <button type="button" onClick={() => setPanel(panel === "video" ? null : "video")} disabled={busy || media?.comingSoon?.video} className="btn-ghost !px-3 !py-1.5" data-testid="video">🎬 {t("vd_title")}{media?.comingSoon?.video && ` · ${t("coming_soon")}`}</button>
        {media?.voice.enabled && media.comingSoon?.voice && <span className="ms-auto text-white/40" data-testid="voice-soon">🔊 {t("vr_toggle")} · {t("coming_soon")}</span>}
        {media?.voice.enabled && !media.comingSoon?.voice && (
          <label className="ms-auto flex cursor-pointer items-center gap-2 text-white/70" title={t("voice_cost", { i: media.voice.inputCredits, c: media.chatPrice, r: media.voice.replyCredits })}>
            <input type="checkbox" checked={media.voiceReply} onChange={toggleVoiceReply} data-testid="voice-reply" /> 🔊 {t("vr_toggle")} <span className="text-white/40">({t("vr_each", { n: media.voice.replyCredits })})</span>
          </label>
        )}
      </div>
      <form onSubmit={send} className="mt-2 flex gap-2">
        {media?.voice.enabled && !media.comingSoon?.voice && (
          rec
            ? <button type="button" onClick={stopRecording} className="btn-primary shrink-0 animate-pulse" data-testid="mic-stop">⏹ {t("recording", { s: rec.elapsed, max: media.voice.maxInputSeconds })}</button>
            : <button type="button" onClick={startRecording} disabled={busy} className="btn-ghost shrink-0" title={`${t("mic_tap")} · ${t("voice_cost", { i: media.voice.inputCredits, c: media.chatPrice, r: media.voice.replyCredits })}`} data-testid="mic">🎙</button>
        )}
        {!rec && <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("chat_placeholder")} maxLength={2000} data-testid="chat-input" />}
        {!rec && <button className="btn-primary shrink-0" disabled={busy || !text.trim()} data-testid="send">{t("send")}</button>}
      </form>
    </div>
  );
}

function AudioReply({ url, auto, onPlayed }: { url: string; auto: boolean; onPlayed: () => void }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => { if (auto && ref.current) { ref.current.play().catch(() => {}); onPlayed(); } }, [auto]);
  return <audio ref={ref} src={url} controls className="h-9 max-w-[260px]" data-testid="audio-reply" />;
}

function Bubble({ role, children, pending, testId }: { role: string; children: React.ReactNode; pending?: boolean; testId?: string }) {
  const mine = role === "user";
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`} data-testid={testId}>
      <div className={`max-w-[80%] whitespace-pre-wrap rounded-2xl px-4 py-2 text-[15px] ${mine ? "bg-rose-600 text-white" : "bg-white/10"} ${pending ? "opacity-60" : ""}`}>{children}</div>
    </div>
  );
}

/** 记忆倒计时:在一起第 N 天 · 记忆还剩 X(快到期变红);刚被清零时显示一条提示 */
function MemoryBar({ memory, name, locale, showReset }: { memory: Memory; name: string; locale: string; showReset: boolean }) {
  const d = memory.retentionDays;
  if (showReset) return <p className="mb-2 rounded-xl bg-white/5 px-3 py-2 text-xs text-white/70" data-testid="memory-reset">{memT(locale, "reset", { d, name })}</p>;
  if (!memory.expiresAt) return <p className="mb-2 px-1 text-xs text-white/45" data-testid="memory-first">{memT(locale, "first", { d, name })}</p>;
  const ms = new Date(memory.expiresAt).getTime() - Date.now();
  const soon = ms < Math.max(memory.remindHoursBefore, 24) * 3600_000;
  return (
    <div className={`mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2 text-xs ${soon ? "bg-rose-500/15 text-rose-200" : "bg-white/5 text-white/70"}`} data-testid="memory-bar" title={memT(locale, "rule", { d, name })}>
      <span data-testid="memory-days">{memT(locale, "together", { n: memory.daysTogether })}</span>
      <span className="text-white/30">·</span>
      <span data-testid="memory-left">{soon ? memT(locale, "left_soon", { name, t: memLeft(locale, ms) }) : memT(locale, "left", { t: memLeft(locale, ms) })}</span>
      <span className="basis-full text-[11px] text-white/40">{memT(locale, "rule", { d, name })}</span>
    </div>
  );
}

/** 亲密度:等级 + 数值 + 到下一级的进度;没互动的天数扣了多少 */
function IntimacyBar({ it, locale, days }: { it: Intimacy; locale: string; days: number }) {
  return (
    <div className="mb-2 rounded-xl bg-white/5 px-3 py-2 text-xs text-white/75" data-testid="intimacy-bar" title={memT(locale, "int_rule", { cap: it.dailyCap, p: it.decayPctPerDay, days })}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="font-semibold text-white" data-testid="intimacy-level">{memT(locale, "int_label", { emoji: it.emoji, name: it.name, v: it.value })}</span>
        <span className="text-white/50" data-testid="intimacy-today">{memT(locale, "int_today", { n: it.todayGained, cap: it.dailyCap })}</span>
      </div>
      <div className="my-1.5 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-gradient-to-r from-rose-400 to-fuchsia-500" style={{ width: `${Math.round(it.progress * 100)}%` }} /></div>
      <div className="flex flex-wrap justify-between gap-x-3 text-[11px] text-white/50">
        <span data-testid="intimacy-next">{it.next ? memT(locale, "int_next", { n: it.next.need, emoji: it.next.emoji, name: it.next.name }) : memT(locale, "int_max")}</span>
        {it.lost > 0 && <span className="text-sky-300" data-testid="intimacy-decay">{memT(locale, "int_decay", { d: it.idleDays, n: it.lost })}</span>}
      </div>
    </div>
  );
}
