import type { Context } from "hono";
import type { AppEnv } from "./env";
import { now } from "./auth/session";

const KEEP_SECONDS = 365 * 24 * 3600;
const clip = (v: string | null | undefined, n: number) => (v ? v.slice(0, n) : null);

/**
 * Write one line to the admin activity log. Runs after the response is sent and can never make the action itself fail.
 * `action` is "<group>.<verb>" (book.edit, user.update, ...).
 */
export function logActivity(
  c: Context<AppEnv>, action: string,
  target?: { type: string; id?: string | null; label?: string | null }, detail?: string | null,
) {
  const u = c.get("user");
  const t = now();
  const work = (async () => {
    try {
      await c.env.DB.prepare("INSERT INTO activity_log (id, at, actor_id, actor_name, action, target_type, target_id, target_label, detail) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(), t, u.id, u.name || u.email, action, target?.type ?? null, target?.id ?? null, clip(target?.label, 200), clip(detail, 3000)).run();
      if (Math.random() < 0.05) await c.env.DB.prepare("DELETE FROM activity_log WHERE at < ?").bind(t - KEEP_SECONDS).run();
    } catch (e) { console.error("activity log failed", e); }
  })();
  try { c.executionCtx.waitUntil(work); } catch { /* no execution context (tests): the write still runs */ }
  return work;
}

/** One change to show in the log as "field: before → after". `t` names the book when one log line covers many. */
export interface Change { f: string; a: string | null; b: string | null; t?: string }
const short = (x: unknown): string | null => { if (x === null || x === undefined || x === "") return null; const s = String(x).replace(/\s+/g, " ").trim(); return s.length > 60 ? s.slice(0, 59) + "…" : s; };
/** The detail text for an edit: the first few changes with their old and new values, and how many more there were. The page reads this back. */
export function changeDetail(changes: Change[], total = changes.length): string {
  const shown = changes.slice(0, 8).map((x) => ({ t: x.t ? short(x.t) ?? undefined : undefined, f: x.f, a: short(x.a), b: short(x.b) }));
  return JSON.stringify({ c: shown, more: Math.max(0, total - shown.length) });
}

/** A name to put in the log: the title/name/email of a row, or null if it's gone. */
export async function labelOf(c: Context<AppEnv>, table: "books" | "bundles" | "categories" | "users" | "book_requests", id: string): Promise<string | null> {
  const col = table === "users" ? "email" : table === "categories" ? "name" : "title";
  const row = await c.env.DB.prepare(`SELECT ${col} AS l FROM ${table} WHERE id = ?`).bind(id).first<{ l: string }>();
  return row?.l ?? null;
}
