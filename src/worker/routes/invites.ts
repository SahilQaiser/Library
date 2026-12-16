import { Hono } from "hono";
import type { AppEnv } from "../env";
import { hashPassword } from "../auth/password";
import { createSession, now, sha256Hex } from "../auth/session";
import { MIN_PASSWORD, MAX_PASSWORD, MAX_EMAIL } from "./auth";

// Open an invite link and join. Public on purpose: the long random link is the only thing that lets someone in,
// it works once, and it expires. Only a hash of it is stored.
export const invites = new Hono<AppEnv>();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INVALID = "This invite link isn't valid any more. Ask whoever sent it for a new one.";

const find = async (c: any, token: string) =>
  c.env.DB.prepare("SELECT id, note, role, premium, can_upload, created_by FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?")
    .bind(await sha256Hex(token), now()).first();

invites.get("/:token", async (c) => {
  const inv = await find(c, c.req.param("token"));
  if (!inv) return c.json({ error: INVALID }, 404);
  return c.json({ valid: true, note: inv.note });
});

invites.post("/:token", async (c) => {
  const token = c.req.param("token");
  const b = await c.req.json<{ name?: string; email?: string; password?: string }>().catch(() => ({}) as any);
  const email = String(b.email ?? "").trim().toLowerCase();
  const password = String(b.password ?? "");
  const name = String(b.name ?? "").trim().slice(0, 80) || null;
  if (!EMAIL_RE.test(email)) return c.json({ error: "Enter a valid email address" }, 400);
  if (password.length < MIN_PASSWORD) return c.json({ error: `Choose a password of at least ${MIN_PASSWORD} characters` }, 400);
  if (password.length > MAX_PASSWORD || email.length > MAX_EMAIL) return c.json({ error: "That password or email is too long" }, 400);
  const inv = await find(c, token);
  if (!inv) return c.json({ error: INVALID }, 404);
  if (await c.env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(email).first()) return c.json({ error: "There is already an account with this email. Try signing in instead." }, 409);

  // claim the link first, so two people can't both use it
  const id = crypto.randomUUID(), t = now();
  const claimed = await c.env.DB.prepare("UPDATE invites SET used_at = ?, used_by = NULL WHERE id = ? AND used_at IS NULL AND expires_at > ?").bind(t, inv.id, t).run();
  if (!claimed.meta.changes) return c.json({ error: INVALID }, 404);
  try {
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO users (id, email, name, password_hash, role, premium, can_upload, must_change_password, library_seen_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,0,?,?,?)")
        .bind(id, email, name, await hashPassword(password), inv.role, inv.premium, inv.can_upload, t, t, t),
      c.env.DB.prepare("UPDATE invites SET used_by = ? WHERE id = ?").bind(id, inv.id),
      c.env.DB.prepare("INSERT INTO activity_log (id, at, actor_id, actor_name, action, target_type, target_id, target_label, detail) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(), t, id, name || email, "user.join", "user", id, email, "joined with an invite link"),
    ]);
  } catch (e) {
    await c.env.DB.prepare("UPDATE invites SET used_at = NULL WHERE id = ?").bind(inv.id).run(); // give the link back
    throw e;
  }
  await createSession(c, id);
  return c.json({ ok: true }, 201);
});
