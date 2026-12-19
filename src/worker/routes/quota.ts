import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireAdmin, requireReady } from "../auth/middleware";
import { logActivity } from "../activity";

// Open uploads (experimental): an admin can let every member upload. Each member then has a storage limit,
// 100 MB unless an admin sets another, and can ask for more. Admins are never limited.
export const quota = new Hono<AppEnv>();
quota.use("*", requireReady);

export const FLAG = "uploads.global";
export const DEFAULT_QUOTA = 100 * 1024 * 1024;
/** An unfinished upload nobody touched for this long no longer holds space. */
const STALE_PENDING_SECONDS = 15 * 60;

/** Bytes of books this person has uploaded (published, or in progress and not abandoned). `exceptSha` leaves out a book being re-registered. */
export async function usedBytes(db: D1Database, userId: string, exceptSha = ""): Promise<number> {
  const r = await db.prepare("SELECT COALESCE(SUM(size_bytes), 0) AS n FROM books WHERE uploaded_by = ? AND sha256 != ? AND (status = 'ready' OR updated_at > ?)")
    .bind(userId, exceptSha, now() - STALE_PENDING_SECONDS).first<{ n: number }>();
  return r?.n ?? 0;
}

export async function limitBytes(db: D1Database, userId: string): Promise<number> {
  const r = await db.prepare("SELECT quota_bytes AS q FROM users WHERE id = ?").bind(userId).first<{ q: number | null }>();
  return r?.q ?? DEFAULT_QUOTA;
}

/** Your space: used, limit (null = no limit, for admins) and whether a request for more is waiting. */
quota.get("/", async (c) => {
  const me = c.get("user");
  const open = await c.env.DB.prepare("SELECT note, created_at AS at FROM quota_requests WHERE user_id = ? AND status = 'open' ORDER BY created_at DESC LIMIT 1")
    .bind(me.id).first<{ note: string | null; at: number }>();
  return c.json({ used: await usedBytes(c.env.DB, me.id), limit: me.role === "admin" ? null : await limitBytes(c.env.DB, me.id), request: open ?? null });
});

quota.post("/request", async (c) => {
  const me = c.get("user");
  if (me.role === "admin") return c.json({ error: "Admins have no limit" }, 400);
  const b = await c.req.json<{ note?: string }>().catch(() => ({}) as any);
  const note = String(b.note ?? "").replace(/\s+/g, " ").trim().slice(0, 500) || null;
  const open = await c.env.DB.prepare("SELECT 1 FROM quota_requests WHERE user_id = ? AND status = 'open'").bind(me.id).first();
  if (open) return c.json({ error: "You already asked. An admin will look at it." }, 409);
  await c.env.DB.prepare("INSERT INTO quota_requests (id, user_id, note, created_at) VALUES (?,?,?,?)").bind(crypto.randomUUID(), me.id, note, now()).run();
  return c.json({ ok: true }, 201);
});

// ---- admin: the switch ----
quota.get("/admin", requireAdmin, async (c) => {
  const on = (await c.env.DB.prepare("SELECT value FROM app_flags WHERE key = ?").bind(FLAG).first<{ value: string }>())?.value === "1";
  const n = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM quota_requests WHERE status = 'open'").first<{ n: number }>())?.n ?? 0;
  return c.json({ enabled: on, defaultBytes: DEFAULT_QUOTA, openRequests: n });
});

quota.put("/admin", requireAdmin, async (c) => {
  const b = await c.req.json<{ enabled?: boolean }>().catch(() => ({}) as any);
  if (typeof b.enabled !== "boolean") return c.json({ error: "Expected enabled: true or false" }, 400);
  await c.env.DB.prepare("INSERT INTO app_flags (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(FLAG, b.enabled ? "1" : "0", now()).run();
  void logActivity(c, "uploads.global", { type: "setting", id: FLAG, label: "Uploads for everyone" }, b.enabled ? "turned on" : "turned off");
  return c.json({ ok: true });
});
