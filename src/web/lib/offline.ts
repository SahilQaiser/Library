import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { notifyUnauthorized, type Book } from "./api";
import { readWithProgress } from "./download";

/**
 * Offline reading. A book is "saved" when its file is in the `offline-books` cache; the service worker
 * (scripts/sw.template.js) serves /files/:id and /covers/:id from there, and keeps the last good answer of
 * read-only API calls so the library, book pages and reading progress still open without a network.
 */
const BOOKS = "offline-books";
const API_CACHE = "api-cache";

export const offlineSupported = () => typeof caches !== "undefined" && "serviceWorker" in navigator;

export async function savedIds(): Promise<Set<string>> {
  if (!offlineSupported()) return new Set();
  const keys = await (await caches.open(BOOKS)).keys();
  return new Set(keys.map((k) => new URL(k.url).pathname).filter((p) => p.startsWith("/files/")).map((p) => p.slice("/files/".length)));
}

/** Download a book (and its cover and details) onto this device. */
export async function saveBook(book: Book, onProgress: (fraction: number) => void): Promise<void> {
  const cache = await caches.open(BOOKS);
  const res = await fetch(`/files/${book.id}?download=1`, { cache: "no-store" }); // ?download=1 goes past the saved copy, to the server
  if (res.status === 401) { notifyUnauthorized(); throw new Error("Please sign in again"); }
  if (!res.ok) throw new Error("Could not download the book");
  const blob = await readWithProgress(res, book.sizeBytes, onProgress, () => false);
  if (!blob) throw new Error("Download cancelled");
  try {
    await cache.put(`/files/${book.id}`, new Response(blob, { headers: { "content-type": res.headers.get("content-type") ?? "application/octet-stream", "x-file-v": String(book.fileV ?? 0) } }));
  } catch {
    throw new Error("Not enough storage space on this device");
  }
  if (book.hasCover) {
    try { const c = await fetch(`/covers/${book.id}`); if (c.ok) await cache.put(`/covers/${book.id}`, c); } catch { /* the book works without its cover */ }
  }
  // keep a copy of what the reader and the offline page ask for, so they work with no network
  // (written here directly: the service worker may not control this page yet on a first visit)
  await warmApi([
    "/api/auth/me", `/api/books/${book.id}`, `/api/progress/${book.id}`,
    `/api/bookmarks?bookId=${book.id}`, `/api/highlights?bookId=${book.id}`,
  ]);
  void navigator.storage?.persist?.(); // ask the browser not to clear saved books when space runs low
}

/** If the copy saved on this device is older than the book's current file (it was replaced), save the new one. True if it did. */
export async function refreshStaleOffline(book: Book): Promise<boolean> {
  if (!offlineSupported() || !navigator.onLine) return false;
  const hit = await (await caches.open(BOOKS)).match(`/files/${book.id}`);
  if (!hit || (hit.headers.get("x-file-v") ?? "0") === String(book.fileV ?? 0)) return false;
  try { await saveBook(book, () => {}); return true; } catch { return false; }
}

/** Fetch these read-only API paths and keep the answers for when the network is gone. */
export async function warmApi(paths: string[]): Promise<void> {
  if (typeof caches === "undefined") return;
  const cache = await caches.open(API_CACHE);
  await Promise.allSettled(paths.map(async (p) => { const r = await fetch(p); if (r.ok) await cache.put(p, r); }));
}

export async function removeBook(id: string): Promise<void> {
  const cache = await caches.open(BOOKS);
  await cache.delete(`/files/${id}`);
  await cache.delete(`/covers/${id}`);
}

/** Forget everything kept for offline use (signing out, or switching accounts). */
export async function clearOfflineData(): Promise<void> {
  if (typeof caches === "undefined") return;
  await Promise.all([caches.delete(BOOKS), caches.delete(API_CACHE)]).catch(() => {});
  localStorage.removeItem(QUEUE);
  localStorage.removeItem("outbox.v1");
  localStorage.removeItem("auth.lastUser");
  localStorage.removeItem("stats.pending.v1");
}

export const useOnline = () => {
  const [on, setOn] = useState(() => navigator.onLine);
  useEffect(() => {
    const up = () => setOn(true), down = () => setOn(false);
    window.addEventListener("online", up); window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);
  return on;
};

/** The set of saved book ids; `refresh` after saving or removing one. */
export function useSavedBooks() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["offline-saved"], queryFn: savedIds, staleTime: Infinity, gcTime: Infinity, networkMode: "always" });
  return { ids: q.data ?? new Set<string>(), loading: q.isLoading, refresh: () => qc.invalidateQueries({ queryKey: ["offline-saved"] }) };
}

// ---- reading progress that couldn't be sent (no network) is kept and sent later ----
const QUEUE = "progress.queue";
type Queued = Record<string, { locator: string; percent: number; updatedAt: number; device?: string; page?: number; pageTotal?: number; chapter?: string }>;
const readQueue = (): Queued => { try { return JSON.parse(localStorage.getItem(QUEUE) ?? "{}"); } catch { return {}; } };
const writeQueue = (q: Queued) => { try { localStorage.setItem(QUEUE, JSON.stringify(q)); } catch { /* storage full: progress will sync next time */ } };

/** Drop any reading position waiting to be sent for this book (it was just reset). */
export function forgetQueuedProgress(bookId: string) { const q = readQueue(); if (q[bookId]) { delete q[bookId]; writeQueue(q); } }

export const queuedProgress = (bookId: string) => readQueue()[bookId] ?? null;

/** Send reading progress; if the network is unavailable, remember it and retry when it returns. */
export async function sendProgress(bookId: string, body: { locator: string; percent: number; updatedAt: number; device?: string; page?: number; pageTotal?: number; chapter?: string }, keepalive = false) {
  try {
    const r = await fetch(`/api/progress/${bookId}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive });
    if (r.status === 401) { notifyUnauthorized(); return; }
    if (r.status >= 500) throw new Error("server");
    const q = readQueue();
    if (q[bookId] && q[bookId]!.updatedAt <= body.updatedAt) { delete q[bookId]; writeQueue(q); }
  } catch {
    const q = readQueue();
    if (!q[bookId] || q[bookId]!.updatedAt <= body.updatedAt) { q[bookId] = body; writeQueue(q); }
  }
}

export async function replayProgress() {
  const q = readQueue();
  for (const [id, body] of Object.entries(q)) await sendProgress(id, body);
}

/** After a cover is replaced or removed: bring the copy saved for offline reading (if there is one) up to date. */
export async function refreshOfflineCover(bookId: string, hasCover: boolean): Promise<void> {
  try {
    const cache = await caches.open(BOOKS);
    if (!(await cache.match(`/covers/${bookId}`, { ignoreVary: true }))) return;
    if (!hasCover) { await cache.delete(`/covers/${bookId}`); return; }
    const r = await fetch(`/covers/${bookId}`, { cache: "no-store" });
    if (r.ok) await cache.put(`/covers/${bookId}`, r);
  } catch { /* the saved cover is just a little out of date */ }
}
