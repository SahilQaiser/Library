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
 * Lookup order: this worker's memory, then the Cloudflare Cache API (shared by every copy of the worker in
 * the same data centre, and it survives restarts; it only works on a custom domain, not workers.dev, where
 * it quietly does nothing), then (for `shared` answers) a database row, then the real calculation.
 * It is a speed-up, never a store the app depends on: any failure just falls through to the next step.
 * The books version is part of the Cache API key, so a bump orphans old entries; they expire on their own.
 */
const MAX_ENTRIES = 60;
const MAX_AGE_MS = 10 * 60_000; // a safety net: nothing is served for longer than this, even if a bump were ever missed
const store = new Map<string, { v: string; at: number; body: string }>();

export function edgeCache(): Cache | null {
  try { return (caches as unknown as { default?: Cache }).default ?? null; } catch { return null; }
}

/** `maxAgeMs` shortens the safety net for answers that also hold things no library change announces (like reading progress). */
export async function cachedJson(c: Context<AppEnv>, make: () => Promise<unknown>, maxAgeMs = MAX_AGE_MS, opts: { shared?: boolean } = {}): Promise<Response> {
  const v = c.get("booksV");
  const key = `${c.get("user").id}|${c.req.url}`;
  const reply = (body: string, how: string) => new Response(body, { headers: { "content-type": "application/json", "x-cache": how } });
  const keep = (body: string, at: number) => {
    store.delete(key);
    store.set(key, { v, at, body });
    while (store.size > MAX_ENTRIES) store.delete(store.keys().next().value!);
  };
  const hit = store.get(key);
  if (hit && hit.v === v && Date.now() - hit.at < maxAgeMs) {
    store.delete(key); store.set(key, hit); // most recently used goes last
    return reply(hit.body, "hit");
  }
  // The Cache API: shared across copies of the worker and restarts. The version in the key retires stale answers.
  // Answers with a shortened age limit hold per-person progress that `forgetUser` must be able to drop at once; entries here can't be deleted by pattern, so they stay out.
  const edge = maxAgeMs === MAX_AGE_MS ? edgeCache() : null;
  const edgeKey = new Request(`https://answers.internal/${encodeURIComponent(v)}/${encodeURIComponent(c.get("user").id)}/${encodeURIComponent(c.req.url)}`);
  if (edge) {
    const got = await edge.match(edgeKey).catch(() => undefined);
    if (got) {
      const at = Number(got.headers.get("x-at"));
      if (at && Date.now() - at < maxAgeMs) { const body = await got.text(); keep(body, at); return reply(body, "edge"); }
    }
  }
  const toEdge = (body: string, at: number) => {
    if (!edge) return;
    const put = edge.put(edgeKey, new Response(body, { headers: { "content-type": "application/json", "x-at": String(at), "cache-control": `max-age=${Math.max(1, Math.ceil(maxAgeMs / 1000))}` } })).catch(() => {});
    try { c.executionCtx.waitUntil(put); } catch { /* no execution context (tests): the put still runs */ }
  };
  // `shared`: another copy of the worker may already have worked this out. One row to read, instead of the whole calculation.
  if (opts.shared) {
    const row = await c.env.DB.prepare("SELECT body, at FROM answer_cache WHERE key = ? AND v = ?").bind(key, v).first<{ body: string; at: number }>().catch(() => null);
    if (row && Date.now() - row.at * 1000 < maxAgeMs) { keep(row.body, row.at * 1000); toEdge(row.body, row.at * 1000); return reply(row.body, "shared"); }
  }
  const body = JSON.stringify(await make());
  const now = Date.now();
  keep(body, now);
  toEdge(body, now);
  if (opts.shared) {
    await c.env.DB.prepare("INSERT INTO answer_cache (key, v, at, body) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET v = excluded.v, at = excluded.at, body = excluded.body")
      .bind(key, v, Math.floor(Date.now() / 1000), body).run().catch(() => {});
  }
  return reply(body, "miss");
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

/**
 * Keeps a stored file's answer (a cover, a link-preview picture) in the Cache API under `key`, which must name immutable
 * content (a cover's storage key changes whenever the cover does). The caller has ALREADY checked this person may see it:
 * this only saves the storage read and any image work, never the access check. The headers the caller set are kept aside
 * and put back on the way out, because the Cache API will not keep a `private` response.
 */
export async function edgeFile(c: Context<AppEnv>, key: string, make: () => Promise<Response | null>): Promise<Response | null> {
  const edge = edgeCache();
  if (!edge) return make();
  const req = new Request(`https://files.internal/${encodeURIComponent(key)}`);
  const got = await edge.match(req).catch(() => undefined);
  if (got) {
    const h = new Headers(got.headers);
    h.set("cache-control", h.get("x-cc") ?? "private, max-age=3600");
    h.delete("x-cc");
    h.set("x-cache", "edge");
    return new Response(got.body, { headers: h });
  }
  const res = await make();
  if (!res || !res.ok) return res;
  const h = new Headers(res.headers);
  h.set("x-cc", h.get("cache-control") ?? "");
  h.set("cache-control", "public, max-age=86400");
  const put = edge.put(req, new Response(res.clone().body, { headers: h })).catch(() => {});
  try { c.executionCtx.waitUntil(put); } catch { /* no execution context (tests) */ }
  return res;
}
