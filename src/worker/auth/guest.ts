import type { Context } from "hono";
import type { AppEnv } from "../env";

// What a guest session may do. Everything not listed here is refused, whatever the route: deny by default.
// Reading one shared book needs: the book itself, its file and cover, and the guest's own progress, bookmarks, highlights,
// place marker, display settings and reading-time pings. Nothing else (no library, search, lists, authors, accounts…).
const OK: [string, RegExp][] = [
  ["GET", /^\/api\/auth\/me$/],
  ["POST", /^\/api\/auth\/logout$/],
  ["GET", /^\/api\/books\/([^/]+)$/],
  ["GET", /^\/(?:files|covers)\/([^/]+)$/],
  ["GET", /^\/api\/progress\/([^/]+)$/],
  ["PUT", /^\/api\/progress\/([^/]+)$/],
  ["GET", /^\/api\/bookmarks$/], ["POST", /^\/api\/bookmarks$/], ["DELETE", /^\/api\/bookmarks\/[^/]+$/],
  ["GET", /^\/api\/highlights$/], ["POST", /^\/api\/highlights$/], ["PATCH", /^\/api\/highlights\/[^/]+$/], ["DELETE", /^\/api\/highlights\/[^/]+$/],
  ["GET", /^\/api\/marker$/], ["PUT", /^\/api\/marker$/], ["DELETE", /^\/api\/marker$/],
  ["GET", /^\/api\/prefs$/], ["PUT", /^\/api\/prefs$/],
  ["POST", /^\/api\/stats\/ping$/],
  ["GET", /^\/api\/research\/status$/], ["POST", /^\/api\/research\/search$/],
];

/** May this guest session make this request? Also checks that any book named in the path, query or body is the shared one. */
export async function guestAllowed(c: Context<AppEnv>, bookId: string): Promise<boolean> {
  const url = new URL(c.req.url);
  const method = c.req.method;
  let hit: RegExpMatchArray | null = null;
  for (const [m, re] of OK) { if (m === method && (hit = url.pathname.match(re))) break; hit = null; }
  if (!hit) return false;
  if (hit[1] !== undefined && hit[1] !== bookId) return false; // /api/books/:id, /files/:id, /api/progress/:id
  const q = url.searchParams.get("bookId");
  if (q !== null && q !== bookId) return false;
  if (method === "POST" || method === "PUT" || method === "PATCH") {
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null; // Hono keeps the body, so the route can read it again
    if (body && typeof body === "object" && "bookId" in body && body.bookId !== bookId) return false;
    if (body && Array.isArray((body as any).entries) && (body as any).entries.some((e: any) => e?.bookId !== bookId)) return false; // reading-time pings
  }
  return true;
}
