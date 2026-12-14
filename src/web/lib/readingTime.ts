import { useEffect } from "react";

// Time spent actively reading, and the pages, words and sentences you got through, kept on this device until they
// reach the server (so reading offline still counts).
const PENDING = "stats.pending.v1";
const TICK = 5;          // seconds counted per tick
const ACTIVE_FOR = 180;  // keep counting for this long after the last page turn or touch
let lastActivity = 0;

/** Call whenever the reader does something (page turn, touch, key). */
export const noteReadingActivity = () => { lastActivity = Date.now(); };

const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
/** One day of one book: seconds, pages, words, sentences. (Older saved entries are a plain number of seconds.) */
interface Tally { s?: number; p?: number; w?: number; n?: number }
const FIELDS = ["s", "p", "w", "n"] as const;
const load = (): Record<string, Tally> => {
  try {
    const raw = JSON.parse(localStorage.getItem(PENDING) || "{}") as Record<string, number | Tally>;
    return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, typeof v === "number" ? { s: v } : v]));
  } catch { return {}; }
};
const save = (m: Record<string, Tally>) => { try { Object.keys(m).length ? localStorage.setItem(PENDING, JSON.stringify(m)) : localStorage.removeItem(PENDING); } catch { /* storage full: the seconds are simply lost */ } };

function add(bookId: string, t: Tally) {
  const m = load(); const k = `${localDay()}|${bookId}`;
  const cur = m[k] ?? {};
  for (const f of FIELDS) if (t[f]) cur[f] = (cur[f] ?? 0) + t[f]!;
  m[k] = cur; save(m);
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
    const entries = keys.map((k) => { const [day, bookId] = k.split("|"); const t = sent[k]!; return { day, bookId, seconds: t.s ?? 0, pages: t.p ?? 0, words: t.w ?? 0, sentences: t.n ?? 0 }; });
    // done (or never going to be accepted): take off what we sent, keep anything added meanwhile
    const settle = () => {
      const now = load();
      for (const k of keys) {
        const left: Tally = {}; let any = false;
        for (const f of FIELDS) { const v = (now[k]?.[f] ?? 0) - (sent[k]?.[f] ?? 0); if (v > 0) { left[f] = v; any = true; } }
        if (any) now[k] = left; else delete now[k];
      }
      save(now);
    };
    // a send made while the page is closing never gets to report back, so count it as sent (or it would be sent twice)
    if (keepalive) settle();
    const r = await fetch("/api/stats/ping", { method: "POST", credentials: "same-origin", keepalive, headers: { "content-type": "application/json" }, body: JSON.stringify({ entries }) });
    if (!keepalive && (r.ok || (r.status >= 400 && r.status < 500 && r.status !== 429 && r.status !== 401))) settle();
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
      add(bookId, { s: TICK }); unsent += TICK;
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

// ---------------------------------------------------------------- what you read: pages, words, sentences
const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new (Intl as any).Segmenter(undefined, { granularity: "word" }) : null;
/** Words in a piece of text (works for scripts without spaces too, where the browser can tell). */
export function countWords(text: string): number {
  if (!text.trim()) return 0;
  if (segmenter) { let n = 0; for (const seg of segmenter.segment(text) as Iterable<{ isWordLike?: boolean }>) if (seg.isWordLike) n++; return n; }
  return text.trim().split(/\s+/).length;
}
/** Sentences: runs of text ended by . ! ? … or their Urdu, Arabic and CJK forms. */
export function countSentences(text: string): number {
  return (text.match(/[.!?…۔؟。！？]+(?=["'”’)\]]*(?:\s|$))/g) ?? []).length;
}

interface Session { hw: number; prev: number | null; acc: number }
const sessions = new Map<string, Session>();
const MAX_STEP_PAGES = 4; // moving further than this in one go is a jump (seek bar, contents, search), not reading

/**
 * Call on every move in the reader. Counts what you reached by turning forward onto ground you hadn't covered in
 * this sitting; jumps and going back don't count. `visibleText()` gives the text now on screen (reflowable books) and
 * `sectionTexts(a, b)` the text of PDF pages a..b. Both are only called when something is actually counted.
 */
export async function noteReadingProgress(bookId: string, ev: {
  fraction: number; pageTotal?: number; sectionIndex?: number; fixed: boolean;
  visibleText?: () => string; sectionTexts?: (from: number, to: number) => Promise<string>;
}): Promise<void> {
  let s = sessions.get(bookId);
  const at = ev.fixed ? (ev.sectionIndex ?? 0) : ev.fraction;
  if (!s) { s = { hw: at, prev: at, acc: 0 }; sessions.set(bookId, s); return; } // where you started: nothing read yet
  const prev = s.prev!; s.prev = at;
  const total = ev.pageTotal && ev.pageTotal > 0 ? ev.pageTotal : 0;
  const step = ev.fixed ? at - prev : (total ? (at - prev) * total : 0); // in pages
  if (step <= 0 || step > MAX_STEP_PAGES || at <= s.hw) { if (step > MAX_STEP_PAGES || step < 0) s.hw = Math.max(s.hw, at); return; }
  const fresh = ev.fixed ? Math.min(step, at - s.hw) : Math.min(step, (at - s.hw) * total); // only the part past what you'd already covered
  s.hw = at;
  s.acc += fresh;
  const pages = Math.floor(s.acc + 1e-6); s.acc -= pages;
  let words = 0, sentences = 0;
  try {
    const text = ev.fixed ? await ev.sectionTexts?.(Math.floor(prev) + 1, Math.floor(at)) : ev.visibleText?.();
    if (text) {
      const share = ev.fixed ? 1 : Math.min(1, fresh); // a short scroll counts a share of the page on screen
      words = Math.round(countWords(text) * share); sentences = Math.round(countSentences(text) * share);
    }
  } catch { /* no text to count: pages still count */ }
  if (pages || words || sentences) add(bookId, { p: pages, w: words, n: sentences });
}
export const endReadingSession = (bookId: string) => { sessions.delete(bookId); };
