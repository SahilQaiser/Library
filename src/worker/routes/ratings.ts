import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireReady } from "../auth/middleware";
import { canSeeBook } from "../access";

// Your own star rating and short review of a book. Private to you; nobody else can read it.
export const ratings = new Hono<AppEnv>();
ratings.use("*", requireReady);

ratings.get("/:bookId", async (c) => {
  const r = await c.env.DB.prepare("SELECT stars, review FROM ratings WHERE user_id = ? AND book_id = ?").bind(c.get("user").id, c.req.param("bookId")).first<{ stars: number | null; review: string | null }>();
  return c.json({ rating: r ? { stars: r.stars, review: r.review } : null });
});

/** Set (or clear) my stars and review for a book. Both empty removes the rating. */
ratings.put("/:bookId", async (c) => {
  const bookId = c.req.param("bookId");
  const b = await c.req.json<{ stars?: unknown; review?: unknown }>().catch(() => ({}) as any);
  const stars = b.stars === null || b.stars === undefined ? null : Math.floor(Number(b.stars));
  if (stars !== null && !(stars >= 1 && stars <= 5)) return c.json({ error: "Stars must be 1 to 5" }, 400);
  const review = typeof b.review === "string" ? b.review.trim().slice(0, 1000) || null : null;
  if (!(await canSeeBook(c.env.DB, c.get("user"), bookId))) return c.json({ error: "Not found" }, 404);
  if (stars === null && !review) {
    await c.env.DB.prepare("DELETE FROM ratings WHERE user_id = ? AND book_id = ?").bind(c.get("user").id, bookId).run();
    return c.json({ rating: null });
  }
  await c.env.DB.prepare(
    `INSERT INTO ratings (user_id, book_id, stars, review, updated_at) VALUES (?,?,?,?,?)
     ON CONFLICT(user_id, book_id) DO UPDATE SET stars = excluded.stars, review = excluded.review, updated_at = excluded.updated_at`,
  ).bind(c.get("user").id, bookId, stars, review, now()).run();
  return c.json({ rating: { stars, review } });
});
