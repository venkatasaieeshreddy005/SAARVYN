/**
 * The handshake intro.
 *
 * Two hands come in from both sides, meet and shake twice, then dissolve into the SAARVYN mark (about 2.6 s).
 * Website pages: plays on every page load or refresh. Company apps: once after signing in.
 * Click, Escape or "Skip" ends it at once; with "reduce motion" set it is a short fade. A quiet two note chime plays
 * when the hands meet if the browser allows sound (it can be switched off and remembers that).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Ph } from "../ui/icons.js";

const MUTE_KEY = "sar_sound_off";
export const SIGNED_IN_INTRO_KEY = "sar_play_intro";

/** Two note chime (E5 then B5) with a soft attack and long release, made with Web Audio: no audio files. */
function chime(ctx) {
  const master = ctx.createGain();
  master.gain.value = 0.07;
  master.connect(ctx.destination);
  for (const [freq, delay] of [
    [659.25, 0],
    [987.77, 0.14],
  ]) {
    const t = ctx.currentTime + delay;
    for (const [mult, level] of [
      [1, 1],
      [2, 0.18],
    ]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = freq * mult;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(level, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
      o.connect(g);
      g.connect(master);
      o.start(t);
      o.stop(t + 1.5);
    }
  }
}

/** The SAARVYN mark in the current skin's colours (deep ink tile, accent "S" path). */
export function SaarvynMark({ size = 40, className }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={className} aria-hidden="true">
      <rect width="64" height="64" rx="16" fill="var(--deep)" />
      <path
        d="M44 16H28a8 8 0 0 0 0 16h8a8 8 0 0 1 0 16H20"
        fill="none"
        stroke="var(--lilac)"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="44" cy="16" r="5.5" fill="var(--deep)" stroke="var(--lilac)" strokeWidth="3" />
      <circle cx="20" cy="48" r="5" fill="var(--gold)" />
    </svg>
  );
}

/**
 * skin: "site" (lilac hands) or "dash" (teal hands). Renders nothing once finished.
 */
export function HandshakeIntro({ skin = "site", onDone }) {
  const [phase, setPhase] = useState("in");
  const [muted, setMuted] = useState(() => typeof localStorage !== "undefined" && localStorage.getItem(MUTE_KEY) === "1");
  const ctxRef = useRef(null);
  const chimed = useRef(false);
  const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  const playChime = useCallback(() => {
    if (chimed.current || localStorage.getItem(MUTE_KEY) === "1") return;
    try {
      const Ctx = window.AudioContext ?? window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = ctxRef.current ?? new Ctx();
      ctxRef.current = ctx;
      const go = () => {
        if (chimed.current) return;
        chimed.current = true;
        chime(ctx);
      };
      if (ctx.state === "running") go();
      else void ctx.resume().then(() => ctx.state === "running" && go(), () => undefined);
    } catch {
      /* no audio */
    }
  }, []);

  const finish = useCallback(() => setPhase((p) => (p === "done" ? p : "out")), []);

  useEffect(() => {
    const total = reduced ? 700 : 2600;
    const t1 = setTimeout(playChime, reduced ? 0 : 850);
    const t2 = setTimeout(finish, total);
    const esc = (e) => e.key === "Escape" && finish();
    window.addEventListener("keydown", esc);
    document.documentElement.style.overflow = "hidden";
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener("keydown", esc);
      document.documentElement.style.overflow = "";
    };
  }, [finish, playChime, reduced]);

  useEffect(() => {
    if (phase !== "out") return;
    const t = setTimeout(() => {
      setPhase("done");
      document.documentElement.style.overflow = "";
      onDone?.();
    }, 450);
    return () => clearTimeout(t);
  }, [phase, onDone]);

  if (phase === "done") return null;
  const src = skin === "dash" ? "/brand/handshake-teal.png" : "/brand/handshake-lilac.png";
  return (
    <div
      className={`hs ${reduced ? "hs-reduced" : ""} ${phase === "out" ? "hs-out" : ""}`}
      role="dialog"
      aria-label="Welcome to SAARVYN"
      aria-modal="false"
      onClick={finish}
    >
      <span className="hs-glow" aria-hidden="true" />
      <div className="hs-stage" aria-hidden="true">
        <div className="hs-hands">
          <img src={src} alt="" className="hs-hand hs-left" draggable={false} />
          <img src={src} alt="" className="hs-hand hs-right" draggable={false} />
        </div>
        <div className="hs-brand">
          <SaarvynMark size={84} className="hs-mark" />
          <p className="hs-word">SAARVYN</p>
          <p className="hs-tag">Deliveries customers schedule</p>
        </div>
      </div>
      <div className="hs-bar">
        <button
          type="button"
          className="hs-btn"
          onClick={(e) => {
            e.stopPropagation();
            const next = !muted;
            setMuted(next);
            localStorage.setItem(MUTE_KEY, next ? "1" : "0");
            if (next) void ctxRef.current?.suspend();
          }}
          aria-pressed={muted}
        >
          {muted ? <Ph.SpeakerSlash size={16} /> : <Ph.SpeakerHigh size={16} />}
          {muted ? "Sound off" : "Sound on"}
        </button>
        <button
          type="button"
          className="hs-btn"
          onClick={(e) => {
            e.stopPropagation();
            finish();
          }}
        >
          Skip
        </button>
      </div>
    </div>
  );
}
