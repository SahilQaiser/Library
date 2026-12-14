import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireReady } from "../auth/middleware";
import { canSeeBook, canSeeSql } from "../access";

// Reading stats: how long you actively read, per day and per book. Only ever your own numbers.
export const stats = new Hono<AppEnv>();
stats.use("*", requireReady);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400_000;
const dayStr = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Record reading time. Entries are { day: "YYYY-MM-DD" (the reader's local date), bookId, seconds }. */
stats.post("/ping", async (c) => {
  const b = await c.req.json<{ entries?: unknown }>().catch(() => ({}) as any);
  const raw = Array.isArray(b.entries) ? b.entries.slice(0, 60) : [];
  const today = Date.now();
  const oldest = dayStr(today - 35 * DAY_MS), newest = dayStr(today + 2 * DAY_MS); // local dates differ from UTC by under a day; offline queues can be a few weeks old
  const user = c.get("user");
  const seen = new Map<string, boolean>();
  const stmts = [];
  for (const e of raw as any[]) {
    const day = String(e?.day ?? ""), bookId = String(e?.bookId ?? "");
    const seconds = Math.floor(Number(e?.seconds));
    if (!DAY.test(day) || day < oldest || day > newest || !bookId || !(seconds >= 1)) continue;
    if (!seen.has(bookId)) seen.set(bookId, await canSeeBook(c.env.DB, user, bookId));
    if (!seen.get(bookId)) continue;
    stmts.push(c.env.DB.prepare(
      `INSERT INTO reading_time (user_id, day, book_id, seconds) VALUES (?,?,?,?)
       ON CONFLICT(user_id, day, book_id) DO UPDATE SET seconds = MIN(seconds + excluded.seconds, 86400)`,
    ).bind(user.id, day, bookId, Math.min(seconds, 3600)));
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  return c.json({ ok: true, saved: stmts.length });
});

/** Everything the stats page shows. Day totals go back a little over a year; streaks are worked out in the browser (its time zone). */
stats.get("/", async (c) => {
  const user = c.get("user");
  const since = dayStr(Date.now() - 400 * DAY_MS);
  const yearStart = Math.floor(Number(c.req.query("yearStart")) || 0);
  const acc = canSeeSql(user, "b");
  const [days, total, top, finished] = await Promise.all([
    c.env.DB.prepare("SELECT day, SUM(seconds) AS seconds FROM reading_time WHERE user_id = ? AND day >= ? GROUP BY day ORDER BY day").bind(user.id, since).all<{ day: string; seconds: number }>(),
    c.env.DB.prepare("SELECT COALESCE(SUM(seconds), 0) AS seconds, COUNT(DISTINCT day) AS days FROM reading_time WHERE user_id = ?").bind(user.id).first<{ seconds: number; days: number }>(),
    c.env.DB.prepare(
      `SELECT b.id, b.title, b.authors, SUM(r.seconds) AS seconds FROM reading_time r JOIN books b ON b.id = r.book_id
        WHERE r.user_id = ? AND b.status = 'ready' AND ${acc.sql} GROUP BY b.id ORDER BY seconds DESC LIMIT 5`,
    ).bind(user.id, ...acc.args).all<any>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN p.updated_at >= ? AND p.locator != '' THEN 1 ELSE 0 END), 0) AS thisYear
         FROM progress p JOIN books b ON b.id = p.book_id WHERE p.user_id = ? AND p.percent >= 0.98 AND b.status = 'ready' AND ${acc.sql}`,
    ).bind(yearStart, user.id, ...acc.args).first<{ total: number; thisYear: number }>(),
  ]);
  return c.json({
    days: days.results,
    totalSeconds: total?.seconds ?? 0,
    activeDays: total?.days ?? 0,
    top: top.results.map((r) => ({ id: r.id, title: r.title, authors: JSON.parse(r.authors || "[]"), seconds: r.seconds })),
    finished: { total: finished?.total ?? 0, thisYear: finished?.thisYear ?? 0 },
  });
});

/** Forget my reading history. */
stats.delete("/", async (c) => {
  await c.env.DB.prepare("DELETE FROM reading_time WHERE user_id = ?").bind(c.get("user").id).run();
  return c.json({ ok: true });
});
