import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireReady } from "../auth/middleware";
import { canSeeBook, canSeeSql } from "../access";
import { volumeSlots } from "../../web/lib/volumes";
import { geminiImage, limited, personLeft, usage } from "../ai";

// Reading stats: how long you actively read, per day and per book. Only ever your own numbers.
export const stats = new Hono<AppEnv>();
stats.use("*", requireReady);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400_000;
const dayStr = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Record reading. Entries are { day: "YYYY-MM-DD" (the reader's local date), bookId, seconds, pages, words, sentences }; each number is optional. */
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
    const num = (v: unknown, max: number) => { const n = Math.floor(Number(v)); return n >= 1 ? Math.min(n, max) : 0; };
    const seconds = num(e?.seconds, 3600), pages = num(e?.pages, 5000), words = num(e?.words, 2_000_000), sentences = num(e?.sentences, 200_000);
    if (!DAY.test(day) || day < oldest || day > newest || !bookId || !(seconds || pages || words || sentences)) continue;
    if (!seen.has(bookId)) seen.set(bookId, await canSeeBook(c.env.DB, user, bookId));
    if (!seen.get(bookId)) continue;
    stmts.push(c.env.DB.prepare(
      `INSERT INTO reading_time (user_id, day, book_id, seconds, pages, words, sentences) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(user_id, day, book_id) DO UPDATE SET seconds = MIN(seconds + excluded.seconds, 86400),
         pages = MIN(pages + excluded.pages, 20000), words = MIN(words + excluded.words, 5000000), sentences = MIN(sentences + excluded.sentences, 500000)`,
    ).bind(user.id, day, bookId, seconds, pages, words, sentences));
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
  const [days, total, top, finished, made, seriesRows] = await Promise.all([
    c.env.DB.prepare("SELECT day, SUM(seconds) AS seconds, SUM(pages) AS pages, SUM(words) AS words, SUM(sentences) AS sentences FROM reading_time WHERE user_id = ? AND day >= ? GROUP BY day ORDER BY day").bind(user.id, since).all<any>(),
    c.env.DB.prepare("SELECT COALESCE(SUM(seconds), 0) AS seconds, COALESCE(SUM(pages), 0) AS pages, COALESCE(SUM(words), 0) AS words, COALESCE(SUM(sentences), 0) AS sentences, COUNT(DISTINCT day) AS days FROM reading_time WHERE user_id = ?").bind(user.id).first<any>(),
    c.env.DB.prepare(
      `SELECT b.id, b.title, b.authors, SUM(r.seconds) AS seconds, SUM(r.pages) AS pages, SUM(r.words) AS words, SUM(r.sentences) AS sentences
         FROM reading_time r JOIN books b ON b.id = r.book_id
        WHERE r.user_id = ? AND b.status = 'ready' AND ${acc.sql} GROUP BY b.id ORDER BY seconds DESC LIMIT 300`,
    ).bind(user.id, ...acc.args).all<any>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN p.updated_at >= ? AND p.locator != '' THEN 1 ELSE 0 END), 0) AS thisYear
         FROM progress p JOIN books b ON b.id = p.book_id WHERE p.user_id = ? AND p.percent >= 0.98 AND b.status = 'ready' AND ${acc.sql}`,
    ).bind(yearStart, user.id, ...acc.args).first<{ total: number; thisYear: number }>(),
    c.env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM highlights WHERE user_id = ?) AS highlights, (SELECT COUNT(*) FROM highlights WHERE user_id = ? AND note IS NOT NULL) AS notes,
              (SELECT COUNT(*) FROM ratings WHERE user_id = ?) AS ratings,
              (SELECT COUNT(*) FROM journal_entries WHERE user_id = ?) AS journal, (SELECT COUNT(*) FROM smart_collections WHERE user_id = ?) AS smart`,
    ).bind(user.id, user.id, user.id, user.id, user.id).first<{ highlights: number; notes: number; ratings: number; journal: number; smart: number }>(),
    // series I've finished at least one book of (only those can be completed): every volume I can see, with how far I got
    c.env.DB.prepare(
      `SELECT b.series, b.series_index AS idx, b.id, COALESCE(p.percent, 0) AS percent FROM books b LEFT JOIN progress p ON p.book_id = b.id AND p.user_id = ?
        WHERE b.status = 'ready' AND b.series IS NOT NULL AND TRIM(b.series) != '' AND ${acc.sql}
          AND LOWER(TRIM(b.series)) IN (SELECT LOWER(TRIM(b2.series)) FROM books b2 JOIN progress p2 ON p2.book_id = b2.id AND p2.user_id = ? WHERE p2.percent >= 0.98 AND b2.series IS NOT NULL)`,
    ).bind(user.id, ...acc.args, user.id).all<{ series: string; idx: number | null; id: string; percent: number }>(),
  ]);
  // series completed: two or more volumes, none missing from the run, every volume finished
  const bySeries = new Map<string, { id: string; seriesIndex: number | null; percent: number }[]>();
  for (const r of seriesRows.results) {
    const k = r.series.toLowerCase().replace(/\s+/g, " ").trim();
    (bySeries.get(k) ?? bySeries.set(k, []).get(k)!).push({ id: r.id, seriesIndex: r.idx, percent: r.percent });
  }
  let seriesDone = 0;
  for (const vols of bySeries.values()) {
    const m = volumeSlots(vols);
    if (m && !m.missing.length && vols.every((v) => v.percent >= 0.98)) seriesDone++;
  }
  return c.json({
    days: days.results,
    totalSeconds: total?.seconds ?? 0,
    totals: { pages: total?.pages ?? 0, words: total?.words ?? 0, sentences: total?.sentences ?? 0 },
    activeDays: total?.days ?? 0,
    // every book you've read (the page picks the top few for whichever measure is showing)
    books: top.results.map((r) => ({ id: r.id, title: r.title, authors: JSON.parse(r.authors || "[]"), seconds: r.seconds, pages: r.pages, words: r.words, sentences: r.sentences })),
    finished: { total: finished?.total ?? 0, thisYear: finished?.thisYear ?? 0 },
    made: { highlights: made?.highlights ?? 0, notes: made?.notes ?? 0, ratings: made?.ratings ?? 0, journal: made?.journal ?? 0, smart: made?.smart ?? 0, seriesDone }, // for achievements
  });
});

/** My year in reading: day totals, the books I spent most time on, and the books I finished. */
stats.get("/year", async (c) => {
  const user = c.get("user");
  const year = Math.floor(Number(c.req.query("year")));
  if (!(year >= 2000 && year <= 2100)) return c.json({ error: "Pick a year" }, 400);
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const startTs = Math.floor(Date.UTC(year, 0, 1) / 1000) - 86400, endTs = Math.floor(Date.UTC(year + 1, 0, 1) / 1000) + 86400; // local years differ from UTC by under a day
  const acc = canSeeSql(user, "b");
  const pFrom = `${year - 1}-01-01`, pTo = `${year - 1}-12-31`;
  const pStart = Math.floor(Date.UTC(year - 1, 0, 1) / 1000) - 86400, pEnd = Math.floor(Date.UTC(year, 0, 1) / 1000) + 86400;
  const [days, books, finished, yrs, prevSums, prevFinished] = await Promise.all([
    c.env.DB.prepare("SELECT day, SUM(seconds) AS seconds, SUM(pages) AS pages, SUM(words) AS words, SUM(sentences) AS sentences FROM reading_time WHERE user_id = ? AND day BETWEEN ? AND ? GROUP BY day ORDER BY day").bind(user.id, from, to).all<any>(),
    c.env.DB.prepare(
      `SELECT b.id, b.title, b.authors, CASE WHEN b.cover_key IS NULL THEN 0 ELSE 1 END AS has_cover, b.cover_v, SUM(r.seconds) AS seconds, SUM(r.pages) AS pages FROM reading_time r JOIN books b ON b.id = r.book_id
        WHERE r.user_id = ? AND r.day BETWEEN ? AND ? AND b.status = 'ready' AND ${acc.sql} GROUP BY b.id ORDER BY seconds DESC LIMIT 10`,
    ).bind(user.id, from, to, ...acc.args).all<any>(),
    c.env.DB.prepare(
      `SELECT b.id, b.title, b.authors, CASE WHEN b.cover_key IS NULL THEN 0 ELSE 1 END AS has_cover, b.cover_v, p.updated_at AS at FROM progress p JOIN books b ON b.id = p.book_id
        WHERE p.user_id = ? AND p.percent >= 0.98 AND p.locator != '' AND p.updated_at BETWEEN ? AND ? AND b.status = 'ready' AND ${acc.sql} ORDER BY p.updated_at`,
    ).bind(user.id, startTs, endTs, ...acc.args).all<any>(),
    c.env.DB.prepare("SELECT DISTINCT substr(day, 1, 4) AS y FROM reading_time WHERE user_id = ? AND seconds > 0 ORDER BY y DESC").bind(user.id).all<{ y: string }>(),
    c.env.DB.prepare("SELECT SUM(seconds) AS seconds, SUM(pages) AS pages, COUNT(DISTINCT CASE WHEN seconds >= 60 THEN day END) AS days FROM reading_time WHERE user_id = ? AND day BETWEEN ? AND ?").bind(user.id, pFrom, pTo).first<any>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM progress p JOIN books b ON b.id = p.book_id
        WHERE p.user_id = ? AND p.percent >= 0.98 AND p.locator != '' AND p.updated_at BETWEEN ? AND ? AND b.status = 'ready' AND ${acc.sql}`,
    ).bind(user.id, pStart, pEnd, ...acc.args).first<{ n: number }>(),
  ]);
  const shape = (r: any) => ({ id: r.id, title: r.title, authors: JSON.parse(r.authors || "[]") as string[], hasCover: !!r.has_cover, coverV: Number(r.cover_v ?? 0) });
  return c.json({
    year, days: days.results,
    years: yrs.results.map((r) => Number(r.y)).filter((y) => y >= 2000 && y <= 2100),
    prev: { seconds: prevSums?.seconds ?? 0, pages: prevSums?.pages ?? 0, finished: prevFinished?.n ?? 0 },
    books: books.results.map((r) => ({ ...shape(r), seconds: r.seconds, pages: r.pages })),
    finished: finished.results.map((r) => ({ ...shape(r), at: r.at })),
  });
});

// ---- the year as an AI poster (any member; a shared daily cap an admin sets, and a small daily limit per person) ----
const YEAR_PIC_PER_PERSON = 3;
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

stats.get("/year-picture/status", async (c) => {
  const [all, left] = await Promise.all([usage(c.env.DB, "year"), personLeft(c.env.DB, "year", c.get("user").id, YEAR_PIC_PER_PERSON)]);
  return c.json({ enabled: !!c.env.GEMINI_API_KEY && all.cap > 0, left: all.used >= all.cap ? 0 : left, perDay: YEAR_PIC_PER_PERSON });
});

/**
 * Draws the year as a poster with Gemini. The browser sends only numbers (and the id of a book to name), never text of its own,
 * so this can't be used to ask for any other picture. Nothing is saved: the picture goes back to the page to keep or discard.
 */
stats.post("/year-picture", (c) => limited(c, "year", async () => {
  const user = c.get("user");
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const int = (v: unknown, max: number) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.min(Math.floor(Number(v)), max) : null);
  const year = int(b.year, 2100), finished = int(b.finished, 10000), minutes = int(b.minutes, 600000), pages = int(b.pages, 10000000), streak = int(b.streak, 366);
  if (year === null || year < 2000 || finished === null || minutes === null || pages === null || streak === null) return c.json({ error: "Missing numbers for the picture." }, 400);
  const monthIdx = b.busiest === null || b.busiest === undefined ? -1 : Math.floor(Number(b.busiest));
  let top: string | null = null;
  if (typeof b.topBookId === "string" && b.topBookId) {
    const acc = canSeeSql(user, "b");
    const row = await c.env.DB.prepare(`SELECT b.title FROM books b WHERE b.id = ? AND b.status = 'ready' AND ${acc.sql}`).bind(b.topBookId, ...acc.args).first<{ title: string }>();
    top = row ? row.title.replace(/\s+/g, " ").trim().slice(0, 60) : null;
  }
  const time = minutes < 60 ? `${minutes} minutes read` : `${Math.round(minutes / 60)} hours read`;
  const lines = [
    `MY ${year} IN READING`,
    `${finished} ${finished === 1 ? "book" : "books"} finished`,
    time,
    `${pages.toLocaleString("en-US")} pages turned`,
    ...(streak > 0 ? [`${streak}-day longest streak`] : []),
    ...(top ? [`Most read: ${top}`] : []),
    ...(monthIdx >= 0 && monthIdx < 12 ? [`Busiest month: ${MONTH_NAMES[monthIdx]}`] : []),
  ];
  const prompt = [
    `Design a beautiful poster celebrating one person's year of reading, portrait orientation, 4:5.`,
    `Warm, bookish, modern illustration: books, a reading nook, soft light, rich but calm colours. Not photorealistic, no people's faces.`,
    `Show exactly these lines of text, each spelled exactly as written, large and easy to read, with the year as the biggest line: ${lines.map((l) => `"${l}"`).join(", ")}.`,
    `No other text, no logos, no watermarks, no borders, no mock-up; the picture is the flat poster only.`,
  ].join(" ");
  return geminiImage(c, prompt, "4:5", "Gemini didn’t return a picture (it may have declined this one). Try again.");
}, { id: c.get("user").id, perDay: YEAR_PIC_PER_PERSON }));

/** My reading goal for a year: books to finish, and/or minutes to read a day. */
stats.get("/goal", async (c) => {
  const year = Math.floor(Number(c.req.query("year")));
  const r = await c.env.DB.prepare("SELECT books, daily_minutes FROM reading_goals WHERE user_id = ? AND year = ?").bind(c.get("user").id, year).first<{ books: number | null; daily_minutes: number | null }>();
  return c.json({ year, books: r?.books ?? null, dailyMinutes: r?.daily_minutes ?? null });
});

stats.put("/goal", async (c) => {
  const b = await c.req.json<{ year?: unknown; books?: unknown; dailyMinutes?: unknown }>().catch(() => ({}) as any);
  const thisYear = new Date().getUTCFullYear(), year = Math.floor(Number(b.year));
  if (!(year >= thisYear - 1 && year <= thisYear + 1)) return c.json({ error: "Pick this year" }, 400);
  const num = (v: unknown, max: number) => (v === null || v === undefined || v === "" ? null : Math.floor(Number(v)));
  const books = num(b.books, 1000), mins = num(b.dailyMinutes, 1440);
  if ((books !== null && !(books >= 1 && books <= 1000)) || (mins !== null && !(mins >= 1 && mins <= 1440))) return c.json({ error: "Goals must be between 1 and 1000 books, or 1 and 1440 minutes" }, 400);
  if (books === null && mins === null) await c.env.DB.prepare("DELETE FROM reading_goals WHERE user_id = ? AND year = ?").bind(c.get("user").id, year).run();
  else await c.env.DB.prepare(
    `INSERT INTO reading_goals (user_id, year, books, daily_minutes) VALUES (?,?,?,?)
     ON CONFLICT(user_id, year) DO UPDATE SET books = excluded.books, daily_minutes = excluded.daily_minutes`,
  ).bind(c.get("user").id, year, books, mins).run();
  return c.json({ year, books, dailyMinutes: mins });
});

/** Forget my reading history. */
stats.delete("/", async (c) => {
  await c.env.DB.prepare("DELETE FROM reading_time WHERE user_id = ?").bind(c.get("user").id).run();
  return c.json({ ok: true });
});
