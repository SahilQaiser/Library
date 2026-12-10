import { Hono } from "hono";
import type { AppEnv } from "./env";
import { originCheck } from "./auth/middleware";
import { auth } from "./routes/auth";
import { admin } from "./routes/admin";
import { books } from "./routes/books";
import { files } from "./routes/files";
import { progress } from "./routes/progress";
import { bookmarks } from "./routes/bookmarks";
import { shelves } from "./routes/shelves";
import { bundles } from "./routes/bundles";

const app = new Hono<AppEnv>();

app.use("*", async (c, next) => {
  await next();
  c.res.headers.set("x-content-type-options", "nosniff");
});
app.use("*", originCheck);
app.route("/api/auth", auth);
app.route("/api/admin", admin);
app.route("/api/books", books);
app.route("/api/progress", progress);
app.route("/api/bookmarks", bookmarks);
app.route("/api/lists", shelves);
app.route("/api/bundles", bundles);
app.route("/", files); // /files/:id, /covers/:id
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Internal error" }, 500);
});

export default app;
