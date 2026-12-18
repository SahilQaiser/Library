import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireReady } from "../auth/middleware";
import { canSeeBook } from "../access";
import { changeDetail, labelOf, logActivity, type Change } from "../activity";

// Book requests: members ask, admins answer. A member only ever sees their own.
export const requests = new Hono<AppEnv>();
requests.use("*", requireReady);

const MAX_OPEN_PER_USER = 20;
const STATUSES = ["open", "added", "declined"] as const;
const clip = (v: unknown, n: number) => { const s = String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n); return s || null; };

const shape = (r: any, admin: boolean, book?: { id: string; title: string } | null) => ({
  id: r.id, title: r.title, author: r.author, note: r.note, status: r.status, adminNote: r.admin_note,
  createdAt: r.created_at, updatedAt: r.updated_at, bookId: book?.id ?? null, bookTitle: book?.title ?? null,
  ...(admin ? { requester: r.name?.trim() || r.email } : {}),
});

requests.get("/", async (c) => {
  const me = c.get("user");
  const admin = me.role === "admin";
  const all = admin && c.req.query("scope") === "all";
  const status = c.req.query("status");
  const where: string[] = [];
  const args: unknown[] = [];
  if (!all) { where.push("r.user_id = ?"); args.push(me.id); }
  if (status && (STATUSES as readonly string[]).includes(status)) { where.push("r.status = ?"); args.push(status); }
  const { results } = await c.env.DB.prepare(
    `SELECT r.*, u.name, u.email, b.title AS book_title, b.status AS book_status FROM book_requests r JOIN users u ON u.id = r.user_id LEFT JOIN books b ON b.id = r.book_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY (r.status = 'open') DESC, r.created_at DESC LIMIT 300`,
  ).bind(...args).all();
  // the book an "added" request became: shown only to someone who may open it
  const out = [];
  for (const r of results as any[]) {
    const linked = r.book_id && r.book_status === "ready" && (me.role === "admin" || (await canSeeBook(c.env.DB, me, r.book_id))) ? { id: r.book_id as string, title: r.book_title as string } : null;
    out.push(shape(r, all, linked));
  }
  // for a member: how many other people are also waiting for the same title (a count only, never who)
  if (!all) {
    const open = out.filter((r) => r.status === "open");
    if (open.length) {
      const res = await c.env.DB.batch(open.map((r) => c.env.DB.prepare("SELECT COUNT(DISTINCT user_id) AS n FROM book_requests WHERE status = 'open' AND user_id != ? AND lower(trim(title)) = lower(trim(?))").bind(me.id, r.title)));
      open.forEach((r, i) => { (r as any).others = Number((res[i]?.results?.[0] as any)?.n ?? 0); });
    }
  }
  // for an admin's queue: books already in the library whose title contains the requested one (a hint that it may be answered already)
  if (all) {
    const titles = [...new Set(out.filter((r) => r.status === "open").map((r) => r.title.trim().toLowerCase()))].filter((t) => t.length >= 4).slice(0, 60);
    const found = titles.length ? await c.env.DB.batch(titles.map((t) => c.env.DB.prepare("SELECT id, title, authors FROM books WHERE status = 'ready' AND title LIKE ? ESCAPE '\\' ORDER BY added_at DESC LIMIT 2").bind(`%${t.replace(/[\\%_]/g, (m: string) => "\\" + m)}%`))) : [];
    const byTitle = new Map(titles.map((t, i) => [t, (found[i]?.results ?? []).map((b: any) => ({ id: b.id as string, title: b.title as string, authors: JSON.parse(b.authors || "[]") as string[] }))]));
    for (const r of out) if (r.status === "open") (r as any).matches = byTitle.get(r.title.trim().toLowerCase()) ?? [];
  }
  return c.json({ requests: out });
});

/** How many requests are waiting for an answer (admins only; others get 0). */
requests.get("/open-count", async (c) => {
  if (c.get("user").role !== "admin") return c.json({ count: 0 });
  const r = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM book_requests WHERE status = 'open'").first<{ n: number }>();
  return c.json({ count: r?.n ?? 0 });
});

/** One request, for an admin (the upload page shows it while you add the book). */
requests.get("/:id", async (c) => {
  if (c.get("user").role !== "admin") return c.json({ error: "Not found" }, 404);
  const r = await c.env.DB.prepare("SELECT r.*, u.name, u.email FROM book_requests r JOIN users u ON u.id = r.user_id WHERE r.id = ?").bind(c.req.param("id")).first<any>();
  return r ? c.json({ request: shape(r, true) }) : c.json({ error: "Not found" }, 404);
});

/** A book was just added for these waiting requests: mark them added and point them at it (the same book can answer several people). */
requests.post("/fulfil", async (c) => {
  if (c.get("user").role !== "admin") return c.json({ error: "Only admins can answer a request" }, 403);
  const b = await c.req.json<{ bookId?: unknown; requestIds?: unknown }>().catch(() => ({}) as any);
  const bookId = String(b.bookId ?? "");
  const ids: string[] = Array.isArray(b.requestIds) ? [...new Set<string>(b.requestIds.map(String))].slice(0, 50) : [];
  if (!bookId || !ids.length) return c.json({ error: "Choose a book and the requests it answers" }, 400);
  const book = await c.env.DB.prepare("SELECT title FROM books WHERE id = ? AND status = 'ready'").bind(bookId).first<{ title: string }>();
  if (!book) return c.json({ error: "That book wasn't found" }, 400);
  const t = now();
  let marked = 0;
  for (const id of ids) {
    const r = await c.env.DB.prepare("UPDATE book_requests SET status = 'added', book_id = ?, updated_at = ? WHERE id = ? AND status = 'open'").bind(bookId, t, id).run();
    marked += r.meta.changes ?? 0;
  }
  if (marked) void logActivity(c, "request.update", { type: "request", id: ids[0]!, label: book.title }, `added: ${marked} request${marked === 1 ? "" : "s"} answered by uploading it`);
  return c.json({ marked });
});

requests.post("/", async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const title = clip(b.title, 200);
  if (!title) return c.json({ error: "Please enter the book's title" }, 400);
  const me = c.get("user").id;
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM book_requests WHERE user_id = ? AND status = 'open'").bind(me).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_OPEN_PER_USER) return c.json({ error: "You have too many open requests. Please wait for some to be answered." }, 429);
  const t = now();
  const id = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO book_requests (id, user_id, title, author, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?)")
    .bind(id, me, title, clip(b.author, 200), clip(b.note, 1000), t, t).run();
  return c.json({ id }, 201);
});

/** Admins answer a request (status, a note, which book it became); the person who asked can fix the wording while it is still waiting. */
requests.patch("/:id", async (c) => {
  const me = c.get("user");
  const admin = me.role === "admin";
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT user_id, status, title, author, note FROM book_requests WHERE id = ?").bind(id).first<{ user_id: string; status: string; title: string; author: string | null; note: string | null }>();
  if (!row || (!admin && row.user_id !== me.id)) return c.json({ error: "Not found" }, 404);
  const b = await c.req.json<any>().catch(() => ({}));
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (b.status !== undefined || b.adminNote !== undefined || b.bookId !== undefined) {
    if (!admin) return c.json({ error: "Only admins can answer a request" }, 403);
    if (b.status !== undefined) {
      if (!(STATUSES as readonly string[]).includes(b.status)) return c.json({ error: "Invalid status" }, 400);
      sets.push("status = ?"); vals.push(b.status);
      if (b.status !== "added") sets.push("book_id = NULL"); // only an added request points at a book
    }
    if (b.adminNote !== undefined) { sets.push("admin_note = ?"); vals.push(clip(b.adminNote, 500)); }
    if (b.bookId !== undefined && b.bookId !== null) {
      const ok = await c.env.DB.prepare("SELECT 1 FROM books WHERE id = ? AND status = 'ready'").bind(String(b.bookId)).first();
      if (!ok) return c.json({ error: "That book wasn't found" }, 400);
      sets.push("book_id = ?"); vals.push(String(b.bookId));
    }
  }
  if (b.title !== undefined || b.author !== undefined || b.note !== undefined) {
    if (!admin && row.status !== "open") return c.json({ error: "Only a waiting request can be changed" }, 400);
    if (b.title !== undefined) { const t = clip(b.title, 200); if (!t) return c.json({ error: "Please enter the book's title" }, 400); sets.push("title = ?"); vals.push(t); }
    if (b.author !== undefined) { sets.push("author = ?"); vals.push(clip(b.author, 200)); }
    if (b.note !== undefined) { sets.push("note = ?"); vals.push(clip(b.note, 1000)); }
  }
  if (!sets.length) return c.json({ error: "Nothing to update" }, 400);
  sets.push("updated_at = ?"); vals.push(now());
  const res = await c.env.DB.prepare(`UPDATE book_requests SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id).run();
  if (!res.meta.changes) return c.json({ error: "Not found" }, 404);
  if (admin) {
    const reworded: Change[] = [];
    if (b.title !== undefined && clip(b.title, 200) !== row.title) reworded.push({ f: "title", a: row.title, b: clip(b.title, 200) });
    if (b.author !== undefined && clip(b.author, 200) !== row.author) reworded.push({ f: "author", a: row.author, b: clip(b.author, 200) });
    if (b.note !== undefined && clip(b.note, 1000) !== row.note) reworded.push({ f: "note", a: row.note, b: clip(b.note, 1000) });
    void logActivity(c, "request.update", { type: "request", id, label: await labelOf(c, "book_requests", id) }, reworded.length ? changeDetail(reworded) : b.status ?? (b.bookId ? "linked a book" : "note"));
  }
  return c.json({ ok: true });
});

/** Withdraw my own open request (admins can remove any). */
requests.delete("/:id", async (c) => {
  const me = c.get("user");
  const res = me.role === "admin"
    ? await c.env.DB.prepare("DELETE FROM book_requests WHERE id = ?").bind(c.req.param("id")).run()
    : await c.env.DB.prepare("DELETE FROM book_requests WHERE id = ? AND user_id = ? AND status = 'open'").bind(c.req.param("id"), me.id).run();
  return res.meta.changes ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404);
});
