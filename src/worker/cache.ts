import type { Context } from "hono";
import type { AppEnv } from "./env";

/**
 * A small answer cache for the library's heaviest reads (book list, languages, categories, authors).
 *
 * An answer is kept per person and per URL, and is only used while the library's "books version" is the one
 * it was made under. Anything that can change what these show (uploads, edits, deletes, access, categories,
 * ratings, approvals, ...) bumps that version (see `bumpBooks`), so the next read is made fresh. The version
 * rides along on the session lookup every request already does, so checking it costs no extra database read.
 *
 * It lives in the worker's memory: each running copy keeps its own, and it is cleared whenever the worker
 * restarts. That is a free, safe speed-up, not a store the app depends on (the Cache API would be shared
 * across requests, but it does not work on workers.dev addresses).
 */
const MAX_ENTRIES = 60;
const MAX_AGE_MS = 10 * 60_000; // a safety net: nothing is served for longer than this, even if a bump were ever missed
const store = new Map<string, { v: string; at: number; body: string }>();

/** `maxAgeMs` shortens the safety net for answers that also hold things no library change announces (like reading progress). */
export async function cachedJson(c: Context<AppEnv>, make: () => Promise<unknown>, maxAgeMs = MAX_AGE_MS): Promise<Response> {
  const v = c.get("booksV");
  const key = `${c.get("user").id}|${c.req.url}`;
  const hit = store.get(key);
  if (hit && hit.v === v && Date.now() - hit.at < maxAgeMs) {
    store.delete(key); store.set(key, hit); // most recently used goes last
    return new Response(hit.body, { headers: { "content-type": "application/json", "x-cache": "hit" } });
  }
  const body = JSON.stringify(await make());
  store.delete(key);
  store.set(key, { v, at: Date.now(), body });
  while (store.size > MAX_ENTRIES) store.delete(store.keys().next().value!);
  return new Response(body, { headers: { "content-type": "application/json", "x-cache": "miss" } });
}

/** This person's reading progress changed: drop their kept answers in this worker (other copies fall back on their short age limit). */
export function forgetUser(userId: string) {
  for (const k of [...store.keys()]) if (k.startsWith(`${userId}|`)) store.delete(k);
}

/** The library changed: answers made before now are no longer used. */
export async function bumpBooks(db: D1Database) {
  await db.prepare("INSERT INTO app_flags (key, value, updated_at) VALUES ('books.v', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(crypto.randomUUID(), Math.floor(Date.now() / 1000)).run();
}
