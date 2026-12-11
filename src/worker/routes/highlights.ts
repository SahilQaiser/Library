import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireReady } from "../auth/middleware";
import { canSeeBook } from "../access";

// Highlights and notes are private to their owner.
export const highlights = new Hono<AppEnv>();
highlights.use("*", requireReady);

const COLORS = ["yellow", "green", "blue", "pink"] as const;
const MAX_PER_BOOK = 2000;
const clip = (v: unknown, n: number) => { const s = String(v ?? "").trim().slice(0, n); return s || null; };

const shape = (r: any) => ({ id: r.id, bookId: r.book_id, cfi: r.cfi, color: r.color, text: r.text, note: r.note, createdAt: r.created_at, updatedAt: r.updated_at });
const COLS = "id, book_id, cfi, color, text, note, created_at, updated_at";

highlights.get("/", async (c) => {
  const bookId = c.req.query("bookId");
  if (!bookId) return c.json({ error: "bookId is required" }, 400);
  const { results } = await c.env.DB.prepare(`SELECT ${COLS} FROM highlights WHERE user_id = ? AND book_id = ? ORDER BY created_at`)
    .bind(c.get("user").id, bookId).all();
  return c.json({ highlights: results.map(shape) });
});

/** Create a highlight, or recolour/re-note the existing one on the same range. */
highlights.post("/", async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const cfi = String(b.cfi ?? "");
  if (!b.bookId || !cfi || cfi.length > 2000 || !(cfi.startsWith("epubcfi(") || /^pdf:\d+:\d+:\d+$/.test(cfi))) return c.json({ error: "Invalid highlight" }, 400);
  const color = COLORS.includes(b.color) ? b.color : "yellow";
  const me = c.get("user").id;
  if (!(await canSeeBook(c.env.DB, c.get("user"), String(b.bookId)))) return c.json({ error: "Book not found" }, 404);
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM highlights WHERE user_id = ? AND book_id = ?").bind(me, b.bookId).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_PER_BOOK) return c.json({ error: "Too many highlights in this book" }, 400);
  const t = now();
  await c.env.DB.prepare(
    `INSERT INTO highlights (id, user_id, book_id, cfi, color, text, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(user_id, book_id, cfi) DO UPDATE SET color = excluded.color, updated_at = excluded.updated_at`,
  ).bind(crypto.randomUUID(), me, String(b.bookId), cfi, color, clip(b.text, 2000), clip(b.note, 2000), t, t).run();
  const row = await c.env.DB.prepare(`SELECT ${COLS} FROM highlights WHERE user_id = ? AND book_id = ? AND cfi = ?`).bind(me, String(b.bookId), cfi).first();
  return c.json({ highlight: shape(row) }, 201);
});

highlights.patch("/:id", async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (b.color !== undefined) {
    if (!COLORS.includes(b.color)) return c.json({ error: "Invalid color" }, 400);
    sets.push("color = ?"); vals.push(b.color);
  }
  if (b.note !== undefined) { sets.push("note = ?"); vals.push(clip(b.note, 2000)); }
  if (!sets.length) return c.json({ error: "Nothing to update" }, 400);
  sets.push("updated_at = ?"); vals.push(now());
  const res = await c.env.DB.prepare(`UPDATE highlights SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`).bind(...vals, c.req.param("id"), c.get("user").id).run();
  return res.meta.changes ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404);
});

highlights.delete("/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM highlights WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("user").id).run();
  return c.json({ ok: true });
});
