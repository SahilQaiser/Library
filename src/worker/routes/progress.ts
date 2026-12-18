import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireReady } from "../auth/middleware";
import { canSeeBook, canSeeSql } from "../access";

export const progress = new Hono<AppEnv>();
progress.use("*", requireReady);

/** Books the user has started. ?status=reading (default, unfinished) or ?status=finished (>= 98%). */
progress.get("/", async (c) => {
  const finished = c.req.query("status") === "finished";
  const limit = c.req.query("status") ? 200 : 12;
  const acc = canSeeSql(c.get("user"), "b");
  const { results } = await c.env.DB.prepare(
    `SELECT b.visibility, b.id, b.title, b.authors, b.series, b.series_index, b.description, b.language, b.publisher, b.format,
            b.size_bytes, CASE WHEN b.cover_key IS NULL THEN 0 ELSE 1 END AS has_cover, b.cover_v, b.added_at, p.percent
       FROM progress p JOIN books b ON b.id = p.book_id
      WHERE p.user_id = ? AND b.status = 'ready' AND p.percent ${finished ? ">=" : "<"} 0.98 AND ${acc.sql}
      ORDER BY p.updated_at DESC LIMIT ?`,
  ).bind(c.get("user").id, ...acc.args, limit).all();
  return c.json({
    books: results.map((r: any) => ({
      id: r.id, title: r.title, authors: JSON.parse(r.authors || "[]"), series: r.series, seriesIndex: r.series_index,
      description: r.description, language: r.language, publisher: r.publisher, format: r.format,
      sizeBytes: r.size_bytes, hasCover: !!r.has_cover, coverV: Number(r.cover_v ?? 0), addedAt: r.added_at, percent: r.percent, visibility: r.visibility,
    })),
  });
});

/** Start many books over at once: forget my reading position in each (only ever my own rows). */
progress.post("/reset", async (c) => {
  const b = await c.req.json<{ bookIds?: unknown }>().catch(() => ({}) as any);
  const ids = Array.isArray(b.bookIds) ? [...new Set(b.bookIds.filter((x: unknown): x is string => typeof x === "string"))] : [];
  if (!ids.length || ids.length > 500) return c.json({ error: "Pick between 1 and 500 books" }, 400);
  const uid = c.get("user").id;
  let reset = 0;
  for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50);
    const r = await c.env.DB.prepare(`DELETE FROM progress WHERE user_id = ? AND book_id IN (${part.map(() => "?").join(",")})`).bind(uid, ...part).run();
    reset += r.meta.changes ?? 0;
  }
  return c.json({ reset });
});

/**
 * "I've read this" without reading it here (a paper copy, or long ago): record 100% for me. The empty locator marks it
 * as hand-set, so the book still opens at the start. Books come off my "Want to Read" list, since that's done now.
 */
progress.post("/mark-read", async (c) => {
  const b = await c.req.json<{ bookIds?: unknown }>().catch(() => ({}) as any);
  const ids = Array.isArray(b.bookIds) ? [...new Set(b.bookIds.filter((x: unknown): x is string => typeof x === "string"))] : [];
  if (!ids.length || ids.length > 500) return c.json({ error: "Pick between 1 and 500 books" }, 400);
  const me = c.get("user"), t = now();
  const acc = canSeeSql(me, "b");
  const ok: string[] = [];
  for (let i = 0; i < ids.length; i += 40) {
    const part = ids.slice(i, i + 40);
    const { results } = await c.env.DB.prepare(`SELECT b.id FROM books b WHERE b.status = 'ready' AND b.id IN (${part.map(() => "?").join(",")}) AND ${acc.sql}`)
      .bind(...part, ...acc.args).all<{ id: string }>();
    ok.push(...results.map((r) => r.id));
  }
  for (let i = 0; i < ok.length; i += 40) {
    const part = ok.slice(i, i + 40);
    await c.env.DB.batch([
      ...part.map((id) => c.env.DB.prepare(
        `INSERT INTO progress (user_id, book_id, locator, percent, device, updated_at) VALUES (?,?,'',1,NULL,?)
         ON CONFLICT(user_id, book_id) DO UPDATE SET locator = '', percent = 1, updated_at = excluded.updated_at WHERE progress.percent < 0.98`).bind(me.id, id, t)),
      c.env.DB.prepare(
        `DELETE FROM shelf_books WHERE book_id IN (${part.map(() => "?").join(",")})
           AND shelf_id IN (SELECT id FROM shelves WHERE user_id = ? AND name = 'Want to Read')`).bind(...part, me.id),
    ]);
  }
  return c.json({ marked: ok.length });
});

progress.get("/:bookId", async (c) => {
  const r = await c.env.DB.prepare("SELECT locator, percent, device, updated_at FROM progress WHERE user_id = ? AND book_id = ?")
    .bind(c.get("user").id, c.req.param("bookId")).first();
  return c.json({ progress: r ? { locator: r.locator, percent: r.percent, device: r.device, updatedAt: r.updated_at } : null });
});

progress.put("/:bookId", async (c) => {
  const b = await c.req.json<{ locator?: string; percent?: number; device?: string; updatedAt?: number; page?: number; pageTotal?: number; chapter?: string }>().catch(() => ({}) as any);
  const locator = String(b.locator ?? "");
  const percent = Number(b.percent);
  if (!locator || locator.length > 2000 || !Number.isFinite(percent)) return c.json({ error: "Invalid progress" }, 400);
  if (!(await canSeeBook(c.env.DB, c.get("user"), c.req.param("bookId")))) return c.json({ error: "Not found" }, 404);
  const updatedAt = Math.min(Number(b.updatedAt) || now(), now() + 60);
  // the page and chapter, as the reader showed them (optional; for the admins' view of who is where)
  const whole = (v: unknown) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 && n < 100000 ? n : null; };
  const page = whole(b.page), pageTotal = whole(b.pageTotal), chapter = String(b.chapter ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || null;
  // last-write-wins on client timestamp
  await c.env.DB.prepare(
    `INSERT INTO progress (user_id, book_id, locator, percent, device, updated_at, page, page_total, chapter) VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(user_id, book_id) DO UPDATE SET locator = excluded.locator, percent = excluded.percent,
       device = excluded.device, updated_at = excluded.updated_at, page = excluded.page, page_total = excluded.page_total, chapter = excluded.chapter WHERE excluded.updated_at >= progress.updated_at`,
  ).bind(c.get("user").id, c.req.param("bookId"), locator, Math.min(Math.max(percent, 0), 1), String(b.device ?? "").slice(0, 80) || null, updatedAt, page, pageTotal, chapter).run();
  return c.json({ ok: true });
});

/** Start the book over: forget my reading position in it (bookmarks and highlights are kept). */
progress.delete("/:bookId", async (c) => {
  await c.env.DB.prepare("DELETE FROM progress WHERE user_id = ? AND book_id = ?").bind(c.get("user").id, c.req.param("bookId")).run();
  return c.json({ ok: true });
});
