import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireReady } from "../auth/middleware";
import { canSeeBook } from "../access";

export const bookmarks = new Hono<AppEnv>();
bookmarks.use("*", requireReady);

const shape = (r: any) => ({
  id: r.id, bookId: r.book_id, locator: r.locator, percent: r.percent,
  label: r.label, excerpt: r.excerpt, page: r.page, pageTotal: r.page_total, createdAt: r.created_at,
});

bookmarks.get("/", async (c) => {
  const bookId = c.req.query("bookId");
  if (!bookId) return c.json({ error: "bookId is required" }, 400);
  const { results } = await c.env.DB.prepare(
    "SELECT id, book_id, locator, percent, label, excerpt, page, page_total, created_at FROM bookmarks WHERE user_id = ? AND book_id = ? ORDER BY percent",
  ).bind(c.get("user").id, bookId).all();
  return c.json({ bookmarks: results.map(shape) });
});

bookmarks.post("/", async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const locator = String(b.locator ?? "");
  const percent = Number(b.percent);
  if (!b.bookId || !locator || locator.length > 2000 || !Number.isFinite(percent)) return c.json({ error: "Invalid bookmark" }, 400);
  if (!(await canSeeBook(c.env.DB, c.get("user"), String(b.bookId)))) return c.json({ error: "Book not found" }, 404);
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO bookmarks (id, user_id, book_id, locator, percent, label, excerpt, page, page_total, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(user_id, book_id, locator) DO NOTHING`,
  ).bind(
    id, c.get("user").id, b.bookId, locator, Math.min(Math.max(percent, 0), 1),
    b.label ? String(b.label).slice(0, 200) : null,
    b.excerpt ? String(b.excerpt).slice(0, 300) : null,
    Number.isInteger(b.page) && b.page > 0 ? b.page : null,
    Number.isInteger(b.pageTotal) && b.pageTotal > 0 ? b.pageTotal : null, now(),
  ).run();
  return c.json({ id }, 201);
});

bookmarks.delete("/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM bookmarks WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("user").id).run();
  return c.json({ ok: true });
});
