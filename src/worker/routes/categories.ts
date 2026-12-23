import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireAdmin, requireReady } from "../auth/middleware";
import { canSeeSql } from "../access";
import { cachedJson } from "../cache";
import { changeDetail, labelOf, logActivity } from "../activity";
import { languageKey, languageLabel } from "../lang";

// Categories are admin-managed. Counts only include books the viewer may see, so a restricted book
// never reveals itself (even by number) through a category.
export const categories = new Hono<AppEnv>();
categories.use("*", requireReady);

const cleanName = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, 50);
const MAX_CATEGORIES = 200;

categories.get("/", (c) => cachedJson(c, async () => {
  const acc = canSeeSql(c.get("user"), "b");
  // one pass over the memberships, grouped by category (a count per category would walk them once for each category)
  const [cats, counts] = await Promise.all([
    c.env.DB.prepare(
      `SELECT c.id, c.name, c.sort_order AS sortOrder FROM categories c
        ORDER BY CASE WHEN c.sort_order = 0 THEN 1 ELSE 0 END, c.sort_order, c.name COLLATE NOCASE`,
    ).all<{ id: string; name: string; sortOrder: number }>(),
    c.env.DB.prepare(
      `SELECT bc.category_id AS id, COUNT(*) AS n FROM book_categories bc JOIN books b ON b.id = bc.book_id AND b.status = 'ready' AND ${acc.sql}
        GROUP BY bc.category_id`,
    ).bind(...acc.args).all<{ id: string; n: number }>(),
  ]);
  const byId = new Map(counts.results.map((r) => [r.id, r.n]));
  const results = cats.results.map((r) => ({ ...r, count: byId.get(r.id) ?? 0 }));
  const un = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM books b WHERE b.status = 'ready' AND ${acc.sql} AND b.id NOT IN (SELECT book_id FROM book_categories)`,
  ).bind(...acc.args).first<{ n: number }>();
  return { categories: results, uncategorized: un?.n ?? 0 };
}, undefined, { shared: true }));

/** Which books are in a category (all of them, for an admin): how many, how many are in no other category, and the newest titles, for the log and for a delete's warning. */
async function affected(db: D1Database, id: string) {
  const { results } = await db.prepare(
    `SELECT b.title, NOT EXISTS (SELECT 1 FROM book_categories o WHERE o.book_id = b.id AND o.category_id != ?) AS only_here
       FROM book_categories bc JOIN books b ON b.id = bc.book_id WHERE bc.category_id = ? ORDER BY b.added_at DESC`,
  ).bind(id, id).all<{ title: string; only_here: number }>();
  const only = results.filter((r) => r.only_here);
  return { n: results.length, only: only.length, onlyTitles: only.slice(0, 5).map((r) => r.title), titles: results.slice(0, 8).map((r) => r.title) };
}
const nameList = (titles: string[], n: number) => titles.map((t) => `“${t}”`).join(", ") + (n > titles.length ? ` and ${n - titles.length} more` : "");

/** A look inside one category: its newest books and which languages they are in (only books the viewer may see). */
categories.get("/:id/peek", async (c) => {
  const acc = canSeeSql(c.get("user"), "b");
  const { results } = await c.env.DB.prepare(
    `SELECT b.id, b.title, b.authors, b.language, b.cover_v, CASE WHEN b.cover_key IS NULL THEN 0 ELSE 1 END AS has_cover
       FROM book_categories bc JOIN books b ON b.id = bc.book_id AND b.status = 'ready' AND ${acc.sql}
      WHERE bc.category_id = ? ORDER BY b.added_at DESC LIMIT 500`,
  ).bind(...acc.args, c.req.param("id")).all<any>();
  const langs = new Map<string, { label: string; count: number }>();
  let unset = 0;
  for (const r of results) {
    const key = languageKey(r.language);
    if (!key) { unset++; continue; }
    const cur = langs.get(key);
    if (cur) cur.count++; else langs.set(key, { label: languageLabel(key, r.language ?? undefined), count: 1 });
  }
  const admin = c.get("user").role === "admin" ? await affected(c.env.DB, c.req.param("id")) : null; // what a delete would leave without a category
  return c.json({
    total: results.length, unset, onlyHere: admin?.only ?? null, onlyHereTitles: admin?.onlyTitles ?? [],
    languages: [...langs.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    books: results.slice(0, 6).map((r) => ({ id: r.id, title: r.title, authors: JSON.parse(r.authors || "[]") as string[], hasCover: !!r.has_cover, coverV: Number(r.cover_v ?? 0) })),
  });
});

categories.post("/", requireAdmin, async (c) => {
  const b = await c.req.json<{ name?: string }>().catch(() => ({}) as any);
  const name = cleanName(b.name);
  if (!name) return c.json({ error: "Give the category a name" }, 400);
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM categories").first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_CATEGORIES) return c.json({ error: "Category limit reached" }, 400);
  const id = crypto.randomUUID();
  try {
    await c.env.DB.prepare("INSERT INTO categories (id, name, created_at) VALUES (?,?,?)").bind(id, name, now()).run();
  } catch (e) {
    if (!/UNIQUE/i.test(String((e as any)?.message ?? e))) throw e;
    return c.json({ error: "A category with that name already exists" }, 409);
  }
  void logActivity(c, "category.create", { type: "category", id, label: name });
  return c.json({ id, name }, 201);
});

/** Add several at once: one name per line. Names that already exist are skipped, and the answer says which. */
categories.post("/bulk", requireAdmin, async (c) => {
  const b = await c.req.json<{ names?: unknown }>().catch(() => ({}) as any);
  const seen = new Set<string>();
  const names = (Array.isArray(b.names) ? b.names : []).map(cleanName).filter((n: string) => n && !seen.has(n.toLowerCase()) && !!seen.add(n.toLowerCase())).slice(0, 100) as string[];
  if (!names.length) return c.json({ error: "Type at least one name" }, 400);
  let room = MAX_CATEGORIES - ((await c.env.DB.prepare("SELECT COUNT(*) AS n FROM categories").first<{ n: number }>())?.n ?? 0);
  const added: string[] = [], existed: string[] = []; let noRoom = 0;
  for (const name of names) {
    if (room <= 0) { noRoom++; continue; }
    try {
      await c.env.DB.prepare("INSERT INTO categories (id, name, created_at) VALUES (?,?,?)").bind(crypto.randomUUID(), name, now()).run();
      added.push(name); room--;
    } catch (e) {
      if (!/UNIQUE/i.test(String((e as any)?.message ?? e))) throw e;
      existed.push(name);
    }
  }
  if (added.length) void logActivity(c, "category.create", { type: "category", id: null, label: added.slice(0, 3).join(", ") + (added.length > 3 ? ` and ${added.length - 3} more` : "") }, `added ${added.length} at once: ${added.join(", ")}`);
  return c.json({ added, existed, noRoom });
});

/** Put the categories in the admin's own order (the ids, first to last). An empty list goes back to A to Z. */
categories.put("/order", requireAdmin, async (c) => {
  const b = await c.req.json<{ ids?: unknown }>().catch(() => ({}) as any);
  const ids: string[] = (Array.isArray(b.ids) ? (b.ids as unknown[]) : []).map(String).slice(0, MAX_CATEGORIES);
  const stmts = [c.env.DB.prepare("UPDATE categories SET sort_order = 0"), ...ids.map((id, i) => c.env.DB.prepare("UPDATE categories SET sort_order = ? WHERE id = ?").bind(i + 1, id))];
  for (let i = 0; i < stmts.length; i += 100) await c.env.DB.batch(stmts.slice(i, i + 100));
  void logActivity(c, "category.reorder", undefined, ids.length ? "set a custom order" : "went back to A to Z");
  return c.json({ ok: true });
});

categories.patch("/:id", requireAdmin, async (c) => {
  const b = await c.req.json<{ name?: string }>().catch(() => ({}) as any);
  const name = cleanName(b.name);
  if (!name) return c.json({ error: "Give the category a name" }, 400);
  const was = await labelOf(c, "categories", c.req.param("id"));
  try {
    const res = await c.env.DB.prepare("UPDATE categories SET name = ? WHERE id = ?").bind(name, c.req.param("id")).run();
    if (!res.meta.changes) return c.json({ error: "Not found" }, 404);
  } catch (e) {
    if (!/UNIQUE/i.test(String((e as any)?.message ?? e))) throw e;
    return c.json({ error: "A category with that name already exists" }, 409);
  }
  void logActivity(c, "category.rename", { type: "category", id: c.req.param("id"), label: name }, was ? changeDetail([{ f: "name", a: was, b: name }]) : null);
  return c.json({ ok: true });
});

/** Fold one category into another: every book in "from" joins "into" (if it isn't already), then "from" is deleted. */
categories.post("/:id/merge", requireAdmin, async (c) => {
  const from = c.req.param("id");
  const b = await c.req.json<{ into?: unknown }>().catch(() => ({}) as any);
  const into = typeof b.into === "string" ? b.into : "";
  if (!into || into === from) return c.json({ error: "Pick a different category to merge into" }, 400);
  const [a, z] = await Promise.all([labelOf(c, "categories", from), labelOf(c, "categories", into)]);
  if (!a || !z) return c.json({ error: "Not found" }, 404);
  const hit = await affected(c.env.DB, from);
  const total = hit.n;
  const moved = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM book_categories WHERE category_id = ? AND book_id NOT IN (SELECT book_id FROM book_categories WHERE category_id = ?)").bind(from, into).first<{ n: number }>())?.n ?? 0;
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT OR IGNORE INTO book_categories (book_id, category_id) SELECT book_id, ? FROM book_categories WHERE category_id = ?").bind(into, from),
    c.env.DB.prepare("DELETE FROM categories WHERE id = ?").bind(from), // the old links cascade away
  ]);
  void logActivity(c, "category.merge", { type: "category", id: into, label: z }, `merged “${a}” into it (${total} book${total === 1 ? "" : "s"})${total ? `: ${nameList(hit.titles, total)}` : ""}`);
  return c.json({ ok: true, total, moved });
});

categories.delete("/:id", requireAdmin, async (c) => {
  const name = await labelOf(c, "categories", c.req.param("id"));
  const hit = name ? await affected(c.env.DB, c.req.param("id")) : null;
  await c.env.DB.prepare("DELETE FROM categories WHERE id = ?").bind(c.req.param("id")).run(); // book links cascade
  if (name) void logActivity(c, "category.delete", { type: "category", label: name }, hit && hit.n ? `${hit.n} book${hit.n === 1 ? "" : "s"} lost it${hit.only ? ` (${hit.only} now in no category)` : ""}: ${nameList(hit.titles, hit.n)}` : "no books were in it");
  return c.json({ ok: true });
});
