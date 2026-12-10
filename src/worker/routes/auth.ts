import { Hono } from "hono";
import type { AppEnv } from "../env";
import { DUMMY_HASH, hashPassword, verifyPassword } from "../auth/password";
import { clearSessionCookie, createSession, now } from "../auth/session";
import { requireAuth } from "../auth/middleware";

const MAX_FAILURES = 5;
const LOCK_SECONDS = 15 * 60;

export const MIN_PASSWORD = 10;

export const auth = new Hono<AppEnv>();

auth.post("/login", async (c) => {
  const body = await c.req.json<{ email?: string; password?: string }>().catch(() => ({}) as any);
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  if (!email || !password) return c.json({ error: "Email and password are required" }, 400);

  const ip = c.req.header("cf-connecting-ip") ?? "local";
  const key = `${email}|${ip}`;
  const attempt = await c.env.DB.prepare("SELECT failures, locked_until FROM login_attempts WHERE key = ?")
    .bind(key).first<{ failures: number; locked_until: number }>();
  if (attempt && attempt.locked_until > now()) {
    return c.json({ error: "Too many attempts. Try again in a few minutes." }, 429);
  }

  const user = await c.env.DB.prepare("SELECT id, password_hash, disabled FROM users WHERE email = ?")
    .bind(email).first<{ id: string; password_hash: string; disabled: number }>();
  const ok = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);

  if (!user || !ok || user.disabled) {
    const failures = (attempt?.failures ?? 0) + 1;
    const lockedUntil = failures >= MAX_FAILURES ? now() + LOCK_SECONDS : 0;
    await c.env.DB.prepare(
      `INSERT INTO login_attempts (key, failures, locked_until, updated_at) VALUES (?,?,?,?)
       ON CONFLICT(key) DO UPDATE SET failures = excluded.failures, locked_until = excluded.locked_until, updated_at = excluded.updated_at`,
    ).bind(key, lockedUntil ? 0 : failures, lockedUntil, now()).run();
    return c.json({ error: "Invalid email or password" }, 401);
  }

  await c.env.DB.prepare("DELETE FROM login_attempts WHERE key = ?").bind(key).run();
  await createSession(c, user.id);
  return c.json({ ok: true });
});

auth.post("/logout", requireAuth, async (c) => {
  await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(c.get("sessionHash")).run();
  clearSessionCookie(c);
  return c.json({ ok: true });
});

auth.post("/logout-all", requireAuth, async (c) => {
  await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(c.get("user").id).run();
  clearSessionCookie(c);
  return c.json({ ok: true });
});

auth.get("/me", requireAuth, (c) => c.json({ user: c.get("user") }));

auth.post("/change-password", requireAuth, async (c) => {
  const body = await c.req.json<{ current?: string; next?: string }>().catch(() => ({}) as any);
  const next = String(body.next ?? "");
  if (next.length < MIN_PASSWORD) return c.json({ error: `Password must be at least ${MIN_PASSWORD} characters` }, 400);
  const user = c.get("user");
  const row = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?").bind(user.id)
    .first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(String(body.current ?? ""), row.password_hash))) {
    return c.json({ error: "Current password is incorrect" }, 400);
  }
  if (body.current === next) return c.json({ error: "New password must differ from the current one" }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?")
      .bind(await hashPassword(next), now(), user.id),
    // sign out every other device
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").bind(user.id, c.get("sessionHash")),
  ]);
  return c.json({ ok: true });
});
