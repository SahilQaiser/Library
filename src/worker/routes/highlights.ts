import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireReady } from "../auth/middleware";
import { canSeeBook, canSeeSql } from "../access";

// Highlights and notes are private to their owner.
export const highlights = new Hono<AppEnv>();
highlights.use("*", requireReady);

const COLORS = ["yellow", "green", "blue", "pink"] as const;
const MAX_PER_BOOK = 2000;
const clip = (v: unknown, n: number) => { const s = String(v ?? "").trim().slice(0, n); return s || null; };

const shape = (r: any) => ({ id: r.id, bookId: r.book_id, cfi: r.cfi, color: r.color, text: r.text, note: r.note, createdAt: r.created_at, updatedAt: r.updated_at });
const COLS = "id, book_id, cfi, color, text, note, created_at, updated_at";

/** Every highlight and note I've made, across all my books (only books I can still open), newest first. */
highlights.get("/all", async (c) => {
  const me = c.get("user");
  const PAGE = 40;
  const q = c.req.query("q")?.trim(), color = c.req.query("color"), cur = (c.req.query("before") ?? "").split(":");
  const acc = canSeeSql(me, "b");
  const where = ["h.user_id = ?", "b.status = 'ready'", acc.sql];
  const args: unknown[] = [me.id, ...acc.args];
  if (COLORS.includes(color as any)) { where.push("h.color = ?"); args.push(color); }
  if (c.req.query("notes") === "1") where.push("h.note IS NOT NULL");
  const onlyBook = c.req.query("bookId");
  if (onlyBook) { where.push("h.book_id = ?"); args.push(onlyBook); }
  if (q) {
    const p = `%${q.replace(/[\\%_]/g, (m) => "\\" + m)}%`;
    where.push("(h.text LIKE ? ESCAPE '\\' OR h.note LIKE ? ESCAPE '\\' OR b.title LIKE ? ESCAPE '\\')"); args.push(p, p, p);
  }
  if (cur.length >= 2 && Number.isFinite(Number(cur[0]))) { where.push("(h.updated_at < ? OR (h.updated_at = ? AND h.id < ?))"); args.push(Number(cur[0]), Number(cur[0]), cur.slice(1).join(":")); }
  const { results } = await c.env.DB.prepare(
    `SELECT h.id, h.book_id, h.cfi, h.color, h.text, h.note, h.created_at, h.updated_at, b.title, b.authors
       FROM highlights h JOIN books b ON b.id = h.book_id WHERE ${where.join(" AND ")} ORDER BY h.updated_at DESC, h.id DESC LIMIT ?`,
  ).bind(...args, PAGE + 1).all<any>();
  const page = results.slice(0, PAGE), last = page[page.length - 1];
  return c.json({
    highlights: page.map((r) => ({ ...shape(r), bookTitle: r.title, bookAuthors: JSON.parse(r.authors || "[]") as string[] })),
    next: results.length > PAGE && last ? `${last.updated_at}:${last.id}` : null,
  });
});

/** One of my highlights, picked for the day (the same one all day, a new one tomorrow). `day` is my local date. */
highlights.get("/daily", async (c) => {
  const me = c.get("user");
  const day = c.req.query("day") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return c.json({ error: "Pick a day" }, 400);
  const acc = canSeeSql(me, "b");
  const from = `FROM highlights h JOIN books b ON b.id = h.book_id WHERE h.user_id = ? AND h.text IS NOT NULL AND b.status = 'ready' AND ${acc.sql}`;
  const n = (await c.env.DB.prepare(`SELECT COUNT(*) AS n ${from}`).bind(me.id, ...acc.args).first<{ n: number }>())?.n ?? 0;
  if (!n) return c.json({ highlight: null });
  let seed = 0;
  for (const ch of `${me.id}|${day}`) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const r = await c.env.DB.prepare(
    `SELECT h.id, h.book_id, h.cfi, h.color, h.text, h.note, h.created_at, h.updated_at, b.title, b.authors ${from} ORDER BY h.id LIMIT 1 OFFSET ?`,
  ).bind(me.id, ...acc.args, seed % n).first<any>();
  return c.json({ highlight: r ? { ...shape(r), bookTitle: r.title, bookAuthors: JSON.parse(r.authors || "[]") as string[] } : null });
});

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
