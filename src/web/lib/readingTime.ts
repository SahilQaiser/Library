import { useEffect } from "react";

// Time spent actively reading, kept on this device until it reaches the server (so reading offline still counts).
const PENDING = "stats.pending.v1";
const TICK = 5;          // seconds counted per tick
const ACTIVE_FOR = 180;  // keep counting for this long after the last page turn or touch
let lastActivity = 0;

/** Call whenever the reader does something (page turn, touch, key). */
export const noteReadingActivity = () => { lastActivity = Date.now(); };

const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const load = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(PENDING) || "{}"); } catch { return {}; } };
const save = (m: Record<string, number>) => { try { Object.keys(m).length ? localStorage.setItem(PENDING, JSON.stringify(m)) : localStorage.removeItem(PENDING); } catch { /* storage full: the seconds are simply lost */ } };

function add(bookId: string, seconds: number) {
  const m = load(); const k = `${localDay()}|${bookId}`;
  m[k] = (m[k] ?? 0) + seconds; save(m);
}

let sending = false;
/** Send what's waiting. Whatever the server didn't accept stays queued for next time. */
export async function flushReadingTime(keepalive = false): Promise<void> {
  if (sending && !keepalive) return;
  const sent = load();
  const keys = Object.keys(sent);
  if (!keys.length || !navigator.onLine) return;
  sending = true;
  try {
    const entries = keys.map((k) => { const [day, bookId] = k.split("|"); return { day, bookId, seconds: sent[k] }; });
    const r = await fetch("/api/stats/ping", { method: "POST", credentials: "same-origin", keepalive, headers: { "content-type": "application/json" }, body: JSON.stringify({ entries }) });
    if (r.ok || (r.status >= 400 && r.status < 500 && r.status !== 429 && r.status !== 401)) {
      // done (or never going to be accepted): take off what we sent, keep anything added meanwhile
      const now = load();
      for (const k of keys) { const left = (now[k] ?? 0) - sent[k]!; if (left > 0) now[k] = left; else delete now[k]; }
      save(now);
    }
  } catch { /* offline or interrupted: try again later */ }
  finally { sending = false; }
}
export const forgetReadingTime = () => localStorage.removeItem(PENDING);

/** Counts reading time for one open book. Mount it in the reader. */
export function useReadingTimer(bookId: string | undefined) {
  useEffect(() => {
    if (!bookId) return;
    noteReadingActivity();
    const touch = () => noteReadingActivity();
    const evs = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    evs.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    let unsent = 0;
    const tick = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastActivity > ACTIVE_FOR * 1000) return;
      add(bookId, TICK); unsent += TICK;
      if (unsent >= 30) { unsent = 0; void flushReadingTime(); }
    }, TICK * 1000);
    const hide = () => { if (document.visibilityState === "hidden") void flushReadingTime(true); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", hide);
    return () => {
      clearInterval(tick);
      evs.forEach((e) => window.removeEventListener(e, touch));
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", hide);
      void flushReadingTime(true);
    };
  }, [bookId]);
}
