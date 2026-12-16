import { Hono, type Context } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireReady } from "../auth/middleware";
import { canSeeBook, canSeeSql, isPremium } from "../access";
import { shape } from "./books";
import { canonicalRef, resolveBundleEntries } from "./bundles";

// "Lists": per-user reading lists over the shared library.
// Audience: 'private' (owner only) | 'public' (every member) | 'premium' (premium members only).
// Books inside a list are always filtered by what the *viewer* may see, so a shared list can never
// reveal a restricted book (it is hidden from the contents and from the counts).
export const shelves = new Hono<AppEnv>();
shelves.use("*", requireReady);

const MAX_LISTS = 100;
type Audience = "private" | "public" | "premium";
const AUDIENCES: Audience[] = ["private", "public", "premium"];
const cleanName = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
type C = Context<AppEnv>;

const audienceOf = (r: { is_public: number; premium_only: number }): Audience => (!r.is_public ? "private" : r.premium_only ? "premium" : "public");
const toColumns = (a: Audience) => ({ is_public: a === "private" ? 0 : 1, premium_only: a === "premium" ? 1 : 0 });
// Members see a person's chosen name only; never any part of their email address.
const ownerName = (name: string | null) => name?.trim() || "A member";

/** SQL (with leading AND-less condition) for lists the viewer may open: own, or shared to an audience they belong to. */
function listVisibleSql(c: C, alias = "s") {
  const u = c.get("user");
  return {
    // someone else's shared list stops being visible as soon as its owner is disabled
    sql: `(${alias}.user_id = ? OR ((EXISTS (SELECT 1 FROM shelf_members m WHERE m.shelf_id = ${alias}.id AND m.user_id = ?)
          OR (${alias}.is_public = 1 AND (${alias}.premium_only = 0 OR ? = 1)))
          AND NOT EXISTS (SELECT 1 FROM users ou WHERE ou.id = ${alias}.user_id AND ou.disabled = 1)))`,
    args: [u.id, u.id, isPremium(u) ? 1 : 0] as unknown[],
  };
}

/** Subquery counting only the books the viewer may see. */
function countSql(c: C, listAlias = "s") {
  const acc = canSeeSql(c.get("user"), "b");
  return {
    sql: `(SELECT COUNT(*) FROM shelf_books sb JOIN books b ON b.id = sb.book_id AND b.status = 'ready' AND ${acc.sql} WHERE sb.shelf_id = ${listAlias}.id)`,
    args: acc.args,
  };
}

async function owns(c: C, id: string) {
  return !!(await c.env.DB.prepare("SELECT 1 FROM shelves WHERE id = ? AND user_id = ?").bind(id, c.get("user").id).first());
}
async function visible(c: C, id: string) {
  const v = listVisibleSql(c);
  return !!(await c.env.DB.prepare(`SELECT 1 FROM shelves s WHERE s.id = ? AND ${v.sql}`).bind(id, ...v.args).first());
}

/** Owner, or a person the owner picked: they may add and remove books (but never manage the list). */
async function canEdit(c: C, id: string) {
  const me = c.get("user").id;
  return !!(await c.env.DB.prepare(
    `SELECT 1 FROM shelves s WHERE s.id = ? AND (s.user_id = ? OR (EXISTS (SELECT 1 FROM shelf_members m WHERE m.shelf_id = s.id AND m.user_id = ?)
       AND NOT EXISTS (SELECT 1 FROM users ou WHERE ou.id = s.user_id AND ou.disabled = 1)))`,
  ).bind(id, me, me).first());
}
const peopleSql = "(SELECT COUNT(*) FROM shelf_members pm JOIN users pu ON pu.id = pm.user_id AND pu.disabled = 0 WHERE pm.shelf_id = s.id)";

/**
 * Bundles held by the given lists, resolved for the current viewer. Counts only include bundles the
 * viewer may see, so a shared list never reveals (even by number) a bundle they can't open.
 */
async function bundleInfo(c: C, listIds: string[]) {
  const refs = new Map<string, string[]>();
  const rows: { shelf_id: string; ref: string }[] = [];
  for (let i = 0; i < listIds.length; i += 80) { // D1 limits bound parameters per query
    const chunk = listIds.slice(i, i + 80);
    const res = await c.env.DB.prepare(`SELECT shelf_id, ref FROM shelf_bundles WHERE shelf_id IN (${chunk.map(() => "?").join(",")}) ORDER BY added_at DESC`)
      .bind(...chunk).all<{ shelf_id: string; ref: string }>();
    rows.push(...res.results);
  }
  for (const r of rows) refs.set(r.shelf_id, [...(refs.get(r.shelf_id) ?? []), r.ref]);
  const resolved = await resolveBundleEntries(c, [...new Set(rows.map((r) => r.ref))]);
  const counts = new Map<string, number>();
  for (const [lid, rs] of refs) counts.set(lid, rs.filter((r) => resolved.has(r)).length);
  return { refs, counts, resolved };
}

// ---- my lists ----
shelves.get("/", async (c) => {
  const bookId = c.req.query("bookId");
  const bundleRef = c.req.query("bundleRef") ? canonicalRef(c.req.query("bundleRef")!) : undefined;
  const cnt = countSql(c);
  const has = bookId ? "EXISTS(SELECT 1 FROM shelf_books x WHERE x.shelf_id = s.id AND x.book_id = ?)" : "0";
  // the "add to list" picker also offers lists others shared with me (I may add books to those)
  const withShared = c.req.query("withShared") === "1";
  const me = c.get("user").id;
  const args = [...(bookId ? [bookId] : []), ...cnt.args, me, ...(withShared ? [me] : [])];
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.name, s.is_public, s.premium_only, s.user_id, u.name AS owner_name, ${has} AS has, ${cnt.sql} AS count, ${peopleSql} AS people
       FROM shelves s JOIN users u ON u.id = s.user_id
      WHERE s.user_id = ?${withShared ? " OR (u.disabled = 0 AND EXISTS (SELECT 1 FROM shelf_members wm WHERE wm.shelf_id = s.id AND wm.user_id = ?))" : ""}
      ORDER BY s.name COLLATE NOCASE`,
  ).bind(...args).all();
  const info = await bundleInfo(c, results.map((r: any) => r.id));
  return c.json({
    lists: results.map((r: any) => ({
      id: r.id, name: r.name, count: r.count + (info.counts.get(r.id) ?? 0), audience: audienceOf(r), isPublic: !!r.is_public, people: r.people,
      ...(r.user_id !== me ? { by: ownerName(r.owner_name) } : {}),
      has: !!r.has || (!!bundleRef && (info.refs.get(r.id) ?? []).includes(bundleRef)),
    })),
  });
});

// ---- shared lists from other people (must be registered before /:id routes) ----
shelves.get("/public", async (c) => {
  const cnt = countSql(c);
  const premium = isPremium(c.get("user")) ? 1 : 0;
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.name, u.name AS owner_name, u.email, ${cnt.sql} AS count,
            EXISTS (SELECT 1 FROM shelf_members wm WHERE wm.shelf_id = s.id AND wm.user_id = ?) AS with_me
       FROM shelves s JOIN users u ON u.id = s.user_id
      WHERE ((s.is_public = 1 AND (s.premium_only = 0 OR ? = 1)) OR EXISTS (SELECT 1 FROM shelf_members m WHERE m.shelf_id = s.id AND m.user_id = ?))
        AND s.user_id != ? AND u.disabled = 0
      ORDER BY s.name COLLATE NOCASE`,
  ).bind(...cnt.args, c.get("user").id, premium, c.get("user").id, c.get("user").id).all();
  const info = await bundleInfo(c, results.map((r: any) => r.id));
  return c.json({ lists: results.map((r: any) => ({ id: r.id, name: r.name, count: r.count + (info.counts.get(r.id) ?? 0), owner: ownerName(r.owner_name), withMe: !!r.with_me })) });
});

shelves.post("/", async (c) => {
  const body = await c.req.json<{ name?: string; audience?: string }>().catch(() => ({}) as any);
  const name = cleanName(body.name);
  if (!name) return c.json({ error: "Give the list a name" }, 400);
  const audience: Audience = AUDIENCES.includes(body.audience as Audience) ? (body.audience as Audience) : "private";
  if (audience === "premium" && !isPremium(c.get("user"))) return c.json({ error: "Only premium members can share premium lists" }, 403);
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM shelves WHERE user_id = ?").bind(c.get("user").id).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_LISTS) return c.json({ error: "List limit reached" }, 400);
  const id = crypto.randomUUID();
  const col = toColumns(audience);
  try {
    await c.env.DB.prepare("INSERT INTO shelves (id, user_id, name, is_public, premium_only, created_at) VALUES (?,?,?,?,?,?)")
      .bind(id, c.get("user").id, name, col.is_public, col.premium_only, now()).run();
  } catch (e) {
    if (!/UNIQUE/i.test(String((e as any)?.message ?? e))) throw e;
    return c.json({ error: "You already have a list with that name" }, 409);
  }
  return c.json({ id, name }, 201);
});

// ---- a single list (mine, or shared with me) ----
shelves.get("/:id", async (c) => {
  const v = listVisibleSql(c);
  const cnt = countSql(c);
  const r = await c.env.DB.prepare(
    `SELECT s.id, s.name, s.is_public, s.premium_only, s.user_id, u.name AS owner_name, u.email, ${cnt.sql} AS count, ${peopleSql} AS people,
            EXISTS (SELECT 1 FROM shelf_members wm WHERE wm.shelf_id = s.id AND wm.user_id = ?) AS with_me
       FROM shelves s JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND ${v.sql}`,
  ).bind(...cnt.args, c.get("user").id, c.req.param("id"), ...v.args).first<any>();
  if (!r) return c.json({ error: "Not found" }, 404);
  const info = await bundleInfo(c, [r.id]);
  return c.json({
    list: {
      id: r.id, name: r.name, count: r.count + (info.counts.get(r.id) ?? 0), audience: audienceOf(r), isPublic: !!r.is_public,
      mine: r.user_id === c.get("user").id, owner: ownerName(r.owner_name), people: r.people, canEdit: r.user_id === c.get("user").id || !!r.with_me,
    },
  });
});

shelves.patch("/:id", async (c) => {
  const body = await c.req.json<{ name?: string; audience?: string }>().catch(() => ({}) as any);
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (body.name !== undefined) {
    const name = cleanName(body.name);
    if (!name) return c.json({ error: "Give the list a name" }, 400);
    sets.push("name = ?"); vals.push(name);
  }
  if (body.audience !== undefined) {
    if (!AUDIENCES.includes(body.audience as Audience)) return c.json({ error: "Invalid audience" }, 400);
    if (body.audience === "premium" && !isPremium(c.get("user"))) return c.json({ error: "Only premium members can share premium lists" }, 403);
    const col = toColumns(body.audience as Audience);
    sets.push("is_public = ?", "premium_only = ?"); vals.push(col.is_public, col.premium_only);
  }
  if (!sets.length) return c.json({ error: "Nothing to update" }, 400);
  try {
    const res = await c.env.DB.prepare(`UPDATE shelves SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`).bind(...vals, c.req.param("id"), c.get("user").id).run();
    if (!res.meta.changes) return c.json({ error: "Not found" }, 404);
  } catch (e) {
    if (!/UNIQUE/i.test(String((e as any)?.message ?? e))) throw e;
    return c.json({ error: "You already have a list with that name" }, 409);
  }
  return c.json({ ok: true });
});

shelves.delete("/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM shelves WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("user").id).run();
  return c.json({ ok: true });
});

/** Save a copy of a visible list as my own private list. Only books I can see are copied. */
shelves.post("/:id/copy", async (c) => {
  const src = c.req.param("id");
  const v = listVisibleSql(c);
  const row = await c.env.DB.prepare(`SELECT s.name FROM shelves s WHERE s.id = ? AND ${v.sql}`).bind(src, ...v.args).first<{ name: string }>();
  if (!row) return c.json({ error: "Not found" }, 404);
  const me = c.get("user").id;
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM shelves WHERE user_id = ?").bind(me).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_LISTS) return c.json({ error: "List limit reached" }, 400);

  const taken = new Set((await c.env.DB.prepare("SELECT name FROM shelves WHERE user_id = ?").bind(me).all<{ name: string }>()).results.map((r) => r.name.toLowerCase()));
  let name = row.name;
  for (let i = 1; taken.has(name.toLowerCase()); i++) name = `${row.name.slice(0, 50)} (${i === 1 ? "copy" : `copy ${i}`})`;

  const id = crypto.randomUUID();
  const t = now();
  const acc = canSeeSql(c.get("user"), "b");
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO shelves (id, user_id, name, is_public, premium_only, created_at) VALUES (?,?,?,0,0,?)").bind(id, me, name, t),
    c.env.DB.prepare(
      `INSERT INTO shelf_books (shelf_id, book_id, added_at)
       SELECT ?, sb.book_id, ? FROM shelf_books sb JOIN books b ON b.id = sb.book_id AND b.status = 'ready' AND ${acc.sql} WHERE sb.shelf_id = ?`,
    ).bind(id, t, ...acc.args, src),
  ]);
  // bundles too, but only the ones the copier can actually see
  const info = await bundleInfo(c, [src]);
  const keep = (info.refs.get(src) ?? []).filter((r) => info.resolved.has(r));
  if (keep.length) {
    await c.env.DB.batch(keep.map((r) => c.env.DB.prepare("INSERT OR IGNORE INTO shelf_bundles (shelf_id, ref, added_at) VALUES (?,?,?)").bind(id, r, t)));
  }
  return c.json({ id, name }, 201);
});

// ---- books in a list ----
shelves.get("/:id/books", async (c) => {
  const id = c.req.param("id");
  if (!(await visible(c, id))) return c.json({ error: "Not found" }, 404);
  const acc = canSeeSql(c.get("user"), "b");
  const { results } = await c.env.DB.prepare(
    `SELECT b.id, b.title, b.authors, b.series, b.series_index, b.description, b.language, b.publisher, b.format, b.size_bytes, b.visibility,
            CASE WHEN b.cover_key IS NULL THEN 0 ELSE 1 END AS has_cover, b.cover_v, b.added_at
       FROM shelf_books sb JOIN books b ON b.id = sb.book_id
      WHERE sb.shelf_id = ? AND b.status = 'ready' AND ${acc.sql} ORDER BY sb.added_at DESC`,
  ).bind(id, ...acc.args).all();
  const info = await bundleInfo(c, [id]);
  const bundles = (info.refs.get(id) ?? []).map((r) => info.resolved.get(r)).filter((e): e is NonNullable<typeof e> => !!e);
  return c.json({ books: results.map(shape), bundles });
});

shelves.put("/:id/books/:bookId", async (c) => {
  const id = c.req.param("id");
  if (!(await canEdit(c, id))) return c.json({ error: "Not found" }, 404);
  if (!(await canSeeBook(c.env.DB, c.get("user"), c.req.param("bookId")))) return c.json({ error: "Book not found" }, 404);
  await c.env.DB.prepare("INSERT OR IGNORE INTO shelf_books (shelf_id, book_id, added_at) VALUES (?,?,?)").bind(id, c.req.param("bookId"), now()).run();
  return c.json({ ok: true });
});

/** Add a bundle (or automatic series group) to my list: PUT /api/lists/:id/bundles?ref=... */
shelves.put("/:id/bundles", async (c) => {
  const id = c.req.param("id");
  if (!(await canEdit(c, id))) return c.json({ error: "Not found" }, 404);
  const ref = canonicalRef(c.req.query("ref") ?? "");
  if (!ref || ref === "series:") return c.json({ error: "Missing bundle" }, 400);
  if (!(await resolveBundleEntries(c, [ref])).has(ref)) return c.json({ error: "Bundle not found" }, 404);
  await c.env.DB.prepare("INSERT OR IGNORE INTO shelf_bundles (shelf_id, ref, added_at) VALUES (?,?,?)").bind(id, ref, now()).run();
  return c.json({ ok: true });
});

shelves.delete("/:id/bundles", async (c) => {
  const id = c.req.param("id");
  if (!(await canEdit(c, id))) return c.json({ error: "Not found" }, 404);
  await c.env.DB.prepare("DELETE FROM shelf_bundles WHERE shelf_id = ? AND ref = ?").bind(id, canonicalRef(c.req.query("ref") ?? "")).run();
  return c.json({ ok: true });
});

shelves.delete("/:id/books/:bookId", async (c) => {
  const id = c.req.param("id");
  if (!(await canEdit(c, id))) return c.json({ error: "Not found" }, 404);
  await c.env.DB.prepare("DELETE FROM shelf_books WHERE shelf_id = ? AND book_id = ?").bind(id, c.req.param("bookId")).run();
  return c.json({ ok: true });
});

// ---- people a list is shared with (owner only) ----
const MAX_PEOPLE = 50;
// never any part of an email address: a member without a name is just "A member" (still told apart by position in the list)
const personName = (name: string | null) => name?.trim() || "A member";

/** Every active member (names only, never emails) with a flag for who the list is already shared with. */
shelves.get("/:id/members", async (c) => {
  const id = c.req.param("id");
  if (!(await owns(c, id))) return c.json({ error: "Not found" }, 404);
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.name, u.email, EXISTS (SELECT 1 FROM shelf_members m WHERE m.shelf_id = ? AND m.user_id = u.id) AS shared
       FROM users u WHERE u.disabled = 0 AND u.id != ? ORDER BY u.name COLLATE NOCASE, u.email`,
  ).bind(id, c.get("user").id).all<{ id: string; name: string | null; email: string; shared: number }>();
  return c.json({ members: results.map((r) => ({ id: r.id, name: personName(r.name), shared: !!r.shared })) });
});

shelves.put("/:id/members/:userId", async (c) => {
  const id = c.req.param("id"), uid = c.req.param("userId");
  if (!(await owns(c, id))) return c.json({ error: "Not found" }, 404);
  if (uid === c.get("user").id) return c.json({ error: "That's you" }, 400);
  if (!(await c.env.DB.prepare("SELECT 1 FROM users WHERE id = ? AND disabled = 0").bind(uid).first())) return c.json({ error: "Member not found" }, 404);
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM shelf_members WHERE shelf_id = ?").bind(id).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_PEOPLE) return c.json({ error: "You can share a list with up to 50 people" }, 400);
  await c.env.DB.prepare("INSERT OR IGNORE INTO shelf_members (shelf_id, user_id, added_at) VALUES (?,?,?)").bind(id, uid, now()).run();
  return c.json({ ok: true });
});

shelves.delete("/:id/members/:userId", async (c) => {
  const id = c.req.param("id");
  if (!(await owns(c, id))) return c.json({ error: "Not found" }, 404);
  await c.env.DB.prepare("DELETE FROM shelf_members WHERE shelf_id = ? AND user_id = ?").bind(id, c.req.param("userId")).run();
  return c.json({ ok: true });
});
