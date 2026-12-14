import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireAdmin, requireReady } from "../auth/middleware";
import { labelOf, logActivity } from "../activity";

// Book requests: members ask, admins answer. A member only ever sees their own.
export const requests = new Hono<AppEnv>();
requests.use("*", requireReady);

const MAX_OPEN_PER_USER = 20;
const STATUSES = ["open", "added", "declined"] as const;
const clip = (v: unknown, n: number) => { const s = String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n); return s || null; };

const shape = (r: any, admin: boolean) => ({
  id: r.id, title: r.title, author: r.author, note: r.note, status: r.status, adminNote: r.admin_note,
  createdAt: r.created_at, updatedAt: r.updated_at,
  ...(admin ? { requester: r.name?.trim() || r.email } : {}),
});

requests.get("/", async (c) => {
  const me = c.get("user");
  const admin = me.role === "admin";
  const all = admin && c.req.query("scope") === "all";
  const status = c.req.query("status");
  const where: string[] = [];
  const args: unknown[] = [];
  if (!all) { where.push("r.user_id = ?"); args.push(me.id); }
  if (status && (STATUSES as readonly string[]).includes(status)) { where.push("r.status = ?"); args.push(status); }
  const { results } = await c.env.DB.prepare(
    `SELECT r.*, u.name, u.email FROM book_requests r JOIN users u ON u.id = r.user_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY (r.status = 'open') DESC, r.created_at DESC LIMIT 300`,
  ).bind(...args).all();
  return c.json({ requests: results.map((r) => shape(r, all)) });
});

/** How many requests are waiting for an answer (admins only; others get 0). */
requests.get("/open-count", async (c) => {
  if (c.get("user").role !== "admin") return c.json({ count: 0 });
  const r = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM book_requests WHERE status = 'open'").first<{ n: number }>();
  return c.json({ count: r?.n ?? 0 });
});

requests.post("/", async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const title = clip(b.title, 200);
  if (!title) return c.json({ error: "Please enter the book's title" }, 400);
  const me = c.get("user").id;
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM book_requests WHERE user_id = ? AND status = 'open'").bind(me).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_OPEN_PER_USER) return c.json({ error: "You have too many open requests. Please wait for some to be answered." }, 429);
  const t = now();
  const id = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO book_requests (id, user_id, title, author, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?)")
    .bind(id, me, title, clip(b.author, 200), clip(b.note, 1000), t, t).run();
  return c.json({ id }, 201);
});

requests.patch("/:id", requireAdmin, async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (b.status !== undefined) {
    if (!(STATUSES as readonly string[]).includes(b.status)) return c.json({ error: "Invalid status" }, 400);
    sets.push("status = ?"); vals.push(b.status);
  }
  if (b.adminNote !== undefined) { sets.push("admin_note = ?"); vals.push(clip(b.adminNote, 500)); }
  if (!sets.length) return c.json({ error: "Nothing to update" }, 400);
  sets.push("updated_at = ?"); vals.push(now());
  const res = await c.env.DB.prepare(`UPDATE book_requests SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, c.req.param("id")).run();
  if (!res.meta.changes) return c.json({ error: "Not found" }, 404);
  void logActivity(c, "request.update", { type: "request", id: c.req.param("id"), label: await labelOf(c, "book_requests", c.req.param("id")) }, b.status ?? "note");
  return c.json({ ok: true });
});

/** Withdraw my own open request (admins can remove any). */
requests.delete("/:id", async (c) => {
  const me = c.get("user");
  const res = me.role === "admin"
    ? await c.env.DB.prepare("DELETE FROM book_requests WHERE id = ?").bind(c.req.param("id")).run()
    : await c.env.DB.prepare("DELETE FROM book_requests WHERE id = ? AND user_id = ? AND status = 'open'").bind(c.req.param("id"), me.id).run();
  return res.meta.changes ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404);
});
