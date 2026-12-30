import { Hono } from "hono";
import type { AppEnv } from "../env";
import { logActivity } from "../activity";
import { clip } from "../ai";
import { chapterMeta, straightQuotes } from "../../web/lib/fixchapter";

// Admin toolkit: "fix a partial book". Books we only have part of, kept one row per chapter so each request stays small
// (the free plan allows about 10 ms of CPU and 50 queries per request). Reading screenshots is done by /api/toolkit/ocr;
// lining the new text up with the chapter happens in the browser. This file only stores and serves chapters.
// Mounted under /api/toolkit/books, behind the toolkit's admin check.
export const partialBooks = new Hono<AppEnv>();

const now = () => Math.floor(Date.now() / 1000);
const MAX_BODY = 200_000; // characters in one chapter
const PER_SAVE = 25; // chapters in one save (one query each, and the free plan allows 50 per request)
const PER_EXPORT = 100;
const int = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Math.floor(Number(v)) : d);

const bookOf = (c: { env: AppEnv["Bindings"] }, id: string) => c.env.DB.prepare("SELECT id, title, author, intro FROM partial_books WHERE id = ?").bind(id).first<{ id: string; title: string; author: string; intro: string }>();

partialBooks.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT b.id, b.title, b.author, b.updated_at AS at, COUNT(c.n) AS total,
            COALESCE(SUM(c.status IN ('cut-off','preview-only','damaged')), 0) AS gaps, COALESCE(SUM(c.words), 0) AS words
     FROM partial_books b LEFT JOIN partial_chapters c ON c.book_id = b.id GROUP BY b.id ORDER BY b.updated_at DESC`).all<any>();
  return c.json({ books: results });
});

partialBooks.post("/", async (c) => {
  const b = await c.req.json<{ title?: string; author?: string; intro?: string }>().catch(() => null);
  const title = clip(b?.title, 200);
  if (!title) return c.json({ error: "Give the book a title." }, 400);
  const id = crypto.randomUUID(), t = now();
  await c.env.DB.prepare("INSERT INTO partial_books (id, title, author, intro, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, title, clip(b?.author, 200), String(b?.intro ?? "").slice(0, 5000), t, t).run();
  void logActivity(c, "toolkit.fix", { type: "setting", id: null, label: title }, "started a partial book to fix");
  return c.json({ id });
});

partialBooks.delete("/:id", async (c) => {
  const book = await bookOf(c, c.req.param("id"));
  if (!book) return c.json({ error: "No such book." }, 404);
  await c.env.DB.prepare("DELETE FROM partial_chapters WHERE book_id = ?").bind(book.id).run();
  await c.env.DB.prepare("DELETE FROM partial_books WHERE id = ?").bind(book.id).run();
  void logActivity(c, "toolkit.fix", { type: "setting", id: null, label: clip(book.title, 120) }, "deleted a partial book");
  return c.json({ ok: true });
});

// the chapter list: no text, so it stays small even for a book of 900 chapters
partialBooks.get("/:id/chapters", async (c) => {
  const book = await bookOf(c, c.req.param("id"));
  if (!book) return c.json({ error: "No such book." }, 404);
  const { results } = await c.env.DB.prepare("SELECT n, status, words, pov, updated_at AS at FROM partial_chapters WHERE book_id = ? ORDER BY n").bind(book.id).all<any>();
  return c.json({ book: { id: book.id, title: book.title, author: book.author }, chapters: results });
});

partialBooks.get("/:id/chapters/:n", async (c) => {
  const row = await c.env.DB.prepare("SELECT n, body, status, words, pov, prev_body IS NOT NULL AS hasPrev, updated_at AS at FROM partial_chapters WHERE book_id = ? AND n = ?")
    .bind(c.req.param("id"), int(c.req.param("n"), -1)).first<any>();
  if (!row) return c.json({ error: "No such chapter." }, 404);
  return c.json({ ...row, hasPrev: !!row.hasPrev });
});

// Save chapters (new or changed). The status and word count are worked out here from the text, never taken from the page.
partialBooks.put("/:id/chapters", async (c) => {
  const book = await bookOf(c, c.req.param("id"));
  if (!book) return c.json({ error: "No such book." }, 404);
  const b = await c.req.json<{ chapters?: { n?: number; body?: string }[] }>().catch(() => null);
  const list = b?.chapters;
  if (!Array.isArray(list) || !list.length) return c.json({ error: "Nothing to save." }, 400);
  if (list.length > PER_SAVE) return c.json({ error: `Save at most ${PER_SAVE} chapters at a time.` }, 400);
  const t = now(), stmts: D1PreparedStatement[] = [];
  for (const ch of list) {
    const n = int(ch.n, -1), body = typeof ch.body === "string" ? straightQuotes(ch.body.replace(/\r\n?/g, "\n")).trim() : ""; // every save, hand edits included, keeps straight quotes
    if (n < 1 || n > 100_000) return c.json({ error: "A chapter number is not valid." }, 400);
    if (body.length > MAX_BODY) return c.json({ error: `Chapter ${n} is too long to save.` }, 413);
    const m = chapterMeta(body);
    stmts.push(c.env.DB.prepare(
      `INSERT INTO partial_chapters (book_id, n, body, prev_body, status, words, pov, updated_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)
       ON CONFLICT(book_id, n) DO UPDATE SET prev_body = CASE WHEN partial_chapters.body <> excluded.body THEN partial_chapters.body ELSE partial_chapters.prev_body END,
         body = excluded.body, status = excluded.status, words = excluded.words, pov = excluded.pov, updated_at = excluded.updated_at`)
      .bind(book.id, n, body, m.status, m.words, m.pov, t));
  }
  stmts.push(c.env.DB.prepare("UPDATE partial_books SET updated_at = ? WHERE id = ?").bind(t, book.id));
  await c.env.DB.batch(stmts);
  if (list.length === 1) void logActivity(c, "toolkit.fix", { type: "setting", id: null, label: clip(book.title, 120) }, `saved chapter ${int(list[0]!.n, 0)} of a partial book`);
  return c.json({ saved: list.length });
});

// one step back: the text before the last save comes back (and the text now becomes the "before", so it can be undone again)
partialBooks.post("/:id/chapters/:n/undo", async (c) => {
  const id = c.req.param("id"), n = int(c.req.param("n"), -1);
  const row = await c.env.DB.prepare("SELECT body, prev_body FROM partial_chapters WHERE book_id = ? AND n = ?").bind(id, n).first<{ body: string; prev_body: string | null }>();
  if (!row?.prev_body) return c.json({ error: "There is no earlier version to go back to." }, 404);
  const m = chapterMeta(row.prev_body);
  await c.env.DB.prepare("UPDATE partial_chapters SET body = ?, prev_body = ?, status = ?, words = ?, pov = ?, updated_at = ? WHERE book_id = ? AND n = ?")
    .bind(row.prev_body, row.body, m.status, m.words, m.pov, now(), id, n).run();
  return c.json({ ok: true });
});

// The book back out as text, a slice at a time (the page joins the slices into one .md file)
partialBooks.get("/:id/export", async (c) => {
  const book = await bookOf(c, c.req.param("id"));
  if (!book) return c.json({ error: "No such book." }, 404);
  const from = Math.max(1, int(c.req.query("from"), 1)), to = Math.min(from + PER_EXPORT - 1, int(c.req.query("to"), from + PER_EXPORT - 1));
  const { results } = await c.env.DB.prepare("SELECT n, body FROM partial_chapters WHERE book_id = ? AND n BETWEEN ? AND ? ORDER BY n").bind(book.id, from, to).all<{ n: number; body: string }>();
  return c.json({ book: { title: book.title, author: book.author, intro: book.intro }, chapters: results });
});
