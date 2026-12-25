import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireReady } from "../auth/middleware";
import { canSeeSql } from "../access";
import { edgeFile } from "../cache";

export const files = new Hono<AppEnv>();
// only these two paths: the router is mounted at "/", and the app shell and page files must stay open to signed-out visitors
files.use("/files/*", requireReady);
files.use("/covers/*", requireReady);

/** Streams a book from R2 with Range + ETag support (so large PDFs and seeking work). */
files.get("/files/:id", async (c) => {
  const g = c.get("user").guest;
  if (g && c.req.param("id") !== g.bookId) return c.json({ error: "Not found" }, 404); // a browsing guest may SEE other books, never open them
  const acc = canSeeSql(c.get("user"), "books");
  const row = await c.env.DB.prepare(`SELECT r2_key, format, title FROM books WHERE id = ? AND status = 'ready' AND ${acc.sql}`)
    .bind(c.req.param("id"), ...acc.args).first<{ r2_key: string; format: string; title: string }>();
  if (!row) return c.json({ error: "Not found" }, 404);

  const obj = await c.env.BUCKET.get(row.r2_key, { range: c.req.raw.headers, onlyIf: c.req.raw.headers });
  if (!obj) return c.json({ error: "File missing" }, 404);

  const h = new Headers();
  obj.writeHttpMetadata(h);
  h.set("etag", obj.httpEtag);
  h.set("accept-ranges", "bytes");
  h.set("cache-control", "private, no-cache"); // always check: a book's file can be replaced (the ETag makes the check cheap)
  // Always a download, never rendered in the page: uploaded files are untrusted.
  h.set("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(row.title)}.${row.format}`);
  h.set("x-content-type-options", "nosniff");
  if (!("body" in obj)) return new Response(null, { status: c.req.header("if-match") && !c.req.header("if-none-match") ? 412 : 304, headers: h });

  let status = 200;
  const r = obj.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (r && c.req.header("range")) {
    const len = r.suffix !== undefined ? Math.min(r.suffix, obj.size) : Math.min(r.length ?? obj.size - (r.offset ?? 0), obj.size - (r.offset ?? 0));
    const start = r.suffix !== undefined ? obj.size - len : (r.offset ?? 0);
    h.set("content-range", `bytes ${start}-${start + len - 1}/${obj.size}`);
    h.set("content-length", String(len));
    status = 206;
  } else {
    h.set("content-length", String(obj.size));
  }
  return new Response(obj.body, { status, headers: h });
});

files.get("/covers/:id", async (c) => {
  const acc = canSeeSql(c.get("user"), "books");
  const row = await c.env.DB.prepare(`SELECT cover_key FROM books WHERE id = ? AND status = 'ready' AND ${acc.sql}`)
    .bind(c.req.param("id"), ...acc.args).first<{ cover_key: string | null }>();
  if (!row?.cover_key) return c.body(null, 404);
  const coverKey = row.cover_key;
  const res = await edgeFile(c, coverKey, async () => {
    const obj = await c.env.BUCKET.get(coverKey);
    if (!obj) return null;
    const h = new Headers();
    obj.writeHttpMetadata(h);
    h.set("etag", obj.httpEtag);
    h.set("cache-control", "private, max-age=31536000, immutable");
    h.set("x-content-type-options", "nosniff");
    return new Response(obj.body, { headers: h });
  });
  return res ?? c.body(null, 404);
});
