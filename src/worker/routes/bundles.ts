import { Hono, type Context } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireAdmin, requireReady } from "../auth/middleware";
import { VISIBILITIES, canSeeBook, canSeeBundleSql, canSeeSql, type Visibility } from "../access";
import { shape } from "./books";
import { cachedJson } from "../cache";
import { labelOf, logActivity } from "../activity";

// Bundles group books ("volumes") into one titled, ordered set.
//  - explicit bundles: created by an admin, with their own visibility
//  - series groups:    automatic, from books that share a `series` name (≥ 2 books, not already bundled)
// Volumes always keep their own visibility: a viewer only ever sees the volumes they are allowed to see.
export const bundles = new Hono<AppEnv>();
bundles.use("*", requireReady);
type C = Context<AppEnv>;

const DONE = 0.98;
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const sortKey = (t: string) => t.toLowerCase().replace(/^(the|a|an)\s+/, "").trim();

// ---------- loading ----------
/**
 * The books this viewer may see, limited to the ones that can belong to a group: books with a series name,
 * plus books inside a bundle. Plain standalone books never take part in grouping, so they are not loaded.
 * `scope.bundleIds` narrows it further to particular bundles (and `series: false` drops series books).
 */
type Scope = { bundleIds: string[]; series: boolean } | "grouped";
async function visibleBooks(c: C, scope: Scope = "grouped") {
  const acc = canSeeSql(c.get("user"), "b");
  const seriesCond = "(b.series IS NOT NULL AND TRIM(b.series) != '')";
  const sc = scope === "grouped" || scope.bundleIds.length > 80 ? null : scope; // >80 would exceed D1's bound-parameter limit
  let grouping: string;
  const gArgs: unknown[] = [];
  if (!sc) grouping = `(${seriesCond} OR b.id IN (SELECT book_id FROM bundle_books))`;
  else {
    const parts: string[] = [];
    if (sc.series) parts.push(seriesCond);
    if (sc.bundleIds.length) { parts.push(`b.id IN (SELECT book_id FROM bundle_books WHERE bundle_id IN (${sc.bundleIds.map(() => "?").join(",")}))`); gArgs.push(...sc.bundleIds); }
    if (!parts.length) return [];
    grouping = `(${parts.join(" OR ")})`;
  }
  const { results } = await c.env.DB.prepare(
    `SELECT b.id, b.title, b.sort_title, b.authors, b.series, b.series_index, b.language, b.publisher, b.format,
            b.size_bytes, b.visibility, CASE WHEN b.cover_key IS NULL THEN 0 ELSE 1 END AS has_cover, b.cover_v, b.added_at,
            COALESCE(p.percent, 0) AS percent, COALESCE(p.updated_at, 0) AS touched
       FROM books b LEFT JOIN progress p ON p.book_id = b.id AND p.user_id = ?
      WHERE b.status = 'ready' AND ${acc.sql} AND ${grouping}`,
  ).bind(c.get("user").id, ...acc.args, ...gArgs).all<any>();
  return results.map((r) => ({ ...shape(r), percent: Number(r.percent), touched: Number(r.touched), sortTitle: String(r.sort_title) }));
}
type VBook = Awaited<ReturnType<typeof visibleBooks>>[number];
type Volume = VBook & { position: number; label: string | null };

const bySeries = (a: VBook, b: VBook) =>
  (a.seriesIndex ?? Infinity) - (b.seriesIndex ?? Infinity) || a.sortTitle.localeCompare(b.sortTitle);

interface BundleRow { id: string; title: string; description: string | null; descriptionAi: boolean; visibility: Visibility; members: { bookId: string; position: number; label: string | null }[] }

async function explicitBundles(c: C, onlyId?: string): Promise<BundleRow[]> {
  const acc = canSeeBundleSql(c.get("user"), "bu");
  const rows = (await c.env.DB.prepare(
    `SELECT bu.id, bu.title, bu.description, bu.description_ai, bu.visibility FROM bundles bu WHERE ${onlyId ? "bu.id = ? AND " : ""}${acc.sql} ORDER BY bu.sort_title`,
  ).bind(...(onlyId ? [onlyId] : []), ...acc.args).all<any>()).results;
  if (!rows.length) return [];
  const mem = (await c.env.DB.prepare(
    `SELECT bb.bundle_id, bb.book_id, bb.position, bb.label FROM bundle_books bb JOIN bundles bu ON bu.id = bb.bundle_id
      WHERE ${onlyId ? "bu.id = ? AND " : ""}${acc.sql} ORDER BY bb.bundle_id, bb.position`,
  ).bind(...(onlyId ? [onlyId] : []), ...acc.args).all<any>()).results;
  return rows.map((r) => ({
    id: r.id, title: r.title, description: r.description, descriptionAi: !!r.description_ai && !!r.description, visibility: r.visibility,
    members: mem.filter((m) => m.bundle_id === r.id).map((m) => ({ bookId: m.book_id, position: m.position, label: m.label })),
  }));
}

interface Group { kind: "bundle" | "series"; ref: string; title: string; description: string | null; descriptionAi?: boolean; visibility: Visibility; volumes: Volume[] }

function bundleGroup(b: BundleRow, vmap: Map<string, VBook>): Group {
  const volumes = b.members.filter((m) => vmap.has(m.bookId)).map((m) => ({ ...vmap.get(m.bookId)!, position: m.position, label: m.label }));
  return { kind: "bundle", ref: b.id, title: b.title, description: b.description, descriptionAi: b.descriptionAi, visibility: b.visibility, volumes };
}
function seriesGroup(key: string, books: VBook[]): Group {
  const sorted = [...books].sort(bySeries);
  return {
    kind: "series", ref: `series:${key}`, title: sorted[0]!.series!.replace(/\s+/g, " ").trim(), description: null, visibility: "public",
    volumes: sorted.map((b, i) => ({ ...b, position: i, label: b.seriesIndex != null ? `Vol. ${b.seriesIndex}` : null })),
  };
}

async function loadGroup(c: C, ref: string, books?: VBook[]): Promise<Group | null> {
  const all = books ?? (await visibleBooks(c, ref.startsWith("series:") ? { bundleIds: [], series: true } : { bundleIds: [ref], series: false }));
  if (ref.startsWith("series:")) {
    const key = norm(ref.slice(7));
    const list = key ? all.filter((b) => b.series && norm(b.series) === key) : [];
    return list.length ? seriesGroup(key, list) : null;
  }
  const [b] = await explicitBundles(c, ref);
  if (!b) return null;
  const g = bundleGroup(b, new Map(all.map((x) => [x.id, x])));
  // a bundle none of whose volumes you may see does not exist for you (admins can still see empty ones to edit them)
  return g.volumes.length || c.get("user").role === "admin" ? g : null;
}

/**
 * Where to carry on: the volume you were last reading if it isn't finished; otherwise the next unfinished one after the
 * volume you touched last (wrapping round to the start); otherwise the first volume (nothing started, or all read).
 */
export function nextVolume<T extends { percent: number; touched: number }>(v: T[]): T | null {
  if (!v.length) return null;
  const recent = (xs: T[]) => xs.reduce<T | null>((best, x) => (!best || x.touched > best.touched ? x : best), null);
  const reading = recent(v.filter((x) => x.percent > 0 && x.percent < DONE));
  if (reading) return reading;
  const last = recent(v.filter((x) => x.percent >= DONE));
  if (last) {
    const i = v.indexOf(last);
    return [...v.slice(i + 1), ...v.slice(0, i)].find((x) => x.percent < DONE) ?? v[0]!;
  }
  return v[0]!;
}

function summarize(g: Group, admin: boolean) {
  const v = g.volumes;
  const finished = v.filter((x) => x.percent >= DONE).length;
  const started = v.filter((x) => x.percent > 0 && x.percent < DONE).length;
  const next = nextVolume(v);
  return {
    ref: g.ref, kind: g.kind, title: g.title, description: g.description,
    ...(admin && g.kind === "bundle" ? { visibility: g.visibility } : {}),
    count: v.length,
    authors: [...new Set(v.flatMap((x) => x.authors))].slice(0, 3),
    memberIds: v.map((x) => x.id),
    covers: v.slice(0, 3).map((x) => ({ id: x.id, title: x.title, hasCover: x.hasCover, coverV: x.coverV })),
    addedAt: Math.max(0, ...v.map((x) => x.addedAt)),
    finished, started, nextBookId: next?.id ?? null, nextLabel: next ? (next.label ?? `Volume ${next.position + 1}`) : null,
    percent: v.length ? v.reduce((a, x) => a + Math.min(x.percent, 1), 0) / v.length : 0,
  };
}

/** Canonical form of a bundle reference (series keys are normalised so "The  Saga" == "the saga"). */
export function canonicalRef(ref: string): string {
  return ref.startsWith("series:") ? `series:${norm(ref.slice(7))}` : ref;
}

/**
 * Resolve bundle references to library entries *as this viewer sees them*.
 * A ref is missing from the result if it doesn't exist or the viewer can't see it / any of its volumes.
 */
export async function resolveBundleEntries(c: C, refs: string[]) {
  const out = new Map<string, ReturnType<typeof summarize>>();
  if (!refs.length) return out;
  const admin = c.get("user").role === "admin";
  const wanted = new Set(refs);
  const books = await visibleBooks(c, { bundleIds: refs.filter((r) => !r.startsWith("series:")), series: refs.some((r) => r.startsWith("series:")) });
  const vmap = new Map(books.map((b) => [b.id, b]));
  for (const b of await explicitBundles(c)) {
    if (!wanted.has(b.id)) continue;
    const g = bundleGroup(b, vmap);
    if (g.volumes.length || admin) out.set(b.id, summarize(g, admin));
  }
  for (const ref of wanted) {
    if (!ref.startsWith("series:")) continue;
    const key = norm(ref.slice(7));
    const list = key ? books.filter((b) => b.series && norm(b.series) === key) : [];
    if (list.length) out.set(ref, summarize(seriesGroup(key, list), admin));
  }
  return out;
}

// ---------- everything the library needs to render groups ----------
// These also carry each person's reading progress, which changes without the library changing: so they are kept for a minute only.
const PROGRESS_AGE = 60_000;

bundles.get("/", (c) => cachedJson(c, async () => {
  const admin = c.get("user").role === "admin";
  const books = await visibleBooks(c);
  const vmap = new Map(books.map((b) => [b.id, b]));
  const entries: ReturnType<typeof summarize>[] = [];
  const covered = new Set<string>();

  for (const b of await explicitBundles(c)) {
    const g = bundleGroup(b, vmap);
    if (!g.volumes.length && !admin) continue;
    g.volumes.forEach((v) => covered.add(v.id));
    entries.push(summarize(g, admin));
  }
  const bySer = new Map<string, VBook[]>();
  for (const b of books) {
    if (covered.has(b.id) || !b.series?.trim()) continue;
    const k = norm(b.series);
    bySer.set(k, [...(bySer.get(k) ?? []), b]);
  }
  for (const [k, list] of bySer) if (list.length >= 2) entries.push(summarize(seriesGroup(k, list), admin));
  return { bundles: entries };
}, PROGRESS_AGE));

// ---------- which groups does a book belong to (for prev/next volume links) ----------
bundles.get("/for-book/:bookId", async (c) => {
  const bookId = c.req.param("bookId");
  if (!(await canSeeBook(c.env.DB, c.get("user"), bookId))) return c.json({ error: "Not found" }, 404);
  return cachedJson(c, async () => {
  const books = await visibleBooks(c);
  const describe = (g: Group) => {
    const i = g.volumes.findIndex((v) => v.id === bookId);
    if (i < 0) return null;
    return {
      ref: g.ref, kind: g.kind, title: g.title, label: g.volumes[i]!.label, index: i + 1, total: g.volumes.length,
      prevId: g.volumes[i - 1]?.id ?? null, nextId: g.volumes[i + 1]?.id ?? null,
      prevTitle: g.volumes[i - 1]?.title ?? null, nextTitle: g.volumes[i + 1]?.title ?? null,
      prevLabel: g.volumes[i - 1]?.label ?? null, nextLabel: g.volumes[i + 1]?.label ?? `Volume ${i + 2}`,
    };
  };
  const out: NonNullable<ReturnType<typeof describe>>[] = [];
  const ids = (await c.env.DB.prepare("SELECT bundle_id FROM bundle_books WHERE book_id = ?").bind(bookId).all<{ bundle_id: string }>()).results;
  for (const { bundle_id } of ids) {
    const g = await loadGroup(c, bundle_id, books);
    const d = g && describe(g);
    if (d) out.push(d);
  }
  if (!out.length) {
    const me = books.find((b) => b.id === bookId);
    if (me?.series?.trim()) {
      const g = await loadGroup(c, `series:${norm(me.series)}`, books);
      const d = g && g.volumes.length >= 2 ? describe(g) : null;
      if (d) out.push(d);
    }
  }
  return { groups: out };
  }, PROGRESS_AGE);
});

// ---------- one bundle / series ----------
bundles.get("/:ref", async (c) => {
  const admin = c.get("user").role === "admin";
  const g = await loadGroup(c, c.req.param("ref"));
  if (!g) return c.json({ error: "Not found" }, 404);
  const s = summarize(g, admin);
  return c.json({
    bundle: {
      ref: g.ref, kind: g.kind, title: g.title, description: g.description, descriptionAi: !!g.descriptionAi, count: g.volumes.length,
      ...(admin && g.kind === "bundle" ? { visibility: g.visibility } : {}), editable: admin && g.kind === "bundle",
    },
    volumes: g.volumes,
    progress: { total: s.count, finished: s.finished, started: s.started, nextBookId: s.nextBookId, percent: s.percent },
  });
});

// ======================= admin =======================
const cleanTitle = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, 200);

bundles.post("/", requireAdmin, async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const title = cleanTitle(b.title);
  if (!title) return c.json({ error: "Give the bundle a title" }, 400);
  const visibility: Visibility = VISIBILITIES.includes(b.visibility) ? b.visibility : "public";
  const id = crypto.randomUUID();
  const t = now();
  const ids: string[] = Array.isArray(b.bookIds) ? [...new Set<string>(b.bookIds.map(String))].slice(0, 200) : [];
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO bundles (id, title, sort_title, description, visibility, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .bind(id, title, sortKey(title), b.description ? String(b.description).slice(0, 3000) : null, visibility, c.get("user").id, t, t),
    ...ids.map((bid, i) => c.env.DB.prepare("INSERT OR IGNORE INTO bundle_books (bundle_id, book_id, position, label) SELECT ?, id, ?, NULL FROM books WHERE id = ?").bind(id, i, bid)),
  ]);
  void logActivity(c, "bundle.create", { type: "bundle", id, label: title }, `${ids.length} book${ids.length === 1 ? "" : "s"}`);
  return c.json({ id }, 201);
});

bundles.patch("/:id", requireAdmin, async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (b.title !== undefined) {
    const title = cleanTitle(b.title);
    if (!title) return c.json({ error: "Give the bundle a title" }, 400);
    sets.push("title = ?", "sort_title = ?"); vals.push(title, sortKey(title));
  }
  if (b.description !== undefined) { sets.push("description = ?", "description_ai = ?"); vals.push(b.description ? String(b.description).slice(0, 3000) : null, b.descriptionAi === true && b.description ? 1 : 0); }
  if (b.visibility !== undefined) {
    if (!VISIBILITIES.includes(b.visibility)) return c.json({ error: "Invalid visibility" }, 400);
    sets.push("visibility = ?"); vals.push(b.visibility);
  }
  if (!sets.length) return c.json({ error: "Nothing to update" }, 400);
  sets.push("updated_at = ?"); vals.push(now());
  const id = c.req.param("id");
  const res = await c.env.DB.prepare(`UPDATE bundles SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id).run();
  if (!res.meta.changes) return c.json({ error: "Not found" }, 404);
  if (b.visibility && b.visibility !== "private") await c.env.DB.prepare("DELETE FROM bundle_access WHERE bundle_id = ?").bind(id).run();
  void logActivity(c, "bundle.edit", { type: "bundle", id, label: await labelOf(c, "bundles", id) }, ["title", "description", "visibility"].filter((f) => b[f] !== undefined).join(", "));
  return c.json({ ok: true });
});

bundles.delete("/:id", requireAdmin, async (c) => {
  const label = await labelOf(c, "bundles", c.req.param("id"));
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM bundles WHERE id = ?").bind(c.req.param("id")), // books are untouched
    c.env.DB.prepare("DELETE FROM shelf_bundles WHERE ref = ?").bind(c.req.param("id")), // drop it from everyone's lists
  ]);
  if (label) void logActivity(c, "bundle.delete", { type: "bundle", label });
  return c.json({ ok: true });
});

/** Replace the volumes and their order: { books: [{ bookId, label? }, ...] } */
bundles.put("/:id/books", requireAdmin, async (c) => {
  const id = c.req.param("id");
  type Item = { bookId?: string; label?: string | null };
  const b = (await c.req.json().catch(() => ({}))) as { books?: Item[] };
  if (!Array.isArray(b.books)) return c.json({ error: "books must be a list" }, 400);
  const exists = await c.env.DB.prepare("SELECT 1 FROM bundles WHERE id = ?").bind(id).first();
  if (!exists) return c.json({ error: "Not found" }, 404);
  const seen = new Set<string>();
  const items = b.books.filter((x) => !!x?.bookId && !seen.has(x.bookId) && !!seen.add(x.bookId)).slice(0, 200);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM bundle_books WHERE bundle_id = ?").bind(id),
    ...items.map((x, i) =>
      c.env.DB.prepare("INSERT OR IGNORE INTO bundle_books (bundle_id, book_id, position, label) SELECT ?, id, ?, ? FROM books WHERE id = ?")
        .bind(id, i, x.label?.trim().slice(0, 60) || null, x.bookId)),
    c.env.DB.prepare("UPDATE bundles SET updated_at = ? WHERE id = ?").bind(now(), id),
  ]);
  void logActivity(c, "bundle.volumes", { type: "bundle", id, label: await labelOf(c, "bundles", id) }, `${items.length} volume${items.length === 1 ? "" : "s"}`);
  return c.json({ ok: true });
});

bundles.get("/:id/access", requireAdmin, async (c) => {
  const row = await c.env.DB.prepare("SELECT visibility FROM bundles WHERE id = ?").bind(c.req.param("id")).first<{ visibility: Visibility }>();
  if (!row) return c.json({ error: "Not found" }, 404);
  const { results } = await c.env.DB.prepare("SELECT user_id FROM bundle_access WHERE bundle_id = ?").bind(c.req.param("id")).all<{ user_id: string }>();
  return c.json({ visibility: row.visibility, userIds: results.map((r) => r.user_id) });
});

bundles.put("/:id/access", requireAdmin, async (c) => {
  const b = await c.req.json<{ visibility?: string; userIds?: unknown }>().catch(() => ({}) as any);
  if (!VISIBILITIES.includes(b.visibility as Visibility)) return c.json({ error: "Invalid visibility" }, 400);
  const id = c.req.param("id");
  const exists = await c.env.DB.prepare("SELECT 1 FROM bundles WHERE id = ?").bind(id).first();
  if (!exists) return c.json({ error: "Not found" }, 404);
  const ids = b.visibility === "private" && Array.isArray(b.userIds) ? [...new Set(b.userIds.map(String))].slice(0, 500) : [];
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE bundles SET visibility = ?, updated_at = ? WHERE id = ?").bind(b.visibility, now(), id),
    c.env.DB.prepare("DELETE FROM bundle_access WHERE bundle_id = ?").bind(id),
    ...ids.map((uid) => c.env.DB.prepare("INSERT OR IGNORE INTO bundle_access (bundle_id, user_id) SELECT ?, id FROM users WHERE id = ?").bind(id, uid)),
  ]);
  void logActivity(c, "bundle.access", { type: "bundle", id, label: await labelOf(c, "bundles", id) }, b.visibility === "private" ? `private, ${ids.length} ${ids.length === 1 ? "person" : "people"}` : b.visibility);
  return c.json({ ok: true });
});

/** Copy this bundle's visibility (and shared-with list) onto every volume in it. */
bundles.post("/:id/apply-visibility", requireAdmin, async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT visibility FROM bundles WHERE id = ?").bind(id).first<{ visibility: Visibility }>();
  if (!row) return c.json({ error: "Not found" }, 404);
  const members = "SELECT book_id FROM bundle_books WHERE bundle_id = ?";
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE books SET visibility = ?, updated_at = ? WHERE id IN (${members})`).bind(row.visibility, now(), id),
    c.env.DB.prepare(`DELETE FROM book_access WHERE book_id IN (${members})`).bind(id),
    ...(row.visibility === "private"
      ? [c.env.DB.prepare("INSERT OR IGNORE INTO book_access (book_id, user_id) SELECT bb.book_id, ba.user_id FROM bundle_books bb JOIN bundle_access ba ON ba.bundle_id = bb.bundle_id WHERE bb.bundle_id = ?").bind(id)]
      : []),
  ]);
  void logActivity(c, "bundle.apply_visibility", { type: "bundle", id, label: await labelOf(c, "bundles", id) }, row.visibility);
  return c.json({ ok: true });
});
