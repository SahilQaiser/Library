import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireAdmin, requireReady } from "../auth/middleware";
import { canSeeBook } from "../access";
import { logActivity } from "../activity";

// Experimental research features. Saving what someone searches for inside books happens only while an admin has
// the master switch on AND has turned it on for that person. The person is told (in the reader and in Settings),
// can see what was saved, and can delete it. Nothing here is on by default.
export const research = new Hono<AppEnv>();
research.use("*", requireReady);

const FLAG = "research.search";
const MAX_PER_USER = 5000;

const masterOn = async (db: D1Database) => (await db.prepare("SELECT value FROM app_flags WHERE key = ?").bind(FLAG).first<{ value: string }>())?.value === "1";
const userOn = async (db: D1Database, id: string) => !!(await db.prepare("SELECT research_search AS r FROM users WHERE id = ?").bind(id).first<{ r: number }>())?.r;
const active = async (db: D1Database, id: string) => (await masterOn(db)) && (await userOn(db, id));

/** Is this person's in-book search history being saved right now? */
research.get("/status", async (c) => c.json({ searchLogging: await active(c.env.DB, c.get("user").id) }));

/** One finished search from inside a book. Quietly ignored unless saving is on for this person. */
research.post("/search", async (c) => {
  const me = c.get("user");
  const b = await c.req.json<{ bookId?: string; query?: string; hits?: number }>().catch(() => ({}) as any);
  const query = String(b.query ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const bookId = String(b.bookId ?? "");
  if (!query || !bookId || !(await active(c.env.DB, me.id))) return c.json({ ok: true, saved: false });
  if (!(await canSeeBook(c.env.DB, me, bookId))) return c.json({ ok: true, saved: false });
  const t = now();
  const dupe = await c.env.DB.prepare("SELECT 1 FROM search_log WHERE user_id = ? AND book_id = ? AND query = ? AND at > ?").bind(me.id, bookId, query, t - 60).first();
  if (dupe) return c.json({ ok: true, saved: false });
  const n = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM search_log WHERE user_id = ?").bind(me.id).first<{ n: number }>())?.n ?? 0;
  if (n >= MAX_PER_USER) return c.json({ ok: true, saved: false });
  const book = await c.env.DB.prepare("SELECT title FROM books WHERE id = ?").bind(bookId).first<{ title: string }>();
  await c.env.DB.prepare("INSERT INTO search_log (id, user_id, book_id, book_title, query, hits, at) VALUES (?,?,?,?,?,?,?)")
    .bind(crypto.randomUUID(), me.id, bookId, book?.title ?? "", query, Math.max(0, Math.min(100000, Math.floor(Number(b.hits) || 0))), t).run();
  return c.json({ ok: true, saved: true });
});

/** What has been saved about you: so you can see it. */
research.get("/mine", async (c) => {
  const me = c.get("user");
  const { results } = await c.env.DB.prepare("SELECT query, book_title AS bookTitle, hits, at FROM search_log WHERE user_id = ? ORDER BY at DESC LIMIT 50").bind(me.id).all();
  const n = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM search_log WHERE user_id = ?").bind(me.id).first<{ n: number }>())?.n ?? 0;
  return c.json({ searchLogging: await active(c.env.DB, me.id), count: n, recent: results });
});

research.delete("/mine", async (c) => {
  await c.env.DB.prepare("DELETE FROM search_log WHERE user_id = ?").bind(c.get("user").id).run();
  return c.json({ ok: true });
});

// ---- admin ----
research.get("/admin", requireAdmin, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.research_search AS enabled, (SELECT COUNT(*) FROM search_log s WHERE s.user_id = u.id) AS count
       FROM users u WHERE u.research_search = 1 OR EXISTS (SELECT 1 FROM search_log s WHERE s.user_id = u.id) ORDER BY u.email`,
  ).all<{ id: string; email: string; name: string | null; enabled: number; count: number }>();
  const total = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM search_log").first<{ n: number }>())?.n ?? 0;
  return c.json({ enabled: await masterOn(c.env.DB), total, users: results.map((u) => ({ ...u, enabled: !!u.enabled })) });
});

research.put("/admin", requireAdmin, async (c) => {
  const b = await c.req.json<{ enabled?: boolean }>().catch(() => ({}) as any);
  if (typeof b.enabled !== "boolean") return c.json({ error: "Expected enabled: true or false" }, 400);
  await c.env.DB.prepare("INSERT INTO app_flags (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(FLAG, b.enabled ? "1" : "0", now()).run();
  void logActivity(c, "research.search", { type: "setting", id: FLAG, label: "Research: in-book search history" }, b.enabled ? "turned on" : "turned off");
  return c.json({ ok: true });
});

research.get("/admin/export", requireAdmin, async (c) => {
  const userId = c.req.query("userId");
  const limit = Math.max(1, Math.min(50000, Math.floor(Number(c.req.query("limit"))) || 50000));
  const viewing = c.req.query("why") === "view";
  const sql = `SELECT s.at, u.email, s.book_title AS bookTitle, s.book_id AS bookId, s.query, s.hits
                 FROM search_log s JOIN users u ON u.id = s.user_id ${userId ? "WHERE s.user_id = ?" : ""} ORDER BY s.at DESC LIMIT ${limit}`;
  const st = c.env.DB.prepare(sql);
  const { results } = await (userId ? st.bind(userId) : st).all();
  void logActivity(c, "research.search", { type: "setting", id: FLAG, label: "Research: in-book search history" }, `${viewing ? "looked at" : "downloaded"} ${userId ? "one person's" : "everyone's"} saved searches`);
  return c.json({ rows: results });
});

research.delete("/admin", requireAdmin, async (c) => {
  const userId = c.req.query("userId");
  if (userId) await c.env.DB.prepare("DELETE FROM search_log WHERE user_id = ?").bind(userId).run();
  else await c.env.DB.prepare("DELETE FROM search_log").run();
  void logActivity(c, "research.search", { type: "setting", id: FLAG, label: "Research: in-book search history" }, userId ? "one person's saved searches deleted" : "all saved searches deleted");
  return c.json({ ok: true });
});
