import { useSyncExternalStore } from "react";
import { api, ApiError } from "./api";
import type { Highlight, HlColor } from "./highlights";

/**
 * Bookmarks and highlights made while offline. Each change is kept here, shown on screen straight away
 * (the lists are the server's copy with these changes applied on top), and sent when the network returns.
 */
export interface BookmarkBody { locator: string; percent: number; label?: string; excerpt?: string; page?: number; pageTotal?: number }
export type Op =
  | { t: "bm-add"; cid: string; bookId: string; body: BookmarkBody; at: number }
  | { t: "bm-del"; bookId: string; id: string }
  | { t: "hl-add"; bookId: string; cfi: string; color: HlColor; text: string; at: number }
  | { t: "hl-patch"; bookId: string; cfi: string; color?: HlColor; note?: string }
  | { t: "hl-del"; bookId: string; cfi: string };

const KEY = "outbox.v1";
const listeners = new Set<() => void>();
let cache: Op[] | null = null;

const load = (): Op[] => { if (!cache) { try { cache = JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { cache = []; } } return cache!; };
const save = (ops: Op[]) => { cache = ops; try { localStorage.setItem(KEY, JSON.stringify(ops)); } catch { /* storage full */ } listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export const useOutbox = (): Op[] => useSyncExternalStore(subscribe, load);
export const enqueue = (op: Op) => save([...load(), op]);
export const clearOutbox = () => save([]);
export const isLocal = (id: string) => id.startsWith("local:");
export const localHighlightId = (cfi: string) => `local:${cfi}`;

/** Run `online` now; if there is no network (or it fails to connect), keep `op` for later instead. */
export async function runOrQueue<T>(op: Op, online: () => Promise<T>): Promise<{ queued: false; value: T } | { queued: true }> {
  if (navigator.onLine) {
    try { return { queued: false, value: await online() }; }
    catch (e) { if (e instanceof ApiError) throw e; /* not a server answer: no connection */ }
  }
  enqueue(op);
  return { queued: true };
}

/** Forget a bookmark that was added offline and not yet sent. Returns false if it wasn't queued. */
export function cancelQueuedBookmark(cid: string): boolean {
  const ops = load();
  const next = ops.filter((o) => !(o.t === "bm-add" && o.cid === cid));
  if (next.length === ops.length) return false;
  save(next);
  return true;
}

// ---- what the lists look like with the queued changes applied ----
export function applyHighlights(server: Highlight[], ops: Op[], bookId: string | undefined): Highlight[] {
  const mine = ops.filter((o): o is Extract<Op, { t: "hl-add" | "hl-patch" | "hl-del" }> => o.t.startsWith("hl-") && (o as any).bookId === bookId);
  if (!mine.length) return server;
  const byCfi = new Map(server.map((h) => [h.cfi, h]));
  for (const o of mine) {
    if (o.t === "hl-add") {
      const prev = byCfi.get(o.cfi);
      byCfi.set(o.cfi, { ...(prev ?? { id: localHighlightId(o.cfi), bookId: o.bookId, cfi: o.cfi, text: o.text, note: null, createdAt: o.at, updatedAt: o.at }), color: o.color });
    } else if (o.t === "hl-del") byCfi.delete(o.cfi);
    else { const prev = byCfi.get(o.cfi); if (prev) byCfi.set(o.cfi, { ...prev, color: o.color ?? prev.color, note: o.note !== undefined ? o.note || null : prev.note }); }
  }
  return [...byCfi.values()];
}

export interface BookmarkLike { id: string; locator: string; percent: number; label: string | null; excerpt: string | null; page: number | null; pageTotal: number | null; createdAt: number }
export function applyBookmarks<T extends BookmarkLike>(server: T[], ops: Op[], bookId: string | undefined): T[] {
  const mine = ops.filter((o) => (o.t === "bm-add" || o.t === "bm-del") && o.bookId === bookId);
  if (!mine.length) return server;
  const gone = new Set(mine.filter((o): o is Extract<Op, { t: "bm-del" }> => o.t === "bm-del").map((o) => o.id));
  const added = mine.filter((o): o is Extract<Op, { t: "bm-add" }> => o.t === "bm-add").map((o) => ({
    id: `local:${o.cid}`, locator: o.body.locator, percent: o.body.percent, label: o.body.label ?? null,
    excerpt: o.body.excerpt ?? null, page: o.body.page ?? null, pageTotal: o.body.pageTotal ?? null, createdAt: o.at,
  }) as unknown as T);
  return [...server.filter((b) => !gone.has(b.id)), ...added].sort((a, b) => a.percent - b.percent);
}

// ---- sending ----
let flushing = false;
/** Send everything queued, in order. Returns true if anything was sent (so lists should reload). */
export async function flushOutbox(): Promise<boolean> {
  if (flushing || !navigator.onLine || !load().length) return false;
  flushing = true;
  let sent = false;
  try {
    for (;;) {
      const op = load()[0];
      if (!op) break;
      try { await send(op); sent = true; }
      catch (e) {
        if (!(e instanceof ApiError)) break; // still no connection: try again later
        if (e.status === 401 || e.status >= 500) break;
        // the server refused it for good (book gone, no longer allowed, ...): drop it so it can't block the rest
      }
      save(load().slice(1));
    }
  } finally { flushing = false; }
  return sent;
}

async function highlightId(bookId: string, cfi: string): Promise<string | null> {
  const { highlights } = await api<{ highlights: Highlight[] }>(`/api/highlights?bookId=${encodeURIComponent(bookId)}`);
  return highlights.find((h) => h.cfi === cfi)?.id ?? null;
}

async function send(op: Op) {
  switch (op.t) {
    case "bm-add": await api("/api/bookmarks", { method: "POST", json: { bookId: op.bookId, ...op.body } }); break;
    case "bm-del": await api(`/api/bookmarks/${op.id}`, { method: "DELETE" }); break;
    case "hl-add": await api("/api/highlights", { method: "POST", json: { bookId: op.bookId, cfi: op.cfi, color: op.color, text: op.text } }); break;
    case "hl-patch": { const id = await highlightId(op.bookId, op.cfi); if (id) await api(`/api/highlights/${id}`, { method: "PATCH", json: { color: op.color, note: op.note } }); break; }
    case "hl-del": { const id = await highlightId(op.bookId, op.cfi); if (id) await api(`/api/highlights/${id}`, { method: "DELETE" }); break; }
  }
}
