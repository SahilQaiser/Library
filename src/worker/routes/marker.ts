import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireReady } from "../auth/middleware";
import { canSeeBook } from "../access";

// "Mark my place": the one spot in a book I last pinned by hand. Private to me.
export const marker = new Hono<AppEnv>();
marker.use("*", requireReady);

const PIN = /^pin:[is]:\d{1,6}:(0|1|0?\.\d{1,6}|1\.0+):(0|1|0?\.\d{1,6}|1\.0+)$/; // page images: layout, page, x, y (fractions)
const valid = (s: string) => s.length <= 2000 && (s.startsWith("epubcfi(") || PIN.test(s));

marker.get("/", async (c) => {
  const bookId = c.req.query("bookId");
  if (!bookId) return c.json({ error: "bookId is required" }, 400);
  const r = await c.env.DB.prepare("SELECT locator, percent, created_at FROM place_markers WHERE user_id = ? AND book_id = ?").bind(c.get("user").id, bookId).first<any>();
  return c.json({ marker: r ? { locator: r.locator, percent: r.percent, createdAt: r.created_at } : null });
});

marker.put("/", async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const locator = String(b.locator ?? ""), pct = Number(b.percent);
  if (!b.bookId || !valid(locator)) return c.json({ error: "Invalid marker" }, 400);
  if (!(await canSeeBook(c.env.DB, c.get("user"), String(b.bookId)))) return c.json({ error: "Book not found" }, 404);
  const percent = Number.isFinite(pct) ? Math.min(Math.max(pct, 0), 1) : 0, t = now();
  await c.env.DB.prepare(
    `INSERT INTO place_markers (user_id, book_id, locator, percent, created_at) VALUES (?,?,?,?,?)
     ON CONFLICT(user_id, book_id) DO UPDATE SET locator = excluded.locator, percent = excluded.percent, created_at = excluded.created_at`,
  ).bind(c.get("user").id, String(b.bookId), locator, percent, t).run();
  return c.json({ marker: { locator, percent, createdAt: t } });
});

marker.delete("/", async (c) => {
  const bookId = c.req.query("bookId");
  if (!bookId) return c.json({ error: "bookId is required" }, 400);
  await c.env.DB.prepare("DELETE FROM place_markers WHERE user_id = ? AND book_id = ?").bind(c.get("user").id, bookId).run();
  return c.json({ ok: true });
});
