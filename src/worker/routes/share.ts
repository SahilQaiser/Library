import { Hono } from "hono";
import type { AppEnv } from "../env";
import { loadSession } from "../auth/session";
import { edgeFile } from "../cache";

// Shared links: opening a book or bundle address still needs an account, but chat apps (WhatsApp, Telegram…) read a small preview
// from the page: title, description and cover. Only books that everybody can see (visibility "public", published, approved) ever get one.
// Anything restricted, unknown or hidden gets the plain page, so nothing about it leaks to someone who only has the link.
export const share = new Hono<AppEnv>();

const PUBLIC = "status = 'ready' AND visibility = 'public' AND approved = 1";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const plain = (html: string | null | undefined, max: number) => {
  const t = (html ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};
const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));

interface Preview { title: string; description: string; image?: string }

/** A copy whose headers can be changed: a response straight from the static files is read-only, and the app adds its own headers to every response. */
export const editable = (res: Response) => new Response(res.body, { status: res.status, statusText: res.statusText, headers: new Headers(res.headers) });

/** The app's own page, with the preview tags added when there is something safe to preview. */
async function page(c: { env: AppEnv["Bindings"]; req: { url: string } }, preview: Preview | null): Promise<Response> {
  const url = new URL(c.req.url);
  const res = await c.env.ASSETS.fetch(new Request(new URL("/", url)));
  if (!preview) return editable(res);
  const tags = [
    `<meta property="og:type" content="book">`,
    `<meta property="og:site_name" content="Library">`,
    `<meta property="og:title" content="${esc(preview.title)}">`,
    `<meta property="og:description" content="${esc(preview.description)}">`,
    `<meta property="og:url" content="${esc(url.origin + url.pathname)}">`,
    ...(preview.image ? [`<meta property="og:image" content="${esc(preview.image)}">`, `<meta name="twitter:card" content="summary_large_image">`] : [`<meta name="twitter:card" content="summary">`]),
    `<meta name="description" content="${esc(preview.description)}">`,
  ].join("");
  const out = new HTMLRewriter().on("head", { element(el) { el.append(tags, { html: true }); } }).transform(res);
  const h = new Headers(out.headers);
  h.set("cache-control", "public, max-age=300");
  return new Response(out.body, { status: 200, headers: h });
}

const SAFE_DESC = "Shared from our Library. Sign in to read it.";

share.get("/book/:id", async (c) => {
  const url = new URL(c.req.url);
  const r = await c.env.DB.prepare(`SELECT id, title, authors, description, cover_key FROM books WHERE id = ? AND ${PUBLIC}`).bind(c.req.param("id")).first<any>();
  if (!r) return page(c, null);
  const authors = (JSON.parse(r.authors || "[]") as string[]).join(", ");
  return page(c, { title: authors ? `${r.title} · ${authors}` : r.title, description: plain(r.description, 200) || SAFE_DESC, image: r.cover_key ? `${url.origin}/preview/${r.id}.jpg` : undefined });
});

share.get("/bundle/:ref", async (c) => {
  const url = new URL(c.req.url);
  const ref = c.req.param("ref");
  let title = "", description = "", cover: { id: string } | null = null, count = 0;
  if (ref.startsWith("s.")) { // a series, addressed by its name
    let key = "";
    try { key = unb64(ref.slice(2)); } catch { return page(c, null); }
    const { results } = await c.env.DB.prepare(
      `SELECT id, series, cover_key FROM books WHERE ${PUBLIC} AND series IS NOT NULL AND LOWER(TRIM(series)) = ? ORDER BY series_index IS NULL, series_index, sort_title LIMIT 200`,
    ).bind(key).all<any>();
    if (!results.length) return page(c, null);
    title = String(results[0].series).replace(/\s+/g, " ").trim();
    count = results.length;
    cover = results.find((b) => b.cover_key) ?? null;
  } else { // a bundle an admin made
    const b = await c.env.DB.prepare("SELECT id, title, description FROM bundles WHERE id = ? AND visibility = 'public'").bind(ref).first<any>();
    if (!b) return page(c, null);
    title = b.title; description = plain(b.description, 200);
    const { results } = await c.env.DB.prepare(
      `SELECT bk.id, bk.cover_key FROM bundle_books bb JOIN books bk ON bk.id = bb.book_id WHERE bb.bundle_id = ? AND bk.status = 'ready' AND bk.visibility = 'public' AND bk.approved = 1 ORDER BY bb.position`,
    ).bind(b.id).all<any>();
    count = results.length;
    cover = results.find((x) => x.cover_key) ?? null;
  }
  const volumes = count ? `${count} ${count === 1 ? "volume" : "volumes"}` : "";
  return page(c, { title: volumes ? `${title} · ${volumes}` : title, description: description || SAFE_DESC, image: cover ? `${url.origin}/preview/${cover.id}.jpg` : undefined });
});

/**
 * The picture in a link preview. Chat apps are fussy about image types (WhatsApp often ignores WebP, which is what covers are stored as),
 * so it is sent as a JPEG of a sensible size. Only for books everybody can see, and without a login: the chat app has none.
 */
share.get("/preview/:file", async (c) => {
  const id = c.req.param("file").replace(/\.jpe?g$/i, "");
  const r = await c.env.DB.prepare(`SELECT cover_key FROM books WHERE id = ? AND ${PUBLIC}`).bind(id).first<{ cover_key: string | null }>();
  if (!r?.cover_key) return c.body(null, 404);
  const coverKey = r.cover_key;
  const res = await edgeFile(c, `preview:${coverKey}`, async () => {
    const obj = await c.env.BUCKET.get(coverKey);
    if (!obj) return null;
    const headers = { "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" };
    if (c.env.IMAGES) {
      try {
        const out = await c.env.IMAGES.input(obj.body).transform({ width: 600, fit: "scale-down" }).output({ format: "image/jpeg", quality: 82 });
        return new Response(out.image(), { headers: { ...headers, "content-type": "image/jpeg" } });
      } catch (e) { console.error("preview image", e); /* fall back to the cover as it is */ }
      const again = await c.env.BUCKET.get(coverKey); // the first read was used up
      if (!again) return null;
      const h = new Headers(headers); again.writeHttpMetadata(h);
      return new Response(again.body, { headers: h });
    }
    const h = new Headers(headers);
    obj.writeHttpMetadata(h);
    return new Response(obj.body, { headers: h });
  });
  return res ?? c.body(null, 404);
});

/**
 * Covers: signed-in people fall through to the normal (access-checked) route. Anyone else may fetch the cover of a book everybody can see,
 * which is what lets a chat app draw a preview. Every other cover still needs a login.
 */
share.get("/covers/:id", async (c, next) => {
  if (await loadSession(c)) return next();
  const r = await c.env.DB.prepare(`SELECT cover_key FROM books WHERE id = ? AND ${PUBLIC}`).bind(c.req.param("id")).first<{ cover_key: string | null }>();
  if (!r?.cover_key) return c.json({ error: "Unauthorized" }, 401);
  const coverKey = r.cover_key;
  const res = await edgeFile(c, `public:${coverKey}`, async () => {
    const obj = await c.env.BUCKET.get(coverKey);
    if (!obj) return null;
    const h = new Headers();
    obj.writeHttpMetadata(h);
    h.set("etag", obj.httpEtag);
    h.set("cache-control", "public, max-age=3600");
    h.set("x-content-type-options", "nosniff");
    return new Response(obj.body, { headers: h });
  });
  return res ?? c.body(null, 404);
});
