import { Hono } from "hono";
import { canonAuthors, ensureAuthors } from "./authors";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireAdmin, requireReady, requireUploader } from "../auth/middleware";
import { limitBytes, usedBytes } from "./quota";
import { VISIBILITIES, canSeeBook, canSeeSql, type Visibility } from "../access";
import type { Context } from "hono";
import { changeDetail, labelOf, logActivity, type Change } from "../activity";
import { languageKey, languageLabel } from "../lang";
import { cachedJson } from "../cache";

type C = Context<AppEnv>;
/** Admins manage everything; uploaders manage only the books they uploaded. */
const mb = (n: number) => `${Math.round((n / 1048576) * 10) / 10} MB`;
/** Who can see a new upload, as chosen by the uploader. Admins: any. Members while uploads are open: public or only themselves (stored as private). Otherwise nothing is chosen. */
const chosenVisibility = (u: { role: string; globalUploads: boolean }, v: unknown): Visibility | null =>
  u.role === "admin" ? (VISIBILITIES.includes(v as Visibility) ? (v as Visibility) : null)
    : u.globalUploads && (v === "public" || v === "private") ? v : null;
/** A member's "only me" book is private to them: the uploader is the one person listed (admins see everything anyway). */
const keepOwnAccess = (db: D1Database, bookId: string, userId: string) => db.prepare("INSERT OR IGNORE INTO book_access (book_id, user_id) VALUES (?,?)").bind(bookId, userId).run();
const canManage = (c: C, uploadedBy: string | null) => c.get("user").role === "admin" || (!!uploadedBy && uploadedBy === c.get("user").id);
// Members see a person's chosen name only; never any part of their email address.
const ownerName = (name: string | null) => name?.trim() || "A member";

export const books = new Hono<AppEnv>();
books.use("*", requireReady);

const FORMATS = ["epub", "mobi", "azw3", "pdf"] as const;
type Format = (typeof FORMATS)[number];
const MIME: Record<Format, string> = {
  epub: "application/epub+zip",
  mobi: "application/x-mobipocket-ebook",
  azw3: "application/vnd.amazon.ebook",
  pdf: "application/pdf",
};
const MAX_UPLOAD = 100 * 1024 * 1024; // free-plan request body limit
const STALE_PENDING_SECONDS = 15 * 60; // an unfinished upload nobody has touched for this long may be taken over

const COLS = `id, title, authors, series, series_index, description, description_ai, file_v, language, publisher, format, size_bytes,
  CASE WHEN cover_key IS NULL THEN 0 ELSE 1 END AS has_cover, cover_v, two_page, recommended, approved, added_at, visibility, uploaded_by`;

const EDIT_COLS = "title, authors, series, series_index, language, publisher, description, two_page";
/** What changed between two versions of a book, as old and new values for the activity log. */
function diffBook(before: any, after: any): Change[] {
  const out: Change[] = [];
  const authors = (r: any) => (JSON.parse(r.authors || "[]") as string[]).join(", ");
  const same = (a: unknown, b: unknown) => (a ?? "") === (b ?? "");
  if (!same(before.title, after.title)) out.push({ f: "title", a: before.title, b: after.title });
  if (authors(before) !== authors(after)) out.push({ f: "authors", a: authors(before), b: authors(after) });
  if (!same(before.series, after.series)) out.push({ f: "series", a: before.series, b: after.series });
  if (!same(before.series_index, after.series_index)) out.push({ f: "volume number", a: before.series_index === null ? null : String(before.series_index), b: after.series_index === null ? null : String(after.series_index) });
  if (!same(before.language, after.language)) out.push({ f: "language", a: before.language, b: after.language });
  if (!same(before.publisher, after.publisher)) out.push({ f: "publisher", a: before.publisher, b: after.publisher });
  if (!same(before.description, after.description)) out.push({ f: "description", a: before.description ? `${String(before.description).length} characters` : null, b: after.description ? `${String(after.description).length} characters` : null });
  if (!same(before.two_page, after.two_page)) out.push({ f: "two-page spreads", a: before.two_page ? "on" : "off", b: after.two_page ? "on" : "off" });
  return out;
}

export const shape = (r: any) => ({
  id: r.id, title: r.title, authors: JSON.parse(r.authors || "[]") as string[],
  series: r.series, seriesIndex: r.series_index, description: r.description, descriptionAi: !!r.description_ai && !!r.description, fileV: Number(r.file_v ?? 0),
  language: r.language, publisher: r.publisher, format: r.format as Format,
  sizeBytes: r.size_bytes, hasCover: !!r.has_cover, coverV: Number(r.cover_v ?? 0), twoPage: !!r.two_page, recommended: !!r.recommended, approved: r.approved === undefined ? true : !!r.approved, addedAt: r.added_at, visibility: (r.visibility ?? "public") as Visibility,
  ...(r.percent !== undefined ? { percent: r.percent } : {}),
  ...(r.my_rating !== undefined ? { myRating: r.my_rating } : {}),
});

const sortTitle = (t: string) => t.toLowerCase().replace(/^(the|a|an)\s+/, "").trim();

/** The filters the library understands, as SQL: shared by the book list and by smart collections' counts. `get` reads a filter by name. */
export async function bookFilter(db: D1Database, user: AppEnv["Variables"]["user"], get: (k: string) => string | undefined) {
  const q = get("q")?.trim();
  const where = ["status = 'ready'"];
  const args: unknown[] = [];
  const acc = canSeeSql(user, "books"); // restricted books are invisible, not merely locked
  where.push(acc.sql);
  args.push(...acc.args);
  const category = get("category");
  if (category === "none") where.push("id NOT IN (SELECT book_id FROM book_categories)"); // "Uncategorized"
  else if (category) { where.push("id IN (SELECT book_id FROM book_categories WHERE category_id = ?)"); args.push(category); }
  const author = get("author")?.trim();
  if (author) { where.push("EXISTS (SELECT 1 FROM json_each(books.authors) j WHERE trim(j.value) = ? COLLATE NOCASE)"); args.push(author); }
  const uploader = get("uploader");
  if (uploader) { where.push("uploaded_by = ?"); args.push(uploader); }
  const me = user.id;
  // a recommendation with no named audience is for everyone; with one, only for those people
  if (get("recommended") === "1") { where.push("recommended = 1 AND (NOT EXISTS (SELECT 1 FROM book_recommend_for rf WHERE rf.book_id = books.id) OR EXISTS (SELECT 1 FROM book_recommend_for rf WHERE rf.book_id = books.id AND rf.user_id = ?))"); args.push(me); }
  const minStars = Math.floor(Number(get("rating")));
  if (minStars >= 1 && minStars <= 5) { where.push("id IN (SELECT book_id FROM ratings WHERE user_id = ? AND stars >= ?)"); args.push(me, minStars); }
  const state = get("state"); // my own progress: unread = never opened, reading = under 98%, finished = 98% or more
  if (state === "unread") { where.push("id NOT IN (SELECT book_id FROM progress WHERE user_id = ?)"); args.push(me); }
  else if (state === "reading") { where.push("id IN (SELECT book_id FROM progress WHERE user_id = ? AND percent < 0.98)"); args.push(me); }
  else if (state === "finished") { where.push("id IN (SELECT book_id FROM progress WHERE user_id = ? AND percent >= 0.98)"); args.push(me); }
  const language = get("language");
  if (language === "none") where.push("(language IS NULL OR TRIM(language) = '')");
  else if (language) {
    // the same language is written many ways ("ur", "Urdu", "ur-PK"): find the spellings in use that mean this one
    const { results: spellings } = await db.prepare(`SELECT DISTINCT language FROM books WHERE status = 'ready' AND language IS NOT NULL AND ${acc.sql}`).bind(...acc.args).all<{ language: string }>();
    const raws = spellings.map((r) => r.language).filter((l) => languageKey(l) === language).slice(0, 90);
    if (raws.length) { where.push(`language IN (${raws.map(() => "?").join(",")})`); args.push(...raws); } else where.push("1 = 0");
  }
  if (q) {
    // word and prefix search on the full-text index ("tolk" finds Tolkien); every word must match, in any order
    const words = (q.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 8);
    // "+status" keeps the planner from walking the books by date; it starts from the index matches instead and reads only those books
    if (words.length) { where[0] = "+status = 'ready'"; where.push("books.rowid IN (SELECT rowid FROM books_fts WHERE books_fts MATCH ?)"); args.push(words.map((w) => `"${w}"*`).join(" ")); }
    else where.push("1 = 0");
  }
  return { where, args };
}

books.get("/", (c) => cachedJson(c, async () => {
  const limit = Math.min(Math.max(Math.floor(Number(c.req.query("limit"))) || 500, 1), 1000);
  const offset = Math.max(Math.floor(Number(c.req.query("offset"))) || 0, 0);
  const me = c.get("user").id;
  const { where, args } = await bookFilter(c.env.DB, c.get("user"), (k) => c.req.query(k));
  const mine = "(SELECT stars FROM ratings WHERE user_id = ? AND book_id = books.id)";
  const sortKey = c.req.query("sort");
  const sort = sortKey === "added" ? "added_at DESC" : sortKey === "rating" ? `COALESCE(my_rating, 0) DESC, sort_title ASC` : "sort_title ASC";
  const { results } = await c.env.DB.prepare(
    `SELECT ${COLS}, ${mine} AS my_rating FROM books WHERE ${where.join(" AND ")} ORDER BY ${sort} LIMIT ? OFFSET ?`,
  ).bind(me, ...args, limit, offset).all();
  return { books: results.map(shape) };
}));

/** Books added since this person last looked (never their own uploads, never ones they can't see). */
books.get("/new", async (c) => {
  const me = c.get("user");
  const row = await c.env.DB.prepare("SELECT library_seen_at AS seen FROM users WHERE id = ?").bind(me.id).first<{ seen: number | null }>();
  let seen = row?.seen ?? null;
  if (seen === null) { seen = now(); await c.env.DB.prepare("UPDATE users SET library_seen_at = ? WHERE id = ?").bind(seen, me.id).run(); }
  const acc = canSeeSql(me, "books");
  const where = `status = 'ready' AND added_at > ? AND (uploaded_by IS NULL OR uploaded_by != ?) AND ${acc.sql}`;
  const { results } = await c.env.DB.prepare(`SELECT ${COLS} FROM books WHERE ${where} ORDER BY added_at DESC LIMIT 30`).bind(seen, me.id, ...acc.args).all();
  const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM books WHERE ${where}`).bind(seen, me.id, ...acc.args).first<{ n: number }>();
  return c.json({ books: results.map(shape), count: n?.n ?? 0, since: seen });
});

/** A few random books I haven't started (no reading position, no reading time), only ones I can see. */
books.get("/discover", async (c) => {
  const me = c.get("user");
  const acc = canSeeSql(me, "books");
  const unread = "AND id NOT IN (SELECT book_id FROM progress WHERE user_id = ?) AND id NOT IN (SELECT book_id FROM reading_time WHERE user_id = ?)";
  // Look at a random handful of books (by row number) instead of sorting the whole library at random: about a third of the reads.
  // ("+status" keeps the planner from walking every ready book to test the row numbers against.)
  const top = (await c.env.DB.prepare("SELECT MAX(rowid) AS m FROM books").first<{ m: number | null }>())?.m ?? 0;
  if (top > 0) {
    // the row numbers are whole numbers we made ourselves, so they go straight into the query (no limit on bound values, so the sample can be wider)
    for (let tries = 0; tries < 2; tries++) {
      const picks = Array.from({ length: 200 }, () => 1 + Math.floor(Math.random() * top));
      const { results } = await c.env.DB.prepare(
        `SELECT ${COLS} FROM books WHERE rowid IN (${picks.join(",")}) AND +status = 'ready' AND ${acc.sql} ${unread} ORDER BY RANDOM() LIMIT 12`,
      ).bind(...acc.args, me.id, me.id).all();
      if (results.length >= 12) return c.json({ books: results.map(shape) });
    }
  }
  // a small library, or few unread books left: look at everything
  const { results } = await c.env.DB.prepare(
    `SELECT ${COLS} FROM books WHERE status = 'ready' AND ${acc.sql} ${unread} ORDER BY RANDOM() LIMIT 12`,
  ).bind(...acc.args, me.id, me.id).all();
  return c.json({ books: results.map(shape) });
});

/** "I've seen what's new": the next visit starts from now. */
books.post("/new/seen", async (c) => {
  await c.env.DB.prepare("UPDATE users SET library_seen_at = ? WHERE id = ?").bind(now(), c.get("user").id).run();
  return c.json({ ok: true });
});

/** Languages in the library (only books you can see), merged across spellings, with how many books each has. */
books.get("/languages", (c) => cachedJson(c, async () => {
  const acc = canSeeSql(c.get("user"), "books");
  const { results } = await c.env.DB.prepare(
    `SELECT language, COUNT(*) AS n FROM books WHERE status = 'ready' AND ${acc.sql} GROUP BY language`,
  ).bind(...acc.args).all<{ language: string | null; n: number }>();
  const merged = new Map<string, { code: string; label: string; count: number }>();
  let unset = 0;
  for (const r of results) {
    const key = languageKey(r.language);
    if (!key) { unset += r.n; continue; }
    const cur = merged.get(key);
    if (cur) cur.count += r.n; else merged.set(key, { code: key, label: languageLabel(key, r.language ?? undefined), count: r.n });
  }
  return { languages: [...merged.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)), unset };
}, undefined, { shared: true }));

books.get("/:id", async (c) => {
  const acc = canSeeSql(c.get("user"), "books");
  const r = await c.env.DB.prepare(`SELECT ${COLS} FROM books WHERE id = ? AND status = 'ready' AND ${acc.sql}`).bind(c.req.param("id"), ...acc.args).first();
  if (!r) return c.json({ error: "Not found" }, 404);
  const up = (r as any).uploaded_by
    ? await c.env.DB.prepare("SELECT id, name, email FROM users WHERE id = ?").bind((r as any).uploaded_by).first<{ id: string; name: string | null; email: string }>()
    : null;
  const cats = (await c.env.DB.prepare(
    "SELECT c.id, c.name FROM book_categories bc JOIN categories c ON c.id = bc.category_id WHERE bc.book_id = ? ORDER BY c.name COLLATE NOCASE",
  ).bind(c.req.param("id")).all<{ id: string; name: string }>()).results;
  // each author name's page (made on the spot if an older book has none yet)
  const names = (JSON.parse((r as any).authors || "[]") as string[]).map((n) => n.trim()).filter(Boolean);
  const authorIds: Record<string, string> = {};
  if (names.length) {
    const find = async () => (await c.env.DB.prepare(`SELECT id, name FROM authors WHERE name IN (${names.map(() => "?").join(",")})`).bind(...names).all<{ id: string; name: string }>()).results;
    let found = await find();
    if (found.length < new Set(names.map((n) => n.toLowerCase())).size) { await ensureAuthors(c.env.DB, names); found = await find(); }
    for (const f of found) for (const n of names) if (n.toLowerCase() === f.name.toLowerCase()) authorIds[n] = f.id;
  }
  return c.json({
    book: {
      ...shape(r),
      authorIds,
      categories: c.get("user").guest ? [] : cats,
      uploader: up && !c.get("user").guest ? { ...(c.get("user").role === "admin" ? { id: up.id } : {}), name: ownerName(up.name) } : null,
      canEdit: canManage(c, (r as any).uploaded_by),
    },
  });
});

// ---- upload (admins and allowed members) / edit + delete (admins, or the uploader for their own) ----

books.get("/by-hash/:sha", requireAdmin, async (c) => {
  const r = await c.env.DB.prepare("SELECT id, status FROM books WHERE sha256 = ?").bind(c.req.param("sha")).first<{ id: string; status: string }>();
  return c.json({ exists: r?.status === "ready", id: r?.id ?? null });
});

/** Step 1: register a pending book. Returns the id used for the file/cover PUTs. */
books.post("/", requireUploader, async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const sha = String(b.sha256 ?? "").toLowerCase();
  const format = String(b.format ?? "").toLowerCase() as Format;
  const size = Number(b.sizeBytes);
  if (!/^[0-9a-f]{64}$/.test(sha)) return c.json({ error: "Invalid sha256" }, 400);
  if (!FORMATS.includes(format)) return c.json({ error: "Unsupported format" }, 400);
  if (!Number.isFinite(size) || size <= 0 || size > MAX_UPLOAD) return c.json({ error: "File must be between 1 byte and 100 MB" }, 400);

  const existing = await c.env.DB.prepare("SELECT id, status, uploaded_by, updated_at, r2_key, cover_key FROM books WHERE sha256 = ?")
    .bind(sha).first<{ id: string; status: string; uploaded_by: string | null; updated_at: number; r2_key: string; cover_key: string | null }>();
  if (existing?.status === "ready") {
    // only point to the existing copy if this user is allowed to see it
    const seen = await canSeeBook(c.env.DB, c.get("user"), existing.id);
    return c.json({ error: "This book is already in the library", ...(seen ? { id: existing.id } : {}) }, 409);
  }

  // An unfinished upload belongs to whoever started it. Others may take it over only once it has gone quiet
  // (abandoned), so nobody can hijack a transfer in progress. Admins can always take over.
  const me = c.get("user");
  if (existing && existing.uploaded_by !== me.id && me.role !== "admin" && now() - existing.updated_at < STALE_PENDING_SECONDS) {
    return c.json({ error: "Someone else is already uploading this file. Try again in a few minutes." }, 409);
  }

  // members have a storage limit (admins don't)
  if (me.role !== "admin") {
    const [used, limit] = await Promise.all([usedBytes(c.env.DB, me.id, sha), limitBytes(c.env.DB, me.id)]);
    if (used + size > limit) return c.json({ error: `This would use ${mb(used + size)} of your ${mb(limit)} space. Delete a book or ask for more space.`, quota: { used, limit } }, 413);
  }
  const visibility = chosenVisibility(me, b.visibility) ?? "public";
  const title = String(b.title ?? "").trim().slice(0, 500) || "Untitled";
  const authors = await canonAuthors(c.env.DB, Array.isArray(b.authors) ? b.authors.map((a: unknown) => String(a).slice(0, 200)).slice(0, 20) : []);
  const t = now();
  const id = existing?.id ?? crypto.randomUUID();
  const key = `books/${sha}.${format}`;
  await c.env.DB.prepare(
    `INSERT INTO books (id, sha256, status, title, sort_title, authors, series, series_index, description, language, publisher,
                        format, size_bytes, r2_key, uploaded_by, added_at, updated_at, visibility)
     VALUES (?,?, 'pending', ?,?,?,?,?,?,?,?, ?,?,?,?,?,?,?)
     ON CONFLICT(sha256) DO UPDATE SET title=excluded.title, sort_title=excluded.sort_title, authors=excluded.authors,
       series=excluded.series, series_index=excluded.series_index, description=excluded.description,
       language=excluded.language, publisher=excluded.publisher, visibility=excluded.visibility, uploaded_by=excluded.uploaded_by, updated_at=excluded.updated_at,
       format=excluded.format, size_bytes=excluded.size_bytes, r2_key=excluded.r2_key, cover_key=NULL
     WHERE books.status != 'ready'`,
  ).bind(
    id, sha, title, sortTitle(title), JSON.stringify(authors),
    b.series ? String(b.series).slice(0, 300) : null,
    Number.isFinite(Number(b.seriesIndex)) && b.seriesIndex != null ? Number(b.seriesIndex) : null,
    b.description ? String(b.description).slice(0, 5000) : null,
    b.language ? String(b.language).slice(0, 20) : null,
    b.publisher ? String(b.publisher).slice(0, 300) : null,
    format, size, key, c.get("user").id, t, t, visibility,
  ).run();
  // whatever the earlier attempt left in storage is no longer referenced
  // (keys are derived from the sha, so only delete ones the new registration doesn't reuse)
  if (visibility === "private" && me.role !== "admin") await keepOwnAccess(c.env.DB, id, me.id);
  await ensureAuthors(c.env.DB, authors);
  const orphans = existing ? [existing.r2_key, ...(existing.cover_key ? [existing.cover_key] : [])].filter((k) => k !== key) : [];
  if (orphans.length) c.executionCtx.waitUntil(c.env.BUCKET.delete(orphans).catch(() => {}));
  return c.json({ id }, 201);
});

/** Step 2: stream the file to R2 (no buffering in the Worker). */
books.put("/:id/file", requireUploader, async (c) => {
  const row = await c.env.DB.prepare("SELECT r2_key, format, size_bytes, status, uploaded_by, sha256 FROM books WHERE id = ?")
    .bind(c.req.param("id")).first<{ r2_key: string; format: Format; size_bytes: number; status: string; uploaded_by: string | null; sha256: string }>();
  if (!row || row.status !== "pending" || !canManage(c, row.uploaded_by)) return c.json({ error: "No pending upload with this id" }, 404);
  if (Number(c.req.header("content-length")) !== row.size_bytes) return c.json({ error: "Size mismatch" }, 400);
  // mark the upload as live now, and again when it finishes, so a long transfer isn't mistaken for an abandoned one
  await c.env.DB.prepare("UPDATE books SET updated_at = ? WHERE id = ?").bind(now(), c.req.param("id")).run();
  try {
    // R2 checks the SHA-256 itself while receiving the stream (no Worker CPU), and refuses the object on a mismatch
    await c.env.BUCKET.put(row.r2_key, c.req.raw.body, { httpMetadata: { contentType: MIME[row.format] }, sha256: row.sha256 });
  } catch (e: any) {
    if (/sha-?256|checksum|digest|10037/i.test(String(e?.message ?? e))) return c.json({ error: "The file's contents don't match the fingerprint it was registered with. Please try the upload again." }, 400);
    throw e;
  }
  await c.env.DB.prepare("UPDATE books SET updated_at = ? WHERE id = ?").bind(now(), c.req.param("id")).run();
  return c.json({ ok: true });
});

// ---- replace the file of a published book with a better version; title, authors, cover, categories and the rest stay ----
async function replaceTarget(c: C) {
  const row = await c.env.DB.prepare("SELECT id, title, sha256, r2_key, format, size_bytes, uploaded_by FROM books WHERE id = ? AND status = 'ready'").bind(c.req.param("id"))
    .first<{ id: string; title: string; sha256: string; r2_key: string; format: Format; size_bytes: number; uploaded_by: string | null }>();
  if (!row || !canManage(c, row.uploaded_by) || !(await canSeeBook(c.env.DB, c.get("user"), row.id))) return null;
  return row;
}

/** Step 1: say which file is coming. The book keeps its current file until step 3. */
books.post("/:id/replace", requireUploader, async (c) => {
  const row = await replaceTarget(c);
  if (!row) return c.json({ error: "Not found" }, 404);
  const b = await c.req.json<any>().catch(() => ({}));
  const sha = String(b.sha256 ?? "").toLowerCase();
  const format = String(b.format ?? "").toLowerCase() as Format;
  const size = Number(b.sizeBytes);
  if (!/^[0-9a-f]{64}$/.test(sha)) return c.json({ error: "Invalid sha256" }, 400);
  if (!FORMATS.includes(format)) return c.json({ error: "Unsupported format" }, 400);
  if (!Number.isFinite(size) || size <= 0 || size > MAX_UPLOAD) return c.json({ error: "File must be between 1 byte and 100 MB" }, 400);
  if (sha === row.sha256) return c.json({ error: "That is the same file this book already has." }, 409);
  const other = await c.env.DB.prepare("SELECT id FROM books WHERE sha256 = ?").bind(sha).first<{ id: string }>();
  if (other) return c.json({ error: "This file is already in the library as another book." }, 409);
  if (await c.env.DB.prepare("SELECT 1 FROM book_replacements WHERE sha256 = ? AND book_id != ?").bind(sha, row.id).first()) return c.json({ error: "Someone is already uploading this file for another book." }, 409);
  const me = c.get("user");
  if (me.role !== "admin") {
    const [used, limit] = await Promise.all([usedBytes(c.env.DB, me.id, row.sha256), limitBytes(c.env.DB, me.id)]); // this book's current file is about to go, so it isn't counted
    if (used + size > limit) return c.json({ error: `This would use ${mb(used + size)} of your ${mb(limit)} space. Delete a book or ask for more space.`, quota: { used, limit } }, 413);
  }
  const key = `books/${sha}.${format}`;
  const prev = await c.env.DB.prepare("SELECT r2_key FROM book_replacements WHERE book_id = ?").bind(row.id).first<{ r2_key: string }>();
  await c.env.DB.prepare("INSERT INTO book_replacements (book_id, sha256, format, size_bytes, r2_key, created_by, updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(book_id) DO UPDATE SET sha256=excluded.sha256, format=excluded.format, size_bytes=excluded.size_bytes, r2_key=excluded.r2_key, created_by=excluded.created_by, updated_at=excluded.updated_at")
    .bind(row.id, sha, format, size, key, me.id, now()).run();
  if (prev && prev.r2_key !== key) c.executionCtx.waitUntil(c.env.BUCKET.delete(prev.r2_key).catch(() => {}));
  return c.json({ ok: true, formatChanges: format !== row.format });
});

/** Step 2: stream the new file to storage. */
books.put("/:id/replace/file", requireUploader, async (c) => {
  const row = await replaceTarget(c);
  const rep = row && await c.env.DB.prepare("SELECT sha256, format, size_bytes, r2_key FROM book_replacements WHERE book_id = ?").bind(row.id).first<{ sha256: string; format: Format; size_bytes: number; r2_key: string }>();
  if (!row || !rep) return c.json({ error: "No replacement is waiting for this book" }, 404);
  if (Number(c.req.header("content-length")) !== rep.size_bytes) return c.json({ error: "Size mismatch" }, 400);
  try {
    await c.env.BUCKET.put(rep.r2_key, c.req.raw.body, { httpMetadata: { contentType: MIME[rep.format] }, sha256: rep.sha256 });
  } catch (e: any) {
    if (/sha-?256|checksum|digest|10037/i.test(String(e?.message ?? e))) return c.json({ error: "The file's contents don't match the fingerprint it was registered with. Please try again." }, 400);
    throw e;
  }
  await c.env.DB.prepare("UPDATE book_replacements SET updated_at = ? WHERE book_id = ?").bind(now(), row.id).run();
  return c.json({ ok: true });
});

/** Step 3: switch the book to the new file. Reading positions, notes and everything else stay unless the format changed. */
books.post("/:id/replace/commit", requireUploader, async (c) => {
  const row = await replaceTarget(c);
  const rep = row && await c.env.DB.prepare("SELECT sha256, format, size_bytes, r2_key FROM book_replacements WHERE book_id = ?").bind(row.id).first<{ sha256: string; format: Format; size_bytes: number; r2_key: string }>();
  if (!row || !rep) return c.json({ error: "No replacement is waiting for this book" }, 404);
  const head = await c.env.BUCKET.head(rep.r2_key);
  if (!head || head.size !== rep.size_bytes) return c.json({ error: "The new file didn't upload correctly. Please try again." }, 400);
  const formatChanged = rep.format !== row.format;
  const stmts = [
    c.env.DB.prepare("UPDATE books SET sha256 = ?, format = ?, size_bytes = ?, r2_key = ?, file_v = file_v + 1, two_page = CASE WHEN ? = 'pdf' THEN two_page ELSE 0 END, updated_at = ? WHERE id = ?")
      .bind(rep.sha256, rep.format, rep.size_bytes, rep.r2_key, rep.format, now(), row.id),
    // places in one kind of file mean nothing in another
    ...(formatChanged ? ["progress", "bookmarks", "highlights", "place_markers"].map((t) => c.env.DB.prepare(`DELETE FROM ${t} WHERE book_id = ?`).bind(row.id)) : []),
    c.env.DB.prepare("DELETE FROM book_replacements WHERE book_id = ?").bind(row.id),
  ];
  await c.env.DB.batch(stmts);
  if (row.r2_key !== rep.r2_key) c.executionCtx.waitUntil(c.env.BUCKET.delete(row.r2_key).catch((e) => console.error("R2 delete failed", e)));
  void logActivity(c, "book.file", { type: "book", id: row.id, label: row.title }, `replaced the file${formatChanged ? ` (${row.format.toUpperCase()} → ${rep.format.toUpperCase()}; reading places cleared)` : ""}`);
  return c.json({ ok: true, formatChanged });
});

books.delete("/:id/replace", requireUploader, async (c) => {
  const row = await replaceTarget(c);
  if (!row) return c.json({ error: "Not found" }, 404);
  const rep = await c.env.DB.prepare("SELECT r2_key FROM book_replacements WHERE book_id = ?").bind(row.id).first<{ r2_key: string }>();
  await c.env.DB.prepare("DELETE FROM book_replacements WHERE book_id = ?").bind(row.id).run();
  if (rep && rep.r2_key !== row.r2_key) c.executionCtx.waitUntil(c.env.BUCKET.delete(rep.r2_key).catch(() => {}));
  return c.json({ ok: true });
});

/** Which image type these bytes really are (never trust the header), or null if it isn't a picture we serve. */
function imageType(b: Uint8Array): "image/webp" | "image/png" | "image/jpeg" | null {
  const at = (i: number, s: string) => [...s].every((ch, k) => b[i + k] === ch.charCodeAt(0));
  if (b.length > 12 && at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  if (b.length > 8 && b[0] === 0x89 && at(1, "PNG")) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}

/**
 * Set a book's cover. While a book is still being uploaded this stores the extracted cover; afterwards (admins, or the
 * uploader of that book) it replaces the cover. The browser has already shrunk the image, so the original is never stored.
 */
books.put("/:id/cover", requireUploader, async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT sha256, status, uploaded_by, cover_key FROM books WHERE id = ?").bind(id)
    .first<{ sha256: string; status: string; uploaded_by: string | null; cover_key: string | null }>();
  if (!row || !canManage(c, row.uploaded_by)) return c.json({ error: "Not found" }, 404);
  const ready = row.status === "ready";
  if (ready && !(await canSeeBook(c.env.DB, c.get("user"), id))) return c.json({ error: "Not found" }, 404);
  const len = Number(c.req.header("content-length"));
  if (!len || len > 2 * 1024 * 1024) return c.json({ error: "Cover must be under 2 MB" }, 400);
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  const type = bytes.length <= 2 * 1024 * 1024 ? imageType(bytes) : null;
  if (!type) return c.json({ error: "That isn't a usable image (use JPEG, PNG or WebP)" }, 400);
  const t = now();
  const key = ready ? `covers/${row.sha256}-${t}-${Math.random().toString(36).slice(2, 6)}.webp` : `covers/${row.sha256}.webp`;
  await c.env.BUCKET.put(key, bytes, { httpMetadata: { contentType: type } });
  await c.env.DB.prepare("UPDATE books SET cover_key = ?, cover_v = cover_v + 1, updated_at = ? WHERE id = ?").bind(key, t, id).run();
  if (ready) {
    if (row.cover_key && row.cover_key !== key) c.executionCtx.waitUntil(c.env.BUCKET.delete(row.cover_key).catch(() => {}));
    void logActivity(c, "book.cover", { type: "book", id, label: await labelOf(c, "books", id) }, "replaced the cover");
  }
  return c.json({ ok: true });
});

books.delete("/:id/cover", requireUploader, async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT status, uploaded_by, cover_key FROM books WHERE id = ? AND status = 'ready'").bind(id)
    .first<{ status: string; uploaded_by: string | null; cover_key: string | null }>();
  if (!row || !canManage(c, row.uploaded_by) || !(await canSeeBook(c.env.DB, c.get("user"), id))) return c.json({ error: "Not found" }, 404);
  await c.env.DB.prepare("UPDATE books SET cover_key = NULL, cover_v = cover_v + 1, updated_at = ? WHERE id = ?").bind(now(), id).run();
  if (row.cover_key) c.executionCtx.waitUntil(c.env.BUCKET.delete(row.cover_key).catch(() => {}));
  void logActivity(c, "book.cover", { type: "book", id, label: await labelOf(c, "books", id) }, "removed the cover");
  return c.json({ ok: true });
});

/** Step 3: verify the object landed in R2 and publish the book. */
books.post("/:id/commit", requireUploader, async (c) => {
  const row = await c.env.DB.prepare("SELECT r2_key, size_bytes, uploaded_by FROM books WHERE id = ? AND status = 'pending'")
    .bind(c.req.param("id")).first<{ r2_key: string; size_bytes: number; uploaded_by: string | null }>();
  if (!row || !canManage(c, row.uploaded_by)) return c.json({ error: "No pending upload with this id" }, 404);
  const head = await c.env.BUCKET.head(row.r2_key);
  if (!head || head.size !== row.size_bytes) return c.json({ error: "File not uploaded correctly" }, 400);
  // the details may have been corrected while the file was uploading; apply them as the book is published
  const b = await c.req.json<any>().catch(() => ({}));
  if (Array.isArray(b.authors)) { b.authors = await canonAuthors(c.env.DB, b.authors.map((n: unknown) => String(n).trim().slice(0, 200)).filter(Boolean)); await ensureAuthors(c.env.DB, b.authors); }
  const { sets, vals } = metaUpdates(b);
  const vis = chosenVisibility(c.get("user"), b.visibility);
  if (vis) { sets.push("visibility = ?"); vals.push(vis); }
  if (vis === "private" && c.get("user").role !== "admin") await keepOwnAccess(c.env.DB, c.req.param("id"), c.get("user").id);
  // an admin's upload is published, and so is anyone's while uploads are open to everyone; otherwise it waits for an admin to approve it
  const published = c.get("user").role === "admin" || c.get("user").globalUploads;
  sets.push("status = 'ready'", "approved = ?", "updated_at = ?"); vals.push(published ? 1 : 0, now());
  await c.env.DB.prepare(`UPDATE books SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, c.req.param("id")).run();
  void logActivity(c, "book.upload", { type: "book", id: c.req.param("id"), label: await labelOf(c, "books", c.req.param("id")) }, published ? null : "waiting for approval");
  return c.json({ ok: true, approved: published });
});

// ---- the uploader shares their own book with chosen people (admins use the access panel above) ----
const MAX_SHARE = 50;
const personName = (name: string | null) => name?.trim() || "A member"; // never any part of an email address

async function shareTarget(c: C) {
  const me = c.get("user");
  const row = await c.env.DB.prepare("SELECT id, title, visibility, approved FROM books WHERE id = ? AND status = 'ready' AND uploaded_by = ?").bind(c.req.param("id"), me.id)
    .first<{ id: string; title: string; visibility: Visibility; approved: number }>();
  // only the uploader, only while they can still see it (an admin may have taken it away), only plain public or private books
  if (!row || !(await canSeeBook(c.env.DB, me, row.id))) return null;
  return row;
}

books.get("/:id/share", async (c) => {
  const row = await shareTarget(c);
  if (!row) return c.json({ error: "Not found" }, 404);
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.name, EXISTS (SELECT 1 FROM book_access ba WHERE ba.book_id = ? AND ba.user_id = u.id) AS shared
       FROM users u WHERE u.disabled = 0 AND u.id != ? ORDER BY u.name COLLATE NOCASE, u.email`,
  ).bind(row.id, c.get("user").id).all<{ id: string; name: string | null; shared: number }>();
  return c.json({ visibility: row.visibility, locked: row.visibility === "premium" || !row.approved, people: results.map((r) => ({ id: r.id, name: personName(r.name), shared: !!r.shared })) });
});

books.put("/:id/share", async (c) => {
  const row = await shareTarget(c);
  if (!row) return c.json({ error: "Not found" }, 404);
  if (row.visibility === "premium") return c.json({ error: "An admin made this book premium-only. Ask them to change who can see it." }, 403);
  if (!row.approved) return c.json({ error: "This book is still waiting for approval." }, 403);
  const me = c.get("user");
  const b = await c.req.json<{ visibility?: string; userIds?: unknown }>().catch(() => ({}) as any);
  if (b.visibility !== "public" && b.visibility !== "private") return c.json({ error: "Choose everyone or only you and chosen people" }, 400);
  let ids: string[] = [];
  if (b.visibility === "private") {
    const wanted = Array.isArray(b.userIds) ? [...new Set(b.userIds.map(String))].filter((u) => u !== me.id) : [];
    if (wanted.length > MAX_SHARE) return c.json({ error: `You can share a book with up to ${MAX_SHARE} people` }, 400);
    for (let i = 0; i < wanted.length; i += 50) {
      const part = wanted.slice(i, i + 50);
      const { results } = await c.env.DB.prepare(`SELECT id FROM users WHERE disabled = 0 AND id IN (${part.map(() => "?").join(",")})`).bind(...part).all<{ id: string }>();
      ids.push(...results.map((r) => r.id));
    }
  }
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE books SET visibility = ?, updated_at = ? WHERE id = ?").bind(b.visibility, now(), row.id),
    c.env.DB.prepare("DELETE FROM book_access WHERE book_id = ?").bind(row.id),
    ...(b.visibility === "private" ? [me.id, ...ids].map((u) => c.env.DB.prepare("INSERT OR IGNORE INTO book_access (book_id, user_id) VALUES (?,?)").bind(row.id, u)) : []),
  ]);
  void logActivity(c, "book.access", { type: "book", id: row.id, label: row.title }, b.visibility === "private" ? `shared with ${ids.length} ${ids.length === 1 ? "person" : "people"}` : "made public by its uploader");
  return c.json({ ok: true, shared: ids.length });
});

// ---- admin: who can see this book ----
books.get("/:id/access", requireAdmin, async (c) => {
  const row = await c.env.DB.prepare("SELECT visibility FROM books WHERE id = ?").bind(c.req.param("id")).first<{ visibility: Visibility }>();
  if (!row) return c.json({ error: "Not found" }, 404);
  const { results } = await c.env.DB.prepare("SELECT user_id FROM book_access WHERE book_id = ?").bind(c.req.param("id")).all<{ user_id: string }>();
  return c.json({ visibility: row.visibility, userIds: results.map((r) => r.user_id) });
});

books.put("/:id/access", requireAdmin, async (c) => {
  const b = await c.req.json<{ visibility?: string; userIds?: unknown }>().catch(() => ({}) as any);
  if (!VISIBILITIES.includes(b.visibility as Visibility)) return c.json({ error: "Invalid visibility" }, 400);
  const id = c.req.param("id");
  const exists = await c.env.DB.prepare("SELECT 1 FROM books WHERE id = ?").bind(id).first();
  if (!exists) return c.json({ error: "Not found" }, 404);
  const ids = b.visibility === "private" && Array.isArray(b.userIds) ? [...new Set(b.userIds.map(String))].slice(0, 500) : [];
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE books SET visibility = ?, updated_at = ? WHERE id = ?").bind(b.visibility, now(), id),
    c.env.DB.prepare("DELETE FROM book_access WHERE book_id = ?").bind(id),
    // INSERT..SELECT so unknown user ids are silently dropped
    ...ids.map((uid) => c.env.DB.prepare("INSERT OR IGNORE INTO book_access (book_id, user_id) SELECT ?, id FROM users WHERE id = ?").bind(id, uid)),
  ]);
  void logActivity(c, "book.access", { type: "book", id, label: await labelOf(c, "books", id) }, b.visibility === "private" ? `private, ${ids.length} ${ids.length === 1 ? "person" : "people"}` : b.visibility);
  return c.json({ ok: true });
});

/** Set a book's categories (replaces the list). Admins, or the uploader for their own book. Unknown ids are dropped. */
books.put("/:id/categories", async (c) => {
  const id = c.req.param("id");
  const own = await c.env.DB.prepare("SELECT uploaded_by, status FROM books WHERE id = ?").bind(id).first<{ uploaded_by: string | null; status: string }>();
  if (!own || !canManage(c, own.uploaded_by)) return c.json({ error: "Not found" }, 404);
  if (own.status === "ready" && !(await canSeeBook(c.env.DB, c.get("user"), id))) return c.json({ error: "Not found" }, 404);
  const b = await c.req.json<{ categoryIds?: unknown }>().catch(() => ({}) as any);
  if (!Array.isArray(b.categoryIds)) return c.json({ error: "categoryIds must be a list" }, 400);
  const ids = [...new Set(b.categoryIds.map(String))].slice(0, 50);
  const names = async (list: string[]) => list.length ? (await c.env.DB.prepare(`SELECT name FROM categories WHERE id IN (${list.map(() => "?").join(",")}) ORDER BY name COLLATE NOCASE`).bind(...list).all<{ name: string }>()).results.map((r) => r.name).join(", ") : "";
  const oldCats = (await c.env.DB.prepare("SELECT category_id FROM book_categories WHERE book_id = ?").bind(id).all<{ category_id: string }>()).results.map((r) => r.category_id);
  const oldNames = await names(oldCats);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM book_categories WHERE book_id = ?").bind(id),
    ...ids.map((cid) => c.env.DB.prepare("INSERT OR IGNORE INTO book_categories (book_id, category_id) SELECT ?, id FROM categories WHERE id = ?").bind(id, cid)),
  ]);
  const newNames = await names(ids as string[]);
  void logActivity(c, "book.categories", { type: "book", id, label: await labelOf(c, "books", id) }, oldNames === newNames ? `${ids.length} categor${ids.length === 1 ? "y" : "ies"}` : changeDetail([{ f: "categories", a: oldNames || "none", b: newNames || "none" }]));
  return c.json({ ok: true });
});

/** Who a book is recommended to: on or off, and (if narrowed) which people. An empty list means everyone. */
books.get("/:id/recommended", requireAdmin, async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT recommended FROM books WHERE id = ? AND status = 'ready'").bind(id).first<{ recommended: number }>();
  if (!row) return c.json({ error: "Not found" }, 404);
  const { results } = await c.env.DB.prepare("SELECT user_id FROM book_recommend_for WHERE book_id = ?").bind(id).all<{ user_id: string }>();
  return c.json({ on: !!row.recommended, userIds: results.map((r) => r.user_id) });
});

/** Admins pick books to show in the "Recommended" row: to everyone, or only to chosen people. */
books.put("/:id/recommended", requireAdmin, async (c) => {
  const b = await c.req.json<{ on?: unknown; userIds?: unknown }>().catch(() => ({}) as any);
  if (typeof b.on !== "boolean") return c.json({ error: "on must be true or false" }, 400);
  const id = c.req.param("id");
  const chosen: string[] = b.on && Array.isArray(b.userIds) ? [...new Set<string>(b.userIds.map(String))].slice(0, 200) : [];
  const exists = await c.env.DB.prepare("SELECT 1 FROM books WHERE id = ? AND status = 'ready'").bind(id).first();
  if (!exists) return c.json({ error: "Not found" }, 404);
  // People who can be chosen: they exist and are not disabled. Checked first, so a bad list can't quietly turn "some people" into "everyone".
  const valid = chosen.length
    ? (await c.env.DB.prepare(`SELECT id, COALESCE(NULLIF(name, ''), email) AS n FROM users WHERE disabled = 0 AND id IN (${chosen.map(() => "?").join(",")})`).bind(...chosen).all<{ id: string; n: string }>()).results
    : [];
  if (chosen.length && !valid.length) return c.json({ error: "None of those people can be chosen" }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE books SET recommended = ?, updated_at = ? WHERE id = ?").bind(b.on ? 1 : 0, now(), id),
    c.env.DB.prepare("DELETE FROM book_recommend_for WHERE book_id = ?").bind(id),
    ...valid.map((u) => c.env.DB.prepare("INSERT OR IGNORE INTO book_recommend_for (book_id, user_id) VALUES (?, ?)").bind(id, u.id)),
  ]);
  const detail = !b.on ? "stopped recommending it" : valid.length ? `recommended it to ${valid.map((u) => u.n).join(", ")}` : "recommended it to everyone";
  void logActivity(c, "book.recommend", { type: "book", id, label: await labelOf(c, "books", id) }, detail.slice(0, 280));
  return c.json({ ok: true });
});

/**
 * Change details on many books at once. Admins can change any book; uploaders only their own (others are skipped, not an
 * error). Only the fields that are present change. Visibility is admin-only; "private" here means admins only, and clears
 * any list of named people, so nobody keeps access they were given for an earlier setting.
 */
books.post("/bulk-edit", requireUploader, async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const ids: string[] = Array.isArray(b.bookIds) ? [...new Set<string>(b.bookIds.map(String))].slice(0, 500) : [];
  if (!ids.length) return c.json({ error: "Choose some books" }, 400);
  const me = c.get("user");
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) || null : v === null ? null : undefined);

  const visibility = b.visibility as Visibility | undefined;
  if (visibility !== undefined) {
    if (me.role !== "admin") return c.json({ error: "Only admins can change who sees a book" }, 403);
    if (!VISIBILITIES.includes(visibility)) return c.json({ error: "Invalid visibility" }, 400);
  }
  const authorsMode = b.authors?.mode === "add" ? "add" : b.authors?.mode === "set" ? "set" : null;
  const names: string[] = await canonAuthors(c.env.DB, authorsMode && Array.isArray(b.authors?.names)
    ? [...new Set<string>(b.authors.names.map((n: unknown) => String(n).trim().slice(0, 200)).filter(Boolean))].slice(0, 20) : []);
  if (authorsMode === "add" && !names.length) return c.json({ error: "Enter at least one author to add" }, 400);
  const series = b.series === undefined ? undefined : text(b.series?.name, 300); // undefined = leave alone, null = clear
  const startAt = Number.isFinite(Number(b.series?.startAt)) ? Number(b.series.startAt) : 1;
  const numbering = series !== undefined && series !== null && b.series?.number === true;
  const language = b.language === undefined ? undefined : text(b.language, 20);
  if (visibility === undefined && !authorsMode && series === undefined && language === undefined) return c.json({ error: "Nothing to change" }, 400);

  // only books that exist, are published and that this person may change (kept in the order given, for numbering)
  // ...and that they can still see (an upload an admin has since made private is no longer theirs to edit)
  const acc = canSeeSql(me, "books");
  const own = me.role === "admin" ? "" : ` AND uploaded_by = ? AND ${acc.sql}`;
  const rows = new Map<string, { id: string; authors: string; title: string; series: string | null; series_index: number | null; language: string | null; visibility: string }>();
  for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50);
    const { results } = await c.env.DB.prepare(`SELECT id, authors, title, series, series_index, language, visibility FROM books WHERE status = 'ready' AND id IN (${part.map(() => "?").join(",")})${own}`)
      .bind(...part, ...(me.role === "admin" ? [] : [me.id, ...acc.args])).all<any>();
    for (const r of results) rows.set(r.id, r);
  }
  const allowed = ids.filter((id) => rows.has(id));
  const t = now();
  const stmts: D1PreparedStatement[] = [];
  const changes: Change[] = []; let changeTotal = 0; // old and new values for the activity log (the first few are kept)
  const note = (x: Change) => { changeTotal++; if (changes.length < 8) changes.push(x); };
  allowed.forEach((id, n) => {
    const sets: string[] = [], vals: unknown[] = [];
    const old = rows.get(id)!;
    const oldAuthors = (JSON.parse(old.authors || "[]") as string[]).join(", ");
    if (visibility !== undefined) { sets.push("visibility = ?"); vals.push(visibility); if (old.visibility !== visibility) note({ t: old.title, f: "who can see it", a: old.visibility, b: visibility }); }
    if (authorsMode) {
      let list = names;
      if (authorsMode === "add") {
        const have = JSON.parse(rows.get(id)!.authors || "[]") as string[];
        const lower = new Set(have.map((a) => a.toLowerCase()));
        list = [...have, ...names.filter((a) => !lower.has(a.toLowerCase()))].slice(0, 20);
      }
      sets.push("authors = ?"); vals.push(JSON.stringify(list));
      if (list.join(", ") !== oldAuthors) note({ t: old.title, f: "authors", a: oldAuthors, b: list.join(", ") });
    }
    if (series !== undefined) {
      sets.push("series = ?"); vals.push(series);
      if ((old.series ?? "") !== (series ?? "")) note({ t: old.title, f: "series", a: old.series, b: series });
      if (series === null) { sets.push("series_index = NULL"); } else if (numbering) { sets.push("series_index = ?"); vals.push(startAt + n); if (old.series_index !== startAt + n) note({ t: old.title, f: "volume number", a: old.series_index === null ? null : String(old.series_index), b: String(startAt + n) }); }
    }
    if (language !== undefined) { sets.push("language = ?"); vals.push(language); if ((old.language ?? "") !== (language ?? "")) note({ t: old.title, f: "language", a: old.language, b: language }); }
    sets.push("updated_at = ?"); vals.push(t);
    stmts.push(c.env.DB.prepare(`UPDATE books SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id));
    if (visibility === "private") stmts.push(c.env.DB.prepare("DELETE FROM book_access WHERE book_id = ?").bind(id));
  });
  for (let i = 0; i < stmts.length; i += 100) await c.env.DB.batch(stmts.slice(i, i + 100));
  if (authorsMode) await ensureAuthors(c.env.DB, names);
  const what = [visibility !== undefined && `visibility → ${visibility}`, authorsMode && `authors (${authorsMode})`, series !== undefined && (series === null ? "series cleared" : `series “${series}”`), language !== undefined && "language"].filter(Boolean).join(", ");
  if (allowed.length) void logActivity(c, "book.bulk_edit", { type: "books", id: null, label: `${allowed.length} book${allowed.length === 1 ? "" : "s"}` }, changes.length ? changeDetail(changes, changeTotal) : what);
  return c.json({ updated: allowed.length, skipped: ids.length - allowed.length });
});

/**
 * Add and/or remove categories on many books at once. Admins can change any book; uploaders only their own
 * (other ids are skipped, not an error). Unknown ids are ignored, so nothing here can reveal whether a book exists.
 */
books.post("/bulk-categories", requireUploader, async (c) => {
  const b = await c.req.json<{ bookIds?: unknown; add?: unknown; remove?: unknown }>().catch(() => ({}) as any);
  const list = (v: unknown, max: number) => (Array.isArray(v) ? [...new Set(v.map(String))].slice(0, max) : []);
  const bookIds = list(b.bookIds, 500), add = list(b.add, 20), remove = list(b.remove, 20);
  if (!bookIds.length || (!add.length && !remove.length)) return c.json({ error: "Choose some books and a category" }, 400);
  const me = c.get("user");
  const chunks: string[][] = [];
  for (let i = 0; i < bookIds.length; i += 50) chunks.push(bookIds.slice(i, i + 50)); // D1 allows 100 bound values per statement
  const mark = (ids: string[]) => ids.map(() => "?").join(",");
  const acc = canSeeSql(me, "books"); // an upload an admin has since made private is no longer theirs to edit
  const own = me.role === "admin" ? "" : ` AND uploaded_by = ? AND ${acc.sql}`;
  const ownArgs = me.role === "admin" ? [] : [me.id, ...acc.args];
  // only books that exist, are published and that this person may change
  const allowed: string[] = [];
  for (const ch of chunks) {
    const { results } = await c.env.DB.prepare(`SELECT id FROM books WHERE status = 'ready' AND id IN (${mark(ch)})${own}`).bind(...ch, ...ownArgs).all<{ id: string }>();
    allowed.push(...results.map((r) => r.id));
  }
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < allowed.length; i += 50) {
    const ch = allowed.slice(i, i + 50);
    for (const cid of add) stmts.push(c.env.DB.prepare(`INSERT OR IGNORE INTO book_categories (book_id, category_id) SELECT b.id, c.id FROM books b, categories c WHERE c.id = ? AND b.id IN (${mark(ch)})`).bind(cid, ...ch));
    for (const cid of remove) stmts.push(c.env.DB.prepare(`DELETE FROM book_categories WHERE category_id = ? AND book_id IN (${mark(ch)})`).bind(cid, ...ch));
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  if (allowed.length) {
    const names = async (ids: string[]) => ids.length ? (await c.env.DB.prepare(`SELECT name FROM categories WHERE id IN (${mark(ids)})`).bind(...ids).all<{ name: string }>()).results.map((r) => r.name).join(", ") : "";
    const parts = [add.length ? `added “${await names(add)}”` : "", remove.length ? `removed “${await names(remove)}”` : ""].filter(Boolean);
    void logActivity(c, "book.bulk_categories", { type: "books", label: `${allowed.length} book${allowed.length === 1 ? "" : "s"}` }, parts.join("; "));
  }
  return c.json({ updated: allowed.length, skipped: bookIds.length - allowed.length });
});

/** The editable details in a request body, as SQL assignments (only fields that are present and valid). */
function metaUpdates(b: any) {
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (typeof b.title === "string" && b.title.trim()) {
    sets.push("title = ?", "sort_title = ?");
    vals.push(b.title.trim().slice(0, 500), sortTitle(b.title));
  }
  if (Array.isArray(b.authors)) { sets.push("authors = ?"); vals.push(JSON.stringify(b.authors.map((a: unknown) => String(a).trim().slice(0, 200)).filter(Boolean).slice(0, 20))); }
  const CAPS = { series: 300, description: 5000, language: 20, publisher: 300 } as const;
  for (const f of ["series", "description", "language", "publisher"] as const) {
    if (typeof b[f] === "string" || b[f] === null) { sets.push(`${f} = ?`); vals.push(b[f]?.trim().slice(0, CAPS[f]) || null); }
  }
  // "written with AI" is kept only when the editor says the text is still the AI's draft
  if (typeof b.description === "string" || b.description === null) { sets.push("description_ai = ?"); vals.push(b.descriptionAi === true && b.description?.trim() ? 1 : 0); }
  if (b.seriesIndex === null || Number.isFinite(b.seriesIndex)) { sets.push("series_index = ?"); vals.push(b.seriesIndex); }
  if (typeof b.twoPage === "boolean") { sets.push("two_page = ?"); vals.push(b.twoPage ? 1 : 0); }
  return { sets, vals };
}

books.patch("/:id", async (c) => {
  const own = await c.env.DB.prepare("SELECT uploaded_by FROM books WHERE id = ? AND status = 'ready'").bind(c.req.param("id")).first<{ uploaded_by: string | null }>();
  if (!own || !(await canSeeBook(c.env.DB, c.get("user"), c.req.param("id")))) return c.json({ error: "Not found" }, 404);
  if (!canManage(c, own.uploaded_by)) return c.json({ error: "You can only edit books you uploaded" }, 403);
  const b = await c.req.json<any>().catch(() => ({}));
  if (Array.isArray(b.authors)) b.authors = await canonAuthors(c.env.DB, b.authors.map((n: unknown) => String(n).trim().slice(0, 200)).filter(Boolean));
  const { sets, vals } = metaUpdates(b);
  if (!sets.length) return c.json({ error: "Nothing to update" }, 400);
  const before = await c.env.DB.prepare(`SELECT ${EDIT_COLS} FROM books WHERE id = ?`).bind(c.req.param("id")).first<any>(); // for the activity log: what it was
  sets.push("updated_at = ?"); vals.push(now());
  const res = await c.env.DB.prepare(`UPDATE books SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, c.req.param("id")).run();
  if (!res.meta.changes) return c.json({ error: "Not found" }, 404);
  if (Array.isArray(b.authors)) await ensureAuthors(c.env.DB, b.authors);
  const changed = ["title", "authors", "series", "seriesIndex", "description", "language", "publisher", "twoPage"].filter((f) => b[f] !== undefined);
  const after = await c.env.DB.prepare(`SELECT ${EDIT_COLS} FROM books WHERE id = ?`).bind(c.req.param("id")).first<any>();
  const diff = before && after ? diffBook(before, after) : [];
  void logActivity(c, "book.edit", { type: "book", id: c.req.param("id"), label: await labelOf(c, "books", c.req.param("id")) }, diff.length ? changeDetail(diff) : changed.join(", "));
  return c.json({ ok: true });
});

books.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT r2_key, cover_key, uploaded_by, status, title FROM books WHERE id = ?").bind(id)
    .first<{ r2_key: string; cover_key: string | null; uploaded_by: string | null; status: string; title: string }>();
  if (!row) return c.json({ error: "Not found" }, 404);
  if (row.status === "ready") {
    if (!(await canSeeBook(c.env.DB, c.get("user"), id))) return c.json({ error: "Not found" }, 404);
    if (!canManage(c, row.uploaded_by)) return c.json({ error: "You can only delete books you uploaded" }, 403);
  } else if (!canManage(c, row.uploaded_by)) {
    return c.json({ error: "Not found" }, 404); // unfinished uploads exist only for their owner and admins
  }
  // Row first: if storage then fails we are left with a stray file (visible on the Storage page), never a
  // published book whose file is gone.
  await c.env.DB.prepare("DELETE FROM books WHERE id = ?").bind(id).run();
  try { await c.env.BUCKET.delete([row.r2_key, ...(row.cover_key ? [row.cover_key] : [])]); } catch (e) { console.error("R2 delete failed", e); }
  if (row.status === "ready") void logActivity(c, "book.delete", { type: "book", id: null, label: row.title });
  return c.json({ ok: true });
});
