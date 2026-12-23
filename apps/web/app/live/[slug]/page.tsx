"use client";
import Link from "next/link";
import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/lib/app";
import { NicknameForm } from "@/components/NicknameForm";
import { authErr } from "@/components/authText";
import { api, ApiError, rid } from "@/lib/api";

interface Ev { seq: number; type: "chat" | "reply" | "gift" | "system"; userId?: string | null; name: string; text: string; giftId: string | null; credits: number; replyTo: number | null; audioUrl?: string | null; audioMs?: number | null; createdAt: string }
interface Seg { text: string; action: string; seconds: number; audioUrl: string | null; videoUrl: string | null }
interface Room {
  host: { id: string; slug: string; name: string; avatarUrl: string; language: string; voice: { rate?: number; pitch?: number }; official: boolean };
  live: boolean; liveSince: string | null; serverNow: number; scene: { imageUrl: string } | null;
  script: Seg[]; actions: Record<string, { anim: string; videoUrl: string | null; label: string }>;
  gifts: { id: string; label: string; emoji: string; credits: number; animation: string }[]; events: Ev[]; viewers: number;
  rules: { questionPriceCredits: number; cooldownSec: number }; renderMode: "browser" | "tts" | "video"; renderVersion: number;
}
const LANG_TAG: Record<string, string> = { en: "en-US", es: "es-ES", ar: "ar-SA", hi: "hi-IN", ja: "ja-JP", ko: "ko-KR", "zh-CN": "zh-CN", "zh-TW": "zh-TW" };

/** 按服务器时间算出现在播到第几段、段内第几秒(所有观众一致) */
function locate(script: Seg[], liveSince: number, at: number) {
  const total = script.reduce((a, s) => a + s.seconds, 0);
  const elapsed = Math.max(0, (at - liveSince) / 1000);
  const cycle = Math.floor(elapsed / total);
  let pos = elapsed % total;
  for (let i = 0; i < script.length; i++) {
    const s = script[i]!;
    if (pos < s.seconds) return { index: i, cycle, seg: s, pos, progress: pos / s.seconds };
    pos -= s.seconds;
  }
  return { index: 0, cycle, seg: script[0]!, pos: 0, progress: 0 };
}

export default function LiveRoom({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { t, me, locale, setBalance } = useApp();
  const [room, setRoom] = useState<Room | null>(null);
  const [events, setEvents] = useState<Ev[]>([]);
  const [live, setLive] = useState(false);
  const [liveSince, setLiveSince] = useState<number | null>(null);
  const [viewers, setViewers] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [sound, setSound] = useState(false);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const [bubble, setBubble] = useState<Ev | null>(null);
  const [replyingNow, setReplyingNow] = useState(false); // 正在插播粉丝回复:循环口播静音
  const [flying, setFlying] = useState<{ key: number; emoji: string; animation: string }[]>([]);
  const offset = useRef(0);
  const lastSeq = useRef(0);
  const spokenSeg = useRef("");
  const replying = useRef(false);
  const replyAudio = useRef<HTMLAudioElement | null>(null);
  const segMedia = useRef<HTMLMediaElement | null>(null);
  const renderVersion = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);

  const loadRoom = useCallback(async (first: boolean) => {
    const r = await api<Room>(`/api/live/${slug}?locale=${locale}`);
    setRoom(r); setLive(r.live); setViewers(r.viewers);
    setLiveSince(r.liveSince ? new Date(r.liveSince).getTime() : null);
    offset.current = r.serverNow - Date.now();
    renderVersion.current = r.renderVersion;
    if (first) { setEvents(r.events); lastSeq.current = r.events.at(-1)?.seq ?? 0; }
  }, [slug, locale]);
  useEffect(() => { loadRoom(true).catch(() => setErr("404")); }, [loadRoom]);

  // 时间轴:所有观众按服务器时间计算当前口播段 → 画面同步
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(id); }, []);
  const timeline = useMemo(() => (room && liveSince && room.script.length ? locate(room.script, liveSince, now + offset.current) : null), [room, liveSince, now]);
  const segKey = timeline ? `${timeline.cycle}:${timeline.index}` : "";
  const posNow = useCallback(() => (room && liveSince ? locate(room.script, liveSince, Date.now() + offset.current).pos : 0), [room, liveSince]);

  /** 浏览器自带朗读(没有合成语音时的后备) */
  const speak = useCallback((line: string, onEnd?: () => void) => {
    if (!sound || typeof speechSynthesis === "undefined" || !room) { onEnd?.(); return; }
    const u = new SpeechSynthesisUtterance(line);
    u.lang = LANG_TAG[room.host.language] ?? room.host.language;
    u.rate = room.host.voice.rate ?? 1; u.pitch = room.host.voice.pitch ?? 1;
    u.onend = () => onEnd?.();
    speechSynthesis.speak(u);
  }, [sound, room]);

  /** 片段的语音 / 视频加载好后,跳到"现在应该播到的位置"再播放 */
  const syncMedia = useCallback((el: HTMLMediaElement | null) => {
    if (!el) return;
    const p = posNow();
    if (Number.isFinite(el.duration) && p >= el.duration) { el.currentTime = Math.max(0, el.duration - 0.05); el.pause(); return; }
    if (Math.abs(el.currentTime - p) > 0.6) el.currentTime = p;
    if (el instanceof HTMLVideoElement || (sound && !replying.current)) el.play().catch(() => {});
  }, [posNow, sound]);

  // 新的口播段:有合成语音 / 视频就交给媒体元素;没有就用浏览器朗读(粉丝回复插播时不打断)
  useEffect(() => {
    if (!timeline || !live || replying.current || segKey === spokenSeg.current) return;
    spokenSeg.current = segKey;
    if (timeline.seg.audioUrl || timeline.seg.videoUrl) return;
    speak(timeline.seg.text);
  }, [segKey, live, speak]);

  // 开 / 关声音、回复插播结束:重新对齐循环口播
  useEffect(() => {
    const el = segMedia.current;
    if (!el) return;
    if (replyingNow || !sound) { if (el instanceof HTMLAudioElement) el.pause(); }
    else syncMedia(el);
  }, [sound, replyingNow, syncMedia]);

  const endReply = useCallback((seq: number) => {
    replying.current = false; setReplyingNow(false);
    setBubble((b) => (b?.seq === seq ? null : b));
  }, []);

  /** 粉丝回复插播:优先播放服务器合成的语音,没有就用浏览器朗读 */
  const playReply = useCallback((ev: Ev) => {
    setBubble(ev); replying.current = true; setReplyingNow(true);
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    replyAudio.current?.pause();
    const fallbackMs = Math.max(5000, ev.audioMs ? ev.audioMs + 1200 : ev.text.length * 120);
    const timer = setTimeout(() => endReply(ev.seq), fallbackMs + 4000);
    const done = () => { clearTimeout(timer); setTimeout(() => endReply(ev.seq), 800); };
    if (!sound) { clearTimeout(timer); setTimeout(() => endReply(ev.seq), fallbackMs); return; }
    if (ev.audioUrl) {
      const a = new Audio(ev.audioUrl);
      replyAudio.current = a;
      a.onended = done; a.onerror = () => speak(ev.text, done);
      a.play().catch(() => speak(ev.text, done));
    } else speak(ev.text, done);
  }, [sound, speak, endReply]);

  // 轮询互动事件
  useEffect(() => {
    if (!room) return;
    const tick = async () => {
      try {
        const r = await api<{ events: Ev[]; live: boolean; viewers: number; liveSince: string | null; serverNow: number; renderVersion: number }>(`/api/live/${room.host.id}/events?after=${lastSeq.current}`);
        setLive(r.live); setViewers(r.viewers); setLiveSince(r.liveSince ? new Date(r.liveSince).getTime() : null);
        offset.current = r.serverNow - Date.now();
        // 主播的语音 / 视频刚渲染好 → 刷新直播间拿到新的媒体地址
        if (r.renderVersion !== renderVersion.current) { renderVersion.current = r.renderVersion; loadRoom(false).catch(() => {}); }
        if (r.events.length) {
          lastSeq.current = r.events.at(-1)!.seq;
          setEvents((e) => [...e, ...r.events].slice(-120));
          for (const ev of r.events) {
            if (ev.type === "gift") {
              const g = room.gifts.find((x) => x.id === ev.giftId);
              const key = Date.now() + Math.random();
              setFlying((f) => [...f, { key, emoji: g?.emoji ?? "🎁", animation: g?.animation ?? "pop" }]);
              setTimeout(() => setFlying((f) => f.filter((x) => x.key !== key)), 2700);
            }
            if (ev.type === "reply") playReply(ev);
          }
        }
      } catch {}
    };
    const id = setInterval(tick, 1500);
    return () => clearInterval(id);
  }, [room, playReply, loadRoom]);
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [events.length]);
  useEffect(() => () => { replyAudio.current?.pause(); if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel(); }, []);

  if (err === "404") return <p className="text-center text-white/60">{t("lv_offline")}</p>;
  if (!room) return null;

  const action = timeline ? room.actions[timeline.seg.action] ?? room.actions.idle : room.actions.idle;
  const giftOf = (id: string | null) => room.gifts.find((g) => g.id === id);
  const errText = (e: unknown) => {
    const c = e instanceof ApiError ? e.code : "";
    return c === "TOO_FAST" ? t("lv_too_fast") : c === "INSUFFICIENT_PURCHASED_CREDITS" || c === "INSUFFICIENT_CREDITS" ? t("lv_need_purchased") : c === "SELF_GIFT_NOT_ALLOWED" ? t("lv_self_gift") : c === "NOT_LIVE" ? t("lv_offline") : authErr(locale, c) ?? t("err_generic");
  };
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setErr("");
    try { const r = await api<{ balance: any }>(`/api/live/${room!.host.id}/messages`, { body: { text, requestId: rid() } }); setText(""); setBalance(r.balance); }
    catch (x) { setErr(errText(x)); }
  }
  const needNick = !!me && me.nickname === null; // 没有公开昵称:先设昵称才能发言、送礼
  async function gift(id: string) {
    if (needNick) { setErr(authErr(locale, "NICKNAME_REQUIRED")!); return; }
    setErr("");
    try { const r = await api<{ balance: any }>(`/api/live/${room!.host.id}/gifts`, { body: { giftId: id, requestId: rid() } }); setBalance(r.balance); }
    catch (x) { setErr(errText(x)); }
  }

  return (
    <div className="mx-auto grid max-w-5xl gap-4 lg:grid-cols-[minmax(0,420px)_1fr]">
      {/* 舞台 */}
      <div className="relative mx-auto aspect-[9/16] w-full max-w-[420px] overflow-hidden rounded-3xl bg-black bg-cover bg-center" style={{ backgroundImage: room.scene ? `url(${room.scene.imageUrl})` : undefined }} data-testid="stage">
        {live && timeline?.seg.videoUrl
          // 数字人口型视频(语音已在视频里):按服务器时间对齐播放
          ? <video key={`v-${segKey}`} ref={(el) => { segMedia.current = el; }} src={timeline.seg.videoUrl} muted={!sound || replyingNow} playsInline preload="auto"
              onLoadedMetadata={(e) => syncMedia(e.currentTarget)} className="absolute inset-0 h-full w-full object-cover" data-testid="seg-video" />
          : live && action?.videoUrl
            ? <video key={action.videoUrl} src={action.videoUrl} autoPlay muted loop playsInline className="absolute inset-0 h-full w-full object-cover" />
            : room.host.avatarUrl && <img src={room.host.avatarUrl} alt="" className={`absolute bottom-0 left-1/2 h-[78%] -translate-x-1/2 rounded-t-[2.5rem] object-cover ${live ? (timeline?.seg.audioUrl && sound && !replyingNow) || (replyingNow && sound) ? "anim-talk" : `anim-${action?.anim ?? "idle"}` : "opacity-50 grayscale"}`} />}
        {/* 只有合成语音(没有口型视频)时:隐藏的音频播放器 */}
        {live && sound && timeline && !timeline.seg.videoUrl && timeline.seg.audioUrl && (
          <audio key={`a-${segKey}`} ref={(el) => { segMedia.current = el; }} src={timeline.seg.audioUrl} preload="auto" onLoadedMetadata={(e) => syncMedia(e.currentTarget)} data-testid="seg-audio" />
        )}
        <div className="absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-black/70 to-transparent p-3">
          {room.host.avatarUrl && <img src={room.host.avatarUrl} alt="" className="h-9 w-9 rounded-full object-cover" />}
          <div className="text-sm"><div className="font-semibold">{room.host.name}</div><div className="text-xs text-white/70">👀 {t("lv_viewers", { n: viewers })}</div></div>
          {live && <span className="ms-auto rounded bg-rose-600 px-2 py-0.5 text-xs font-bold">LIVE</span>}
        </div>
        {!live && <div className="absolute inset-0 flex items-center justify-center bg-black/50 p-6 text-center">{t("lv_offline")}</div>}
        {live && bubble && (
          <div className="absolute inset-x-3 top-16 rounded-2xl bg-white/90 p-3 text-sm text-black shadow-lg" data-testid="reply-bubble">
            {bubble.replyTo && <div className="mb-1 text-xs text-rose-600">{t("lv_reply_to", { name: events.find((e) => e.seq === bubble.replyTo)?.name ?? "" })}</div>}
            {bubble.text}
          </div>
        )}
        {live && timeline && !bubble && (
          <div className="absolute inset-x-3 bottom-20 rounded-xl bg-black/55 p-3 text-center text-[15px] leading-snug" data-testid="subtitle">
            {timeline.seg.text}
            <div className="mt-2 h-0.5 overflow-hidden rounded bg-white/20"><div className="h-full bg-rose-400" style={{ width: `${timeline.progress * 100}%` }} /></div>
          </div>
        )}
        {flying.map((f, i) => (
          <div key={f.key} className={`pointer-events-none absolute text-6xl ${f.animation === "rain" ? "gift-rain" : "gift-pop"}`}
            style={{ left: `${20 + ((i * 23) % 60)}%`, top: f.animation === "fullscreen" ? "35%" : "45%", fontSize: f.animation === "fullscreen" ? "7rem" : undefined }}>{f.emoji}</div>
        ))}
        <button onClick={() => {
            setSound(!sound);
            if (sound) { if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel(); replyAudio.current?.pause(); }
            spokenSeg.current = "";
          }}
          className="absolute bottom-4 left-3 rounded-full bg-black/60 px-3 py-1.5 text-xs" data-testid="sound">{sound ? t("lv_sound_off") : t("lv_sound_on")}</button>
      </div>

      {/* 互动区 */}
      <div className="card flex h-[70vh] flex-col p-3 lg:h-auto">
        <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto pe-1 text-sm" data-testid="events">
          {events.filter((e) => e.type !== "system" || (e.text.startsWith("low_balance") && e.userId === me?.id)).map((e) => (
            <div key={e.seq}>
              {e.type === "system" && <p className="rounded-lg bg-amber-500/15 p-2 text-amber-200">{t("st_low_balance")}</p>}
              {e.type === "chat" && <p><span className="text-white/50">{e.name}:</span> {e.text}</p>}
              {e.type === "gift" && <p className="text-amber-300">🎁 {t("lv_gift_sent", { name: e.name, gift: `${giftOf(e.giftId)?.emoji ?? ""} ${giftOf(e.giftId)?.label ?? ""}` })}</p>}
              {e.type === "reply" && <p className="rounded-lg bg-rose-500/15 p-2"><b className="text-rose-300">{e.name}</b> {e.text}</p>}
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5" data-testid="gifts">
          {room.gifts.map((g) => (
            <button key={g.id} disabled={!me || !live} onClick={() => gift(g.id)} className="rounded-xl border border-white/10 px-2 py-1 text-xs hover:bg-white/5 disabled:opacity-40" title={g.label}>
              <span className="text-lg">{g.emoji}</span> {g.credits}
            </button>
          ))}
        </div>
        {err && <p className="mt-2 text-xs text-rose-300" data-testid="live-err">{err} {err === t("lv_need_purchased") && <Link className="underline" href="/wallet">{t("topup_now")}</Link>}</p>}
        {needNick ? <div className="mt-2"><NicknameForm prompt onSaved={() => setErr("")} /></div> : me ? (
          <form onSubmit={send} className="mt-2 flex gap-2">
            <input className="input" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} placeholder={t("lv_say")} disabled={!live} data-testid="live-input" />
            <button className="btn-primary shrink-0" disabled={!live || !text.trim()} data-testid="live-send">{t("lv_send")}</button>
          </form>
        ) : <Link href={`/login?next=/live/${slug}`} className="btn-ghost mt-2 text-sm">{t("lv_login")}</Link>}
        <p className="mt-1 text-[11px] text-white/40">{room.rules.questionPriceCredits ? t("lv_chat_cost", { n: room.rules.questionPriceCredits }) : t("lv_free_chat")}</p>
      </div>
    </div>
  );
}
