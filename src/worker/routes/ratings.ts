import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireAdmin, requireReady } from "../auth/middleware";
import { canSeeBook } from "../access";

// Your own star rating and short note about a book. Private to you unless you choose to share it with the library.
export const ratings = new Hono<AppEnv>();
ratings.use("*", requireReady);

ratings.get("/:bookId", async (c) => {
  const r = await c.env.DB.prepare("SELECT stars, review, shared FROM ratings WHERE user_id = ? AND book_id = ?").bind(c.get("user").id, c.req.param("bookId")).first<{ stars: number | null; review: string | null; shared: number }>();
  return c.json({ rating: r ? { stars: r.stars, review: r.review, shared: !!r.shared } : null });
});

/** Set (or clear) my stars and note for a book; `shared` makes them visible to everyone who can see the book. Both empty removes the rating. */
ratings.put("/:bookId", async (c) => {
  const bookId = c.req.param("bookId");
  const b = await c.req.json<{ stars?: unknown; review?: unknown; shared?: unknown }>().catch(() => ({}) as any);
  const stars = b.stars === null || b.stars === undefined ? null : Math.floor(Number(b.stars));
  if (stars !== null && !(stars >= 1 && stars <= 5)) return c.json({ error: "Stars must be 1 to 5" }, 400);
  const review = typeof b.review === "string" ? b.review.trim().slice(0, 1000) || null : null;
  const shared = b.shared === true ? 1 : 0;
  if (!(await canSeeBook(c.env.DB, c.get("user"), bookId))) return c.json({ error: "Not found" }, 404);
  if (stars === null && !review) {
    await c.env.DB.prepare("DELETE FROM ratings WHERE user_id = ? AND book_id = ?").bind(c.get("user").id, bookId).run();
    return c.json({ rating: null });
  }
  await c.env.DB.prepare(
    `INSERT INTO ratings (user_id, book_id, stars, review, shared, updated_at) VALUES (?,?,?,?,?,?)
     ON CONFLICT(user_id, book_id) DO UPDATE SET stars = excluded.stars, review = excluded.review, shared = excluded.shared, updated_at = excluded.updated_at`,
  ).bind(c.get("user").id, bookId, stars, review, shared, now()).run();
  return c.json({ rating: { stars, review, shared: !!shared } });
});

/** What readers chose to share about this book (people who can see the book only). Names are display names, never emails. */
ratings.get("/:bookId/shared", async (c) => {
  const bookId = c.req.param("bookId");
  if (!(await canSeeBook(c.env.DB, c.get("user"), bookId))) return c.json({ error: "Not found" }, 404);
  const { results } = await c.env.DB.prepare(
    `SELECT r.user_id, r.stars, r.review, r.updated_at, u.name FROM ratings r JOIN users u ON u.id = r.user_id
      WHERE r.book_id = ? AND r.shared = 1 AND u.disabled = 0 ORDER BY r.updated_at DESC LIMIT 100`,
  ).bind(bookId).all<{ user_id: string; stars: number | null; review: string | null; updated_at: number; name: string | null }>();
  const stars = results.filter((r) => r.stars !== null).map((r) => r.stars as number);
  return c.json({
    count: stars.length, average: stars.length ? Math.round((stars.reduce((a, b) => a + b, 0) / stars.length) * 10) / 10 : null,
    reviews: results.filter((r) => r.review || r.stars !== null).map((r) => ({
      userId: c.get("user").role === "admin" ? r.user_id : undefined, name: r.name?.trim() || "A member", stars: r.stars, review: r.review, updatedAt: r.updated_at, mine: r.user_id === c.get("user").id,
    })),
  });
});

/** Admins can take a shared note down (it goes back to being private to its writer). */
ratings.delete("/:bookId/shared/:userId", requireAdmin, async (c) => {
  await c.env.DB.prepare("UPDATE ratings SET shared = 0 WHERE book_id = ? AND user_id = ?").bind(c.req.param("bookId"), c.req.param("userId")).run();
  return c.json({ ok: true });
});
