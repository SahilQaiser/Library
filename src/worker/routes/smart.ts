import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireReady } from "../auth/middleware";
import { bookFilter } from "./books";

// Smart collections: my saved library filters. Each one shows the books that match right now, with a live count. Private to me.
export const smart = new Hono<AppEnv>();
smart.use("*", requireReady);

const MAX = 20;
const STATES = ["unread", "reading", "finished"];
type Filters = { category?: string; language?: string; rating?: number; state?: string };

/** Keep only the filters we know, in a safe shape. */
function clean(raw: unknown): Filters {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: Filters = {};
  const str = (v: unknown, n: number) => { const s = typeof v === "string" ? v.trim().slice(0, n) : ""; return s || undefined; };
  const category = str(r.category, 80), language = str(r.language, 40), rating = Math.floor(Number(r.rating));
  if (category) out.category = category;
  if (language) out.language = language;
  if (rating >= 1 && rating <= 5) out.rating = rating;
  if (typeof r.state === "string" && STATES.includes(r.state)) out.state = r.state;
  return out;
}
const asQuery = (f: Filters) => (k: string) => { const v = (f as Record<string, unknown>)[k]; return v === undefined ? undefined : String(v); };

smart.get("/", async (c) => {
  const me = c.get("user");
  const { results } = await c.env.DB.prepare("SELECT id, name, filters FROM smart_collections WHERE user_id = ? ORDER BY created_at, id").bind(me.id).all<any>();
  const collections = await Promise.all(results.map(async (r) => {
    let filters: Filters = {};
    try { filters = clean(JSON.parse(r.filters)); } catch { /* an unreadable one just matches everything */ }
    const f = await bookFilter(c.env.DB, me, asQuery(filters));
    const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM books WHERE ${f.where.join(" AND ")}`).bind(...f.args).first<{ n: number }>();
    return { id: r.id, name: r.name, filters, count: n?.n ?? 0 };
  }));
  return c.json({ collections });
});

smart.post("/", async (c) => {
  const b = await c.req.json<{ name?: unknown; filters?: unknown }>().catch(() => ({}) as any);
  const name = String(b.name ?? "").trim().slice(0, 60);
  const filters = clean(b.filters);
  if (!name) return c.json({ error: "Give it a name" }, 400);
  if (!Object.keys(filters).length) return c.json({ error: "Pick at least one filter first" }, 400);
  const me = c.get("user").id;
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM smart_collections WHERE user_id = ?").bind(me).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX) return c.json({ error: `You can keep up to ${MAX} smart collections` }, 400);
  const id = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO smart_collections (id, user_id, name, filters, created_at) VALUES (?,?,?,?,?)").bind(id, me, name, JSON.stringify(filters), now()).run();
  return c.json({ id, name, filters }, 201);
});

smart.patch("/:id", async (c) => {
  const name = String((await c.req.json<{ name?: unknown }>().catch(() => ({}) as any)).name ?? "").trim().slice(0, 60);
  if (!name) return c.json({ error: "Give it a name" }, 400);
  const r = await c.env.DB.prepare("UPDATE smart_collections SET name = ? WHERE id = ? AND user_id = ?").bind(name, c.req.param("id"), c.get("user").id).run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404);
});

smart.delete("/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM smart_collections WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("user").id).run();
  return c.json({ ok: true });
});
