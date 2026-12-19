import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "../env";

export const COOKIE = "sid";
const SESSION_TTL = 30 * 24 * 3600; // seconds, sliding
const TOUCH_AFTER = 300; // write last_seen at most every 5 minutes (the Users page treats "active in the last 10 minutes" as online)

export async function sha256Hex(input: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const now = () => Math.floor(Date.now() / 1000);

/** Coarse location from Cloudflare (country and city only; IP addresses are never stored). */
export function where(c: Context<AppEnv>): { country: string | null; city: string | null } {
  const cf = (c.req.raw as { cf?: { country?: string; city?: string } }).cf;
  return { country: cf?.country?.slice(0, 8) ?? null, city: cf?.city?.slice(0, 80) ?? null };
}

export async function createSession(c: Context<AppEnv>, userId: string) {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const t = now();
  const hash = await sha256Hex(token);
  const ua = c.req.header("user-agent")?.slice(0, 200) ?? null;
  const loc = where(c);
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO sessions (token_hash, user_id, user_agent, created_at, last_seen_at, expires_at, country, city) VALUES (?,?,?,?,?,?,?,?)",
    ).bind(hash, userId, ua, t, t, t + SESSION_TTL, loc.country, loc.city),
    c.env.DB.prepare("INSERT INTO security_events (id, user_id, kind, session_hash, user_agent, country, city, created_at) VALUES (?,?,?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), userId, "signin", hash, ua, loc.country, loc.city, t),
    // housekeeping: keep three months of history
    c.env.DB.prepare("DELETE FROM security_events WHERE created_at < ?").bind(t - 90 * 24 * 3600),
  ]);
  setSessionCookie(c, token);
}

export function setSessionCookie(c: Context<AppEnv>, token: string) {
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_TTL,
  });
}

export function clearSessionCookie(c: Context<AppEnv>) {
  deleteCookie(c, COOKIE, { path: "/" });
}

export async function loadSession(c: Context<AppEnv>) {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const hash = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.must_change_password, u.premium, u.can_upload, u.disabled, (SELECT value FROM app_flags WHERE key = 'uploads.global') AS global_uploads, s.last_seen_at, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
  )
    .bind(hash)
    .first<{
      id: string; email: string; name: string | null; role: "admin" | "member";
      must_change_password: number; premium: number; can_upload: number; disabled: number; global_uploads: string | null; last_seen_at: number; expires_at: number;
    }>();
  if (!row || row.disabled || row.expires_at < now()) return null;
  if (now() - row.last_seen_at > TOUCH_AFTER) {
    c.executionCtx.waitUntil(
      c.env.DB.prepare("UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?")
        .bind(now(), now() + SESSION_TTL, hash).run(),
    );
    setSessionCookie(c, token);
  }
  return {
    hash,
    user: {
      id: row.id, email: row.email, name: row.name, role: row.role,
      mustChangePassword: !!row.must_change_password, premium: !!row.premium, globalUploads: row.global_uploads === "1",
      canUpload: row.role === "admin" || !!row.can_upload || row.global_uploads === "1",
    },
  };
}
