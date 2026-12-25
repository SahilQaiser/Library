import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { cachedJson, edgeFile } from "../cache";
import { requireAdmin, requireReady } from "../auth/middleware";
import { canSeeSql } from "../access";
import { changeDetail, logActivity, type Change } from "../activity";

// One page per author. A page exists for every author name on a book (made when the book is added or edited);
// an admin adds details by hand or fetches them from Open Library and Wikipedia. Members only see an author who has
// at least one book they may see, so a restricted book never reveals its author.
export const authors = new Hono<AppEnv>();
authors.use("*", requireReady);

/** Make sure each name has a page. Never throws: a failure here must not stop a book from being saved. */
export async function ensureAuthors(db: D1Database, names: string[]): Promise<void> {
  const list = [...new Set(names.map((n) => String(n).trim().slice(0, 200)).filter(Boolean))].slice(0, 40);
  if (!list.length) return;
  try {
    const t = now();
    await db.batch(list.map((n) => db.prepare("INSERT OR IGNORE INTO authors (id, name, created_at) VALUES (?,?,?)").bind(crypto.randomUUID(), n, t)));
  } catch (e) { console.error("ensureAuthors failed", e); }
}

const ci = (s: string) => s.trim().replace(/[A-Z]/g, (m) => m.toLowerCase()); // same rule as the database's NOCASE: plain A-Z only

/** Swap any merged-away spelling for the author's real name, so a merged duplicate doesn't come back with the next upload. */
export async function canonAuthors(db: D1Database, names: string[]): Promise<string[]> {
  const list = names.map((n) => String(n).trim()).filter(Boolean);
  if (!list.length) return names;
  try {
    const { results } = await db.prepare(`SELECT al.name AS alias, a.name AS canon FROM author_aliases al JOIN authors a ON a.id = al.author_id WHERE al.name IN (${list.map(() => "?").join(",")})`).bind(...list).all<{ alias: string; canon: string }>();
    if (!results.length) return names;
    const map = new Map(results.map((r) => [ci(r.alias), r.canon]));
    const seen = new Set<string>();
    return list.map((n) => map.get(ci(n)) ?? n).filter((n) => !seen.has(ci(n)) && !!seen.add(ci(n)));
  } catch (e) { console.error("canonAuthors failed", e); return names; }
}

/** Spellings that probably mean the same person: ignoring case, accents, dots and spaces, and "Last, First" order. */
const sameKey = (n: string) => {
  let s = n.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const parts = s.split(",");
  if (parts.length === 2 && parts[0]!.trim() && parts[1]!.trim()) s = `${parts[1]} ${parts[0]}`;
  return s.replace(/[^\p{L}\p{N}]/gu, "");
};

const UA = { "user-agent": "library-app/1.0 (self-hosted ebook library)", accept: "application/json" };
const timeout = () => AbortSignal.timeout(7000);
const clean = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const longText = (v: unknown, n: number) => String(v ?? "").replace(/\r/g, "").replace(/<[^>]*>/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, n);
/**
 * Books per author name (case-insensitive), worked out in one pass over the books and matched to the authors here, in code.
 * Joining the two in SQL made the database re-read the whole grouped count once for every author (about 30,000 rows for
 * 200 authors, against about 1,400 this way).
 */
async function bookCounts(db: D1Database, visible: string, args: unknown[]): Promise<Map<string, number>> {
  const { results } = await db.prepare(
    `SELECT trim(j.value) AS nm, COUNT(DISTINCT b.id) AS n FROM books b, json_each(b.authors) j WHERE b.status = 'ready' AND ${visible} GROUP BY nm COLLATE NOCASE`,
  ).bind(...args).all<{ nm: string | null; n: number }>();
  const out = new Map<string, number>();
  for (const r of results) if (r.nm) out.set(ci(r.nm), (out.get(ci(r.nm)) ?? 0) + r.n);
  return out;
}
const match = "EXISTS (SELECT 1 FROM json_each(b.authors) j WHERE trim(j.value) = a.name COLLATE NOCASE)";

const shape = (r: any) => ({
  id: r.id, name: r.name, bio: r.bio ?? null, born: r.born ?? null, died: r.died ?? null, website: r.website ?? null,
  bioAi: !!r.bio_ai && !!r.bio, hasPhoto: !!r.photo_key, photoV: Number(r.photo_v ?? 0), source: r.source ?? null, sourceUrl: r.source_url ?? null,
});

/** Everyone with a book the viewer can see. */
authors.get("/", (c) => cachedJson(c, async () => {
  const acc = canSeeSql(c.get("user"), "b");
  const [n, { results }] = await Promise.all([
    bookCounts(c.env.DB, acc.sql, acc.args),
    c.env.DB.prepare(`SELECT a.id, a.name, a.photo_key, a.photo_v, (a.bio IS NOT NULL AND a.bio != '') AS has_bio FROM authors a ORDER BY a.name COLLATE NOCASE`).all<any>(),
  ]);
  return { authors: results.map((r) => ({ id: r.id, name: r.name, books: n.get(ci(r.name)) ?? 0, hasPhoto: !!r.photo_key, photoV: Number(r.photo_v ?? 0), hasBio: !!r.has_bio })).filter((r) => r.books > 0) };
}, undefined, { shared: true }));

authors.get("/duplicates/suggest", requireAdmin, async (c) => {
  const [n, { results: rows }] = await Promise.all([
    bookCounts(c.env.DB, "1 = 1", []),
    c.env.DB.prepare("SELECT a.id, a.name FROM authors a").all<{ id: string; name: string }>(),
  ]);
  const results = rows.map((r) => ({ ...r, books: n.get(ci(r.name)) ?? 0 }));
  const groups = new Map<string, { id: string; name: string; books: number }[]>();
  for (const r of results) { if (r.books === 0) continue; const k = sameKey(r.name); if (!k) continue; (groups.get(k) ?? groups.set(k, []).get(k)!).push(r); }
  return c.json({ groups: [...groups.values()].filter((g) => g.length > 1).map((g) => g.sort((x, y) => y.books - x.books || x.name.localeCompare(y.name))) });
});

authors.get("/:id", async (c) => {
  const acc = canSeeSql(c.get("user"), "b");
  const found = await c.env.DB.prepare("SELECT name FROM authors WHERE id = ?").bind(c.req.param("id")).first<{ name: string }>();
  // the full-text index narrows the books to those that mention the name; the exact check then runs on those few, not on every book
  const words = (found?.name.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 8);
  const narrow = words.length ? "AND b.rowid IN (SELECT rowid FROM books_fts WHERE books_fts MATCH ?)" : "";
  const r = await c.env.DB.prepare(
    `SELECT a.*, (SELECT COUNT(*) FROM books b WHERE b.status = 'ready' AND ${acc.sql} ${narrow} AND ${match}) AS books FROM authors a WHERE a.id = ?`,
  ).bind(...acc.args, ...(words.length ? [`authors : "${words.join(" ")}"`] : []), c.req.param("id")).first<any>();
  if (!r || (r.books === 0 && c.get("user").role !== "admin")) return c.json({ error: "Not found" }, 404);
  return c.json({ author: { ...shape(r), books: r.books } });
});

authors.get("/:id/photo", async (c) => {
  const r = await c.env.DB.prepare("SELECT photo_key FROM authors WHERE id = ?").bind(c.req.param("id")).first<{ photo_key: string | null }>();
  if (!r?.photo_key) return c.body(null, 404);
  const key = r.photo_key; // versioned: a new photo is a new key, so the edge copy never goes stale
  const res = await edgeFile(c, key, async () => {
    const obj = await c.env.BUCKET.get(key);
    if (!obj) return null;
    const h = new Headers();
    obj.writeHttpMetadata(h);
    h.set("cache-control", "private, max-age=31536000, immutable");
    h.set("x-content-type-options", "nosniff");
    return new Response(obj.body, { headers: h });
  });
  return res ?? c.body(null, 404);
});

// ---- admin: fetch details from outside ----
const WIKI_WRITERISH = /writer|author|novelist|poet|scholar|historian|philosoph|journalist|essayist|theolog|playwright|translator|professor|scientist|economist|biograph|critic|cleric|jurist|physician/i;
interface Details { bio: string | null; born: string | null; died: string | null; website: string | null; photoUrl: string | null; source: string; sourceUrl: string | null }

async function wikiSummary(lang: string, title: string) {
  const r = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`, { headers: UA, signal: timeout() });
  if (!r.ok) return null;
  const s: any = await r.json();
  if (s.type !== "standard" || !s.extract) return null;
  return { extract: longText(s.extract, 3000), thumb: typeof s.thumbnail?.source === "string" ? s.thumbnail.source : null, url: typeof s.content_urls?.desktop?.page === "string" ? s.content_urls.desktop.page : null };
}

authors.get("/:id/lookup", requireAdmin, async (c) => {
  const a = await c.env.DB.prepare("SELECT name FROM authors WHERE id = ?").bind(c.req.param("id")).first<{ name: string }>();
  if (!a) return c.json({ error: "Not found" }, 404);
  const q = encodeURIComponent(a.name);
  const [ol, wk] = await Promise.allSettled([
    fetch(`https://openlibrary.org/search/authors.json?q=${q}&limit=5`, { headers: UA, signal: timeout() }).then((r) => (r.ok ? r.json() : Promise.reject(new Error("ol")))),
    fetch(`https://en.wikipedia.org/w/rest.php/v1/search/title?q=${q}&limit=4`, { headers: UA, signal: timeout() }).then((r) => (r.ok ? r.json() : Promise.reject(new Error("wk")))),
  ]);
  const out: { key: string; name: string; note: string; source: string }[] = [];
  if (ol.status === "fulfilled") for (const d of ((ol.value as any).docs ?? []).slice(0, 5)) {
    if (!/^OL\d+A$/.test(d.key ?? "")) continue;
    const dates = [d.birth_date, d.death_date].filter(Boolean).join(" – ");
    out.push({ key: d.key, name: clean(d.name, 200), source: "Open Library", note: [dates, d.top_work && `known for “${clean(d.top_work, 100)}”`, d.work_count && `${d.work_count} works`].filter(Boolean).join(" · ") });
  }
  if (wk.status === "fulfilled") for (const p of ((wk.value as any).pages ?? []).slice(0, 4)) {
    if (!p.key || !WIKI_WRITERISH.test(p.description ?? "")) continue;
    out.push({ key: `wiki:${p.key}`, name: clean(p.title, 200), source: "Wikipedia", note: clean(p.description, 160) });
  }
  if (!out.length && ol.status === "rejected" && wk.status === "rejected") return c.json({ error: "The lookup services aren't answering right now. Please try again in a moment." }, 502);
  return c.json({ results: out });
});

authors.get("/:id/lookup/details", requireAdmin, async (c) => {
  const key = c.req.query("key") ?? "";
  try {
    if (key.startsWith("wiki:")) {
      const s = await wikiSummary("en", key.slice(5).replace(/_/g, " "));
      if (!s) return c.json({ error: "Wikipedia has no summary for that page" }, 404);
      return c.json({ details: { bio: s.extract, born: null, died: null, website: null, photoUrl: s.thumb, source: "Wikipedia", sourceUrl: s.url } satisfies Details });
    }
    if (!/^OL\d+A$/.test(key)) return c.json({ error: "Invalid key" }, 400);
    const r = await fetch(`https://openlibrary.org/authors/${key}.json`, { headers: UA, signal: timeout() });
    if (!r.ok) return c.json({ error: "Open Library has no record for that author" }, 404);
    const o: any = await r.json();
    let bio = longText(typeof o.bio === "string" ? o.bio : o.bio?.value, 4000) || null;
    let photoUrl: string | null = Array.isArray(o.photos) && o.photos.some((p: number) => p > 0) ? `https://covers.openlibrary.org/a/olid/${key}-L.jpg` : null;
    let source = "Open Library", sourceUrl: string | null = `https://openlibrary.org/authors/${key}`;
    const w = /^https?:\/\/([a-z]{2,3})\.wikipedia\.org\/wiki\/([^?#]+)/.exec(String(o.wikipedia ?? ""));
    if (w && (!bio || !photoUrl)) {
      const s = await wikiSummary(w[1]!, decodeURIComponent(w[2]!)).catch(() => null);
      if (s) {
        if (!bio) { bio = s.extract; source = "Wikipedia"; sourceUrl = s.url ?? sourceUrl; } else source = "Open Library and Wikipedia";
        if (!photoUrl) photoUrl = s.thumb;
      }
    }
    const link = (o.links ?? []).find((l: any) => /^https?:\/\//.test(l?.url ?? ""));
    return c.json({ details: { bio, born: clean(o.birth_date, 40) || null, died: clean(o.death_date, 40) || null, website: link ? clean(link.url, 300) : null, photoUrl, source, sourceUrl } satisfies Details });
  } catch {
    return c.json({ error: "The lookup service didn't answer. Please try again." }, 502);
  }
});

const PHOTO_HOSTS = new Set(["covers.openlibrary.org", "upload.wikimedia.org"]);
async function fetchPhoto(url: string): Promise<{ bytes: ArrayBuffer; type: string } | null> {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" || !PHOTO_HOSTS.has(u.hostname)) return null;
  const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(10000) });
  const type = r.headers.get("content-type")?.split(";")[0] ?? "";
  if (!r.ok || !/^image\/(jpeg|png|webp)$/.test(type)) return null;
  const bytes = await r.arrayBuffer();
  return bytes.byteLength > 0 && bytes.byteLength <= 3 * 1024 * 1024 ? { bytes, type } : null;
}

/** Which image type these bytes really are (never trust the header), or null if it isn't a picture we serve. */
function imageType(b: Uint8Array): "image/webp" | "image/png" | "image/jpeg" | null {
  const at = (i: number, s: string) => [...s].every((ch, k) => b[i + k] === ch.charCodeAt(0));
  if (b.length > 12 && at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  if (b.length > 8 && b[0] === 0x89 && at(1, "PNG")) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}

/** A photo chosen from the admin's own device. The browser has already shrunk it. Saved on its own, like a book's cover. */
authors.put("/:id/photo", requireAdmin, async (c) => {
  const id = c.req.param("id");
  const old = await c.env.DB.prepare("SELECT name, photo_key, photo_v FROM authors WHERE id = ?").bind(id).first<{ name: string; photo_key: string | null; photo_v: number }>();
  if (!old) return c.json({ error: "Not found" }, 404);
  const len = Number(c.req.header("content-length"));
  if (!len || len > 1024 * 1024) return c.json({ error: "The photo must be under 1 MB" }, 400);
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  const type = bytes.length <= 1024 * 1024 ? imageType(bytes) : null;
  if (!type) return c.json({ error: "That isn't a usable image (use JPEG, PNG or WebP)" }, 400);
  const v = old.photo_v + 1;
  const key = `authors/${id}-${v}`;
  await c.env.BUCKET.put(key, bytes, { httpMetadata: { contentType: type } });
  await c.env.DB.prepare("UPDATE authors SET photo_key = ?, photo_v = ?, updated_at = ? WHERE id = ?").bind(key, v, now(), id).run();
  if (old.photo_key) c.executionCtx.waitUntil(c.env.BUCKET.delete(old.photo_key).catch(() => {}));
  void logActivity(c, "author.edit", { type: "author", id, label: old.name }, changeDetail([{ f: "photo", a: null, b: "uploaded a photo" }]));
  return c.json({ ok: true });
});

const safeUrl = (v: unknown) => { const s = clean(v, 300); return /^https?:\/\/[^\s]+$/.test(s) ? s : null; };

authors.patch("/:id", requireAdmin, async (c) => {
  const id = c.req.param("id");
  const old = await c.env.DB.prepare("SELECT * FROM authors WHERE id = ?").bind(id).first<any>();
  if (!old) return c.json({ error: "Not found" }, 404);
  const b = await c.req.json<any>().catch(() => ({}));
  const next = {
    bio: "bio" in b ? longText(b.bio, 5000) || null : old.bio,
    born: "born" in b ? clean(b.born, 40) || null : old.born,
    died: "died" in b ? clean(b.died, 40) || null : old.died,
    website: "website" in b ? (b.website ? safeUrl(b.website) : null) : old.website,
    source: "source" in b ? clean(b.source, 60) || null : old.source,
    source_url: "sourceUrl" in b ? (b.sourceUrl ? safeUrl(b.sourceUrl) : null) : old.source_url,
  };
  const bioAi = "bio" in b ? (b.bioAi === true && next.bio ? 1 : 0) : old.bio_ai;
  if ("website" in b && b.website && !next.website) return c.json({ error: "The website must start with http:// or https://" }, 400);
  let photoKey: string | null = old.photo_key, photoV: number = old.photo_v, photoNote = "";
  let stale: string | null = null;
  if (b.removePhoto) { stale = old.photo_key; photoKey = null; photoV = old.photo_v + 1; photoNote = "photo removed"; }
  else if (typeof b.photoUrl === "string" && b.photoUrl) {
    const p = await fetchPhoto(b.photoUrl).catch(() => null);
    if (!p) return c.json({ error: "Couldn't fetch that photo. The rest was not saved; try again without it." }, 502);
    photoV = old.photo_v + 1;
    const key = `authors/${id}-${photoV}`;
    await c.env.BUCKET.put(key, p.bytes, { httpMetadata: { contentType: p.type } });
    stale = old.photo_key; photoKey = key; photoNote = "photo changed";
  }
  await c.env.DB.prepare("UPDATE authors SET bio=?, bio_ai=?, born=?, died=?, website=?, source=?, source_url=?, photo_key=?, photo_v=?, updated_at=? WHERE id=?")
    .bind(next.bio, bioAi, next.born, next.died, next.website, next.source, next.source_url, photoKey, photoV, now(), id).run();
  if (stale && stale !== photoKey) c.executionCtx.waitUntil(c.env.BUCKET.delete(stale).catch(() => {}));
  const ch: Change[] = [];
  for (const [f, a, z] of [["bio", old.bio, next.bio], ["born", old.born, next.born], ["died", old.died, next.died], ["website", old.website, next.website]] as const) if ((a ?? "") !== (z ?? "")) ch.push({ f, a, b: z });
  if (photoNote) ch.push({ f: "photo", a: null, b: photoNote });
  if (ch.length) void logActivity(c, "author.edit", { type: "author", id, label: old.name }, changeDetail(ch));
  return c.json({ ok: true });
});

/** Merge this author into another: the books show the other spelling, details only fill what the other page lacks, and the old spelling is remembered. */
authors.post("/:id/merge", requireAdmin, async (c) => {
  const from = c.req.param("id");
  const b = await c.req.json<any>().catch(() => ({}));
  const into = String(b.into ?? "");
  if (!into || into === from) return c.json({ error: "Choose another author to merge into" }, 400);
  const a = await c.env.DB.prepare("SELECT * FROM authors WHERE id = ?").bind(from).first<any>();
  const t = await c.env.DB.prepare("SELECT * FROM authors WHERE id = ?").bind(into).first<any>();
  if (!a || !t) return c.json({ error: "Not found" }, 404);
  const { results } = await c.env.DB.prepare(
    "SELECT id, authors FROM books WHERE json_valid(authors) AND EXISTS (SELECT 1 FROM json_each(books.authors) j WHERE trim(j.value) = ? COLLATE NOCASE)",
  ).bind(a.name).all<{ id: string; authors: string }>();
  const when = now();
  const stmts: D1PreparedStatement[] = [];
  for (const r of results) {
    const seen = new Set<string>();
    const list = (JSON.parse(r.authors) as string[]).map((n) => (ci(n) === ci(a.name) ? t.name : n)).filter((n) => !seen.has(ci(n)) && !!seen.add(ci(n)));
    stmts.push(c.env.DB.prepare("UPDATE books SET authors = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(list), when, r.id));
  }
  const takePhoto = !t.photo_key && !!a.photo_key;
  stmts.push(
    c.env.DB.prepare("UPDATE author_aliases SET author_id = ? WHERE author_id = ?").bind(into, from),
    c.env.DB.prepare("INSERT OR REPLACE INTO author_aliases (name, author_id) VALUES (?,?)").bind(a.name, into),
    c.env.DB.prepare(
      `UPDATE authors SET bio_ai = CASE WHEN (bio IS NULL OR bio = '') THEN ? ELSE bio_ai END, bio = COALESCE(NULLIF(bio, ''), ?), born = COALESCE(born, ?), died = COALESCE(died, ?), website = COALESCE(website, ?),
         source = CASE WHEN (bio IS NULL OR bio = '') AND ? IS NOT NULL THEN ? ELSE source END, source_url = CASE WHEN (bio IS NULL OR bio = '') AND ? IS NOT NULL THEN ? ELSE source_url END,
         photo_key = COALESCE(photo_key, ?), photo_v = photo_v + ?, updated_at = ? WHERE id = ?`,
    ).bind(a.bio_ai ?? 0, a.bio, a.born, a.died, a.website, a.bio, a.source, a.bio, a.source_url, a.photo_key, takePhoto ? 1 : 0, when, into),
    c.env.DB.prepare("DELETE FROM authors WHERE id = ?").bind(from), // last, so a failed attempt can simply be repeated
  );
  for (let i = 0; i < stmts.length; i += 100) await c.env.DB.batch(stmts.slice(i, i + 100));
  if (a.photo_key && !takePhoto) c.executionCtx.waitUntil(c.env.BUCKET.delete(a.photo_key).catch(() => {}));
  void logActivity(c, "author.merge", { type: "author", id: into, label: t.name }, `merged “${a.name}” into it (${results.length} book${results.length === 1 ? "" : "s"})`);
  return c.json({ ok: true, books: results.length });
});
