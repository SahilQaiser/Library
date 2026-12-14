import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireAdmin, requireReady } from "../auth/middleware";
import { canSeeSql } from "../access";
import { labelOf, logActivity } from "../activity";

// Categories are admin-managed. Counts only include books the viewer may see, so a restricted book
// never reveals itself (even by number) through a category.
export const categories = new Hono<AppEnv>();
categories.use("*", requireReady);

const cleanName = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, 50);
const MAX_CATEGORIES = 200;

categories.get("/", async (c) => {
  const acc = canSeeSql(c.get("user"), "b");
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.name,
            (SELECT COUNT(*) FROM book_categories bc JOIN books b ON b.id = bc.book_id AND b.status = 'ready' AND ${acc.sql}
              WHERE bc.category_id = c.id) AS count
       FROM categories c ORDER BY c.name COLLATE NOCASE`,
  ).bind(...acc.args).all<{ id: string; name: string; count: number }>();
  const un = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM books b WHERE b.status = 'ready' AND ${acc.sql} AND NOT EXISTS (SELECT 1 FROM book_categories bc WHERE bc.book_id = b.id)`,
  ).bind(...acc.args).first<{ n: number }>();
  return c.json({ categories: results, uncategorized: un?.n ?? 0 });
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

categories.patch("/:id", requireAdmin, async (c) => {
  const b = await c.req.json<{ name?: string }>().catch(() => ({}) as any);
  const name = cleanName(b.name);
  if (!name) return c.json({ error: "Give the category a name" }, 400);
  try {
    const res = await c.env.DB.prepare("UPDATE categories SET name = ? WHERE id = ?").bind(name, c.req.param("id")).run();
    if (!res.meta.changes) return c.json({ error: "Not found" }, 404);
  } catch (e) {
    if (!/UNIQUE/i.test(String((e as any)?.message ?? e))) throw e;
    return c.json({ error: "A category with that name already exists" }, 409);
  }
  void logActivity(c, "category.rename", { type: "category", id: c.req.param("id"), label: name });
  return c.json({ ok: true });
});

categories.delete("/:id", requireAdmin, async (c) => {
  const name = await labelOf(c, "categories", c.req.param("id"));
  await c.env.DB.prepare("DELETE FROM categories WHERE id = ?").bind(c.req.param("id")).run(); // book links cascade
  if (name) void logActivity(c, "category.delete", { type: "category", label: name });
  return c.json({ ok: true });
});
