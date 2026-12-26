import { Hono } from "hono";
import type { AppEnv } from "./env";
import { originCheck, requireReady } from "./auth/middleware";
import { auth } from "./routes/auth";
import { admin } from "./routes/admin";
import { books } from "./routes/books";
import { files } from "./routes/files";
import { progress } from "./routes/progress";
import { ratings } from "./routes/ratings";
import { prefs } from "./routes/prefs";
import { invites } from "./routes/invites";
import { bookmarks } from "./routes/bookmarks";
import { shelves } from "./routes/shelves";
import { bundles } from "./routes/bundles";
import { categories } from "./routes/categories";
import { highlights } from "./routes/highlights";
import { requests } from "./routes/requests";
import { feedback } from "./routes/feedback";
import { notices } from "./routes/notices";
import { stats } from "./routes/stats";
import { smart } from "./routes/smart";
import { journal } from "./routes/journal";
import { marker } from "./routes/marker";
import { share, editable } from "./routes/share";
import { lookup } from "./routes/lookup";
import { authors } from "./routes/authors";
import { fonts } from "./routes/fonts";
import { research } from "./routes/research";
import { quota } from "./routes/quota";
import { aicover } from "./routes/aicover";
import { toolkit } from "./routes/toolkit";
import { guest } from "./routes/guest";
import { bumpBooks, forgetUser } from "./cache";

const app = new Hono<AppEnv>();

// The old *.workers.dev address (still switched on in wrangler.jsonc) sends everyone to the custom domain, same path and query.
const HOME = "books.ofshahjee.qzz.io";
app.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  if (!url.hostname.endsWith(".workers.dev")) return next();
  url.protocol = "https:";
  url.host = HOME;
  return c.redirect(url.toString(), 308);
});

app.use("*", async (c, next) => {
  await next();
  c.res.headers.set("x-content-type-options", "nosniff");
});
app.use("*", originCheck);
// Write endpoints take JSON only. A plain HTML form can't send application/json, so forged form posts
// (text/plain, urlencoded, multipart) are refused even if everything else were bypassed. The two raw-file
// upload routes (book files and covers, author photos) are the only exceptions.
const RAW_UPLOAD = /^\/api\/(books\/[^/]+\/(file|cover|replace\/file)|authors\/[^/]+\/photo|fonts\/[^/]+\/(regular|bold)|toolkit\/(pdf|ocr))$/;
// Anything that can change what the cached library reads show (books, categories, authors, ratings, access, approvals,
// members' premium status) starts a new "books version", so those reads are made fresh the next time.
const CHANGES_LIBRARY = /^\/api\/(books|bundles|categories|authors|ratings|admin|invite|ai-cover)(\/|$)/;
app.use("/api/*", async (c, next) => {
  await next();
  const m = c.req.method;
  if (m === "GET" || m === "HEAD" || m === "OPTIONS" || c.res.status >= 400) return;
  const path = new URL(c.req.url).pathname;
  if (CHANGES_LIBRARY.test(path)) await bumpBooks(c.env.DB);
  else if (/^\/api\/progress(\/|$)/.test(path)) { const u = c.get("user"); if (u) forgetUser(u.id); } // a reading position moved: this person's progress bars must not lag
});
app.use("/api/*", async (c, next) => {
  const m = c.req.method;
  if ((m === "POST" || m === "PUT" || m === "PATCH" || m === "DELETE") && !RAW_UPLOAD.test(new URL(c.req.url).pathname)) {
    const hasBody = Number(c.req.header("content-length") ?? 0) > 0 || !!c.req.header("transfer-encoding");
    if (hasBody && !/^application\/json\b/i.test(c.req.header("content-type") ?? "")) return c.json({ error: "Expected application/json" }, 415);
  }
  await next();
});
// which deploy is running, for signed-in people (the footer shows it)
app.get("/api/version", requireReady, (c) => c.json({ id: c.env.CF_VERSION_METADATA?.id ?? null, at: c.env.CF_VERSION_METADATA?.timestamp ?? null }));
app.route("/api/auth", auth);
app.route("/api/admin", admin);
app.route("/api/books", books);
app.route("/api/progress", progress);
app.route("/api/ratings", ratings);
app.route("/api/prefs", prefs);
app.route("/api/invite", invites);
app.route("/api/bookmarks", bookmarks);
app.route("/api/lists", shelves);
app.route("/api/bundles", bundles);
app.route("/api/categories", categories);
app.route("/api/highlights", highlights);
app.route("/api/requests", requests);
app.route("/api/feedback", feedback);
app.route("/api/notices", notices);
app.route("/api/stats", stats);
app.route("/api/smart", smart);
app.route("/api/journal", journal);
app.route("/api/marker", marker);
app.route("/api/lookup", lookup);
app.route("/api/authors", authors);
app.route("/api/fonts", fonts);
app.route("/api/research", research);
app.route("/api/quota", quota);
app.route("/api/ai-cover", aicover);
app.route("/api/toolkit", toolkit);
app.route("/api/guest", guest);
app.route("/", share); // shared-link pages and public covers: before `files`, whose login check would turn them away
app.route("/", files); // /files/:id, /covers/:id
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

// anything the worker was asked for but has no route for (it only sees a few paths first) is just the app's own files / page
app.notFound(async (c) => editable(await c.env.ASSETS.fetch(c.req.raw)));

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Internal error" }, 500);
});

export default app;
