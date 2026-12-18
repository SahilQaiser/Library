import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireReady } from "../auth/middleware";

// Messages for the signed-in person (for example, what an admin decided about their upload). Only ever your own.
export const notices = new Hono<AppEnv>();
notices.use("*", requireReady);

notices.get("/", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, kind, title, body, link, created_at FROM notices WHERE user_id = ? AND seen_at IS NULL ORDER BY created_at DESC LIMIT 20")
    .bind(c.get("user").id).all<any>();
  return c.json({ notices: results.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, link: r.link, at: r.created_at })) });
});

notices.post("/seen", async (c) => {
  await c.env.DB.prepare("UPDATE notices SET seen_at = ? WHERE user_id = ? AND seen_at IS NULL").bind(now(), c.get("user").id).run();
  // clear out old, already-read messages now and then
  if (Math.random() < 0.05) await c.env.DB.prepare("DELETE FROM notices WHERE seen_at IS NOT NULL AND seen_at < ?").bind(now() - 90 * 86400).run();
  return c.json({ ok: true });
});
