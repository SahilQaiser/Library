import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireReady } from "../auth/middleware";

// The one optional question on Home. A member can answer or skip; admins read the answers on the Members page.
export const feedback = new Hono<AppEnv>();
feedback.use("*", requireReady);

export const QUESTION = "What would make you read here more?";
const PER_DAY = 5;

feedback.post("/", async (c) => {
  const b = await c.req.json<{ answer?: unknown }>().catch(() => ({}) as any);
  const answer = String(b.answer ?? "").replace(/\r/g, "").trim().slice(0, 1000);
  if (answer.length < 2) return c.json({ error: "Write a few words first" }, 400);
  const uid = c.get("user").id;
  const recent = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM member_feedback WHERE user_id = ? AND created_at > ?").bind(uid, now() - 86400).first<{ n: number }>();
  if ((recent?.n ?? 0) >= PER_DAY) return c.json({ error: "That's enough for today. Thank you." }, 429);
  await c.env.DB.prepare("INSERT INTO member_feedback (id, user_id, question, answer, created_at) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(), uid, QUESTION, answer, now()).run();
  return c.json({ ok: true }, 201);
});
