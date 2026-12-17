import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireReady } from "../auth/middleware";
import { canSeeBook, canSeeSql } from "../access";

// Reading journal: private, dated notes about a book, in my own words. Only ever my own entries.
export const journal = new Hono<AppEnv>();
journal.use("*", requireReady);

const MAX_PER_BOOK = 500;
const body = (v: unknown) => String(v ?? "").trim().slice(0, 5000);
const shape = (r: any) => ({ id: r.id, bookId: r.book_id, body: r.body, percent: r.percent, createdAt: r.created_at, updatedAt: r.updated_at });
const COLS = "id, book_id, body, percent, created_at, updated_at";

/** Every journal entry I've written, across all my books (only books I can still open), newest first, searchable. */
journal.get("/all", async (c) => {
  const me = c.get("user");
  const PAGE = 30;
  const q = c.req.query("q")?.trim(), cur = (c.req.query("before") ?? "").split(":");
  const acc = canSeeSql(me, "b");
  const where = ["j.user_id = ?", "b.status = 'ready'", acc.sql];
  const args: unknown[] = [me.id, ...acc.args];
  const onlyBook = c.req.query("bookId");
  if (onlyBook) { where.push("j.book_id = ?"); args.push(onlyBook); }
  if (q) {
    const p = `%${q.replace(/[\\%_]/g, (m) => "\\" + m)}%`;
    where.push("(j.body LIKE ? ESCAPE '\\' OR b.title LIKE ? ESCAPE '\\')"); args.push(p, p);
  }
  if (cur.length >= 2 && Number.isFinite(Number(cur[0]))) { where.push("(j.created_at < ? OR (j.created_at = ? AND j.id < ?))"); args.push(Number(cur[0]), Number(cur[0]), cur.slice(1).join(":")); }
  const { results } = await c.env.DB.prepare(
    `SELECT j.id, j.book_id, j.body, j.percent, j.created_at, j.updated_at, b.title, b.authors
       FROM journal_entries j JOIN books b ON b.id = j.book_id WHERE ${where.join(" AND ")} ORDER BY j.created_at DESC, j.id DESC LIMIT ?`,
  ).bind(...args, PAGE + 1).all<any>();
  const page = results.slice(0, PAGE), last = page[page.length - 1];
  return c.json({
    entries: page.map((r) => ({ ...shape(r), bookTitle: r.title, bookAuthors: JSON.parse(r.authors || "[]") as string[] })),
    next: results.length > PAGE && last ? `${last.created_at}:${last.id}` : null,
  });
});

journal.get("/", async (c) => {
  const bookId = c.req.query("bookId");
  if (!bookId) return c.json({ error: "bookId is required" }, 400);
  const { results } = await c.env.DB.prepare(`SELECT ${COLS} FROM journal_entries WHERE user_id = ? AND book_id = ? ORDER BY created_at DESC, id DESC`).bind(c.get("user").id, bookId).all();
  return c.json({ entries: results.map(shape) });
});

journal.post("/", async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const text = body(b.body), me = c.get("user");
  if (!b.bookId || !text) return c.json({ error: "Write something first" }, 400);
  if (!(await canSeeBook(c.env.DB, me, String(b.bookId)))) return c.json({ error: "Book not found" }, 404);
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE user_id = ? AND book_id = ?").bind(me.id, b.bookId).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_PER_BOOK) return c.json({ error: "Too many entries for this book" }, 400);
  const pct = Number(b.percent), percent = b.percent !== null && b.percent !== undefined && Number.isFinite(pct) ? Math.min(Math.max(pct, 0), 1) : null;
  const id = crypto.randomUUID(), t = now();
  await c.env.DB.prepare("INSERT INTO journal_entries (id, user_id, book_id, body, percent, created_at, updated_at) VALUES (?,?,?,?,?,?,?)").bind(id, me.id, String(b.bookId), text, percent, t, t).run();
  const row = await c.env.DB.prepare(`SELECT ${COLS} FROM journal_entries WHERE id = ?`).bind(id).first();
  return c.json({ entry: shape(row) }, 201);
});

journal.patch("/:id", async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const text = body(b.body);
  if (!text) return c.json({ error: "Write something first" }, 400);
  const r = await c.env.DB.prepare("UPDATE journal_entries SET body = ?, updated_at = ? WHERE id = ? AND user_id = ?").bind(text, now(), c.req.param("id"), c.get("user").id).run();
  if (!r.meta.changes) return c.json({ error: "Not found" }, 404);
  const row = await c.env.DB.prepare(`SELECT ${COLS} FROM journal_entries WHERE id = ?`).bind(c.req.param("id")).first();
  return c.json({ entry: shape(row) });
});

journal.delete("/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM journal_entries WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("user").id).run();
  return c.json({ ok: true });
});
