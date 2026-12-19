import { Hono } from "hono";
import type { AppEnv } from "../env";
import { DUMMY_HASH, hashPassword, verifyPassword } from "../auth/password";
import { clearSessionCookie, createSession, now, where } from "../auth/session";
import { requireAuth } from "../auth/middleware";

const LOCK_SECONDS = 15 * 60;
// Three counters per failed sign-in, so guessing can't be spread out to get around one of them:
//   this email from this address: 5 in 15 minutes      (the usual "you mistyped it")
//   this email from anywhere:     30 in an hour        (many addresses against one account)
//   this address, any email:      40 in 15 minutes     (one address trying one password on everyone)
const LIMITS = [
  { max: 5, window: LOCK_SECONDS },
  { max: 30, window: 3600 },
  { max: 40, window: LOCK_SECONDS },
] as const;

export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 1024; // longer is never a real password, and every try costs a slow hash
export const MAX_EMAIL = 254;

/** An address as a key: IPv6 is grouped by its /64 (one household or network gets one counter, not 2^64 of them). */
export function ipKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.split("::");
  const a = head ? head.split(":") : [], b = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...a, ...Array(Math.max(8 - a.length - b.length, 0)).fill("0"), ...b] : a;
  return groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

export const auth = new Hono<AppEnv>();

auth.post("/login", async (c) => {
  const body = await c.req.json<{ email?: string; password?: string }>().catch(() => ({}) as any);
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  if (!email || !password) return c.json({ error: "Email and password are required" }, 400);
  if (email.length > MAX_EMAIL || password.length > MAX_PASSWORD) return c.json({ error: "Invalid email or password" }, 401);

  const ip = ipKey(c.req.header("cf-connecting-ip") ?? "local");
  const keys = [`${email}|${ip}`, `acct|${email}`, `ip|${ip}`];
  const locked = await c.env.DB.prepare(`SELECT 1 FROM login_attempts WHERE key IN (?,?,?) AND locked_until > ?`).bind(...keys, now()).first();
  if (locked) return c.json({ error: "Too many attempts. Try again in a few minutes." }, 429);
  const key = keys[0]!;

  const user = await c.env.DB.prepare("SELECT id, password_hash, disabled FROM users WHERE email = ?")
    .bind(email).first<{ id: string; password_hash: string; disabled: number }>();
  const ok = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);

  if (!user || !ok || user.disabled) {
    // One atomic statement: parallel guesses each count, so they can't all slip under the limit together.
    // Failures older than the lock window are forgotten.
    const t = now();
    await c.env.DB.batch(keys.map((k, i) => {
      const cutoff = t - LIMITS[i]!.window, max = LIMITS[i]!.max;
      return c.env.DB.prepare(
        `INSERT INTO login_attempts (key, failures, locked_until, updated_at) VALUES (?, 1, 0, ?)
         ON CONFLICT(key) DO UPDATE SET
           failures = CASE WHEN updated_at < ? THEN 1 WHEN failures + 1 >= ? THEN 0 ELSE failures + 1 END,
           locked_until = CASE WHEN updated_at >= ? AND failures + 1 >= ? THEN ? ELSE locked_until END,
           updated_at = excluded.updated_at`,
      ).bind(k, t, cutoff, max, cutoff, max, t + LOCK_SECONDS);
    }));
    // failed tries are what fill this table, so it is cleaned here too (now and then, so it costs almost nothing)
    if (Math.random() < 0.05) await c.env.DB.prepare("DELETE FROM login_attempts WHERE updated_at < ?").bind(t - 24 * 3600).run();
    // a wrong password on a real account is worth telling its owner about (never recorded for unknown emails or disabled accounts)
    if (user && !user.disabled && !ok) {
      const loc = where(c);
      await c.env.DB.prepare("INSERT INTO security_events (id, user_id, kind, session_hash, user_agent, country, city, created_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(), user.id, "failed", null, c.req.header("user-agent")?.slice(0, 200) ?? null, loc.country, loc.city, t).run();
    }
    return c.json({ error: "Invalid email or password" }, 401);
  }

  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM login_attempts WHERE key = ?").bind(key),
    // housekeeping: nothing else ever removes these
    c.env.DB.prepare("DELETE FROM login_attempts WHERE updated_at < ?").bind(now() - 24 * 3600),
    c.env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now()),
  ]);
  await createSession(c, user.id);
  return c.json({ ok: true });
});

auth.post("/logout", requireAuth, async (c) => {
  const g = c.get("user").guest;
  // a guest leaving takes everything they saved with them; a person's own account stays
  if (g) await c.env.DB.prepare("DELETE FROM users WHERE id = ? AND guest_link_id IS NOT NULL").bind(c.get("user").id).run();
  await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(c.get("sessionHash")).run();
  clearSessionCookie(c);
  return c.json({ ok: true });
});

auth.post("/logout-all", requireAuth, async (c) => {
  await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(c.get("user").id).run();
  clearSessionCookie(c);
  return c.json({ ok: true });
});

/** My signed-in devices. The id is a short prefix of the stored token hash (it can't be used to sign in). */
auth.get("/sessions", requireAuth, async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT token_hash, name, user_agent, country, city, created_at, last_seen_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC",
  ).bind(c.get("user").id, now()).all<any>();
  return c.json({
    sessions: results.map((r) => ({
      id: r.token_hash.slice(0, 16), current: r.token_hash === c.get("sessionHash"), name: r.name, userAgent: r.user_agent,
      country: r.country, city: r.city, createdAt: r.created_at, lastSeenAt: r.last_seen_at,
    })),
  });
});

auth.patch("/sessions/:id", requireAuth, async (c) => {
  const id = c.req.param("id");
  if (!/^[0-9a-f]{16}$/.test(id)) return c.json({ error: "Not found" }, 404);
  const b = await c.req.json<{ name?: unknown }>().catch(() => ({} as { name?: unknown }));
  if (b.name !== null && typeof b.name !== "string") return c.json({ error: "Give a name" }, 400);
  const name = typeof b.name === "string" ? b.name.replace(/\s+/g, " ").trim().slice(0, 40) || null : null; // empty = back to the automatic label
  const r = await c.env.DB.prepare("UPDATE sessions SET name = ? WHERE user_id = ? AND substr(token_hash, 1, 16) = ?").bind(name, c.get("user").id, id).run();
  if (!r.meta.changes) return c.json({ error: "Not found" }, 404);
  return c.json({ ok: true, name });
});

auth.delete("/sessions/:id", requireAuth, async (c) => {
  const id = c.req.param("id");
  if (!/^[0-9a-f]{16}$/.test(id)) return c.json({ error: "Not found" }, 404);
  if (c.get("sessionHash").startsWith(id)) return c.json({ error: "That is this device. Use Sign out instead." }, 400);
  await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 16) = ?").bind(c.get("user").id, id).run();
  return c.json({ ok: true });
});

auth.post("/sessions/revoke-others", requireAuth, async (c) => {
  const r = await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").bind(c.get("user").id, c.get("sessionHash")).run();
  return c.json({ ok: true, signedOut: r.meta.changes ?? 0 });
});

/** The last 90 days of sign-ins and wrong-password attempts on my account (the log is cleaned after 90 days). */
auth.get("/activity", requireAuth, async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT kind, session_hash, user_agent, country, city, created_at FROM security_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 30",
  ).bind(c.get("user").id).all<any>();
  return c.json({
    events: results.map((r) => ({ kind: r.kind, thisDevice: !!r.session_hash && r.session_hash === c.get("sessionHash"), userAgent: r.user_agent, country: r.country, city: r.city, at: r.created_at })),
  });
});

/** Sign-ins on other devices, and wrong-password attempts, since this device last looked. */
auth.get("/alerts", requireAuth, async (c) => {
  const s = await c.env.DB.prepare("SELECT created_at, alerts_seen_at FROM sessions WHERE token_hash = ?").bind(c.get("sessionHash")).first<{ created_at: number; alerts_seen_at: number }>();
  const since = Math.max(s?.created_at ?? 0, s?.alerts_seen_at ?? 0);
  const { results } = await c.env.DB.prepare(
    `SELECT kind, user_agent, country, city, created_at FROM security_events
      WHERE user_id = ? AND created_at > ? AND (session_hash IS NULL OR session_hash != ?) ORDER BY created_at DESC LIMIT 20`,
  ).bind(c.get("user").id, since, c.get("sessionHash")).all<any>();
  return c.json({
    alerts: results.map((r) => ({ kind: r.kind, userAgent: r.user_agent, country: r.country, city: r.city, at: r.created_at })),
  });
});

auth.post("/alerts/seen", requireAuth, async (c) => {
  await c.env.DB.prepare("UPDATE sessions SET alerts_seen_at = ? WHERE token_hash = ?").bind(now(), c.get("sessionHash")).run();
  return c.json({ ok: true });
});

auth.get("/me", requireAuth, (c) => c.json({ user: c.get("user") }));

auth.post("/change-password", requireAuth, async (c) => {
  const body = await c.req.json<{ current?: string; next?: string }>().catch(() => ({}) as any);
  const next = String(body.next ?? "");
  if (next.length < MIN_PASSWORD) return c.json({ error: `Password must be at least ${MIN_PASSWORD} characters` }, 400);
  if (next.length > MAX_PASSWORD || String(body.current ?? "").length > MAX_PASSWORD) return c.json({ error: `Passwords can be up to ${MAX_PASSWORD} characters` }, 400);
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
