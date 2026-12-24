import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../env";
import { loadSession } from "./session";
import { guestAllowed } from "./guest";

/** Rejects cross-origin state-changing requests (defence in depth on top of SameSite=Lax). */
export const originCheck = createMiddleware<AppEnv>(async (c, next) => {
  const m = c.req.method;
  if (m !== "GET" && m !== "HEAD" && m !== "OPTIONS") {
    const origin = c.req.header("origin");
    if (origin) {
      let host: string | null = null;
      try { host = new URL(origin).host; } catch { /* "null" (sandboxed pages) and other junk */ }
      if (host !== new URL(c.req.url).host) return c.json({ error: "Cross-origin request blocked" }, 403);
    }
  }
  await next();
});

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const s = await loadSession(c);
  if (!s) return c.json({ error: "Unauthorized" }, 401);
  if (s.user.guest && !(await guestAllowed(c, s.user.guest.bookId, s.user.guest.browse))) return c.json({ error: "Not available to guests" }, 403);
  c.set("user", s.user);
  c.set("sessionHash", s.hash);
  c.set("booksV", s.booksV);
  await next();
});

/** Like requireAuth but also blocks users that still have a temporary password. */
export const requireReady = createMiddleware<AppEnv>(async (c, next) => {
  const s = await loadSession(c);
  if (!s) return c.json({ error: "Unauthorized" }, 401);
  if (s.user.guest && !(await guestAllowed(c, s.user.guest.bookId, s.user.guest.browse))) return c.json({ error: "Not available to guests" }, 403);
  if (s.user.mustChangePassword) return c.json({ error: "Password change required" }, 403);
  c.set("user", s.user);
  c.set("sessionHash", s.hash);
  c.set("booksV", s.booksV);
  await next();
});

/** Admins, plus members an admin has allowed to upload. */
export const requireUploader = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get("user").canUpload) return c.json({ error: "You don't have permission to upload books" }, 403);
  await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get("user").role !== "admin") return c.json({ error: "Forbidden" }, 403);
  await next();
});
