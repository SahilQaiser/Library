import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireReady } from "../auth/middleware";

// Settings that follow a person between devices. Each setting is one key; the newest change wins.
export const prefs = new Hono<AppEnv>();
prefs.use("*", requireReady);

const FIXED = new Set(["theme", "reader.settings", "library.view", "library.group", "upload.txtLength", "stats.metric", "library.sidebar", "library.name", "quote.style", "quote.shape", "quote.own"]);
const SPLIT = /^reader\.split\.[A-Za-z0-9-]{8,64}$/; // whether a scan is shown as single pages, per book
const MAX_KEYS = 1500, MAX_VALUE = 4000;

prefs.get("/", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT key, value, updated_at FROM user_prefs WHERE user_id = ?").bind(c.get("user").id).all<{ key: string; value: string | null; updated_at: number }>();
  return c.json({ prefs: Object.fromEntries(results.map((r) => [r.key, { v: r.value, t: r.updated_at }])) });
});

/** Save changed settings: { prefs: { key: { v: string | null, t: ms } } }. A setting only changes if this is newer than what's stored. */
prefs.put("/", async (c) => {
  const b = await c.req.json<{ prefs?: Record<string, { v?: unknown; t?: unknown }> }>().catch(() => ({}) as any);
  const entries = Object.entries(b.prefs ?? {}).slice(0, 200);
  const me = c.get("user").id, limit = Date.now() + 5 * 60_000;
  const have = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM user_prefs WHERE user_id = ?").bind(me).first<{ n: number }>())?.n ?? 0;
  const stmts = []; let saved = 0;
  for (const [key, e] of entries as [string, { v?: unknown; t?: unknown } | null][]) {
    if (!(FIXED.has(key) || SPLIT.test(key))) continue;
    const v = e?.v === null ? null : typeof e?.v === "string" ? e.v : undefined;
    const t = Math.floor(Number(e?.t));
    if (v === undefined || !(t > 0) || (v !== null && v.length > MAX_VALUE)) continue;
    if (have + saved >= MAX_KEYS && v !== null) continue;
    stmts.push(c.env.DB.prepare(
      `INSERT INTO user_prefs (user_id, key, value, updated_at) VALUES (?,?,?,?)
       ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE excluded.updated_at > user_prefs.updated_at`,
    ).bind(me, key, v, Math.min(t, limit)));
    saved++;
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  return c.json({ ok: true, saved });
});
