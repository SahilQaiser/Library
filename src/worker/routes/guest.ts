import { Hono } from "hono";
import type { Context } from "hono";
import type { AppEnv } from "../env";
import { createSession, loadSession, now, sha256Hex } from "../auth/session";
import { requireAdmin, requireReady } from "../auth/middleware";
import { canSeeBook } from "../access";
import { logActivity } from "../activity";

// Guest sharing (experimental). A link lets one person read ONE book with no account (and, if the link says so, browse the
// public library without being able to open any other book). Opening it makes a throw-away guest
// (a hidden "user" whose session the access rules confine to that book, see auth/guest.ts). Everything is traceable and
// removable: each guest session is listed with its device and place, and ending it deletes the guest and what it saved.
export const guest = new Hono<AppEnv>();
type C = Context<AppEnv>;

const FLAG = "guests.enabled";
const KEEP_FINISHED_DAYS = 30;
const DEFAULT_DAYS = 7, MAX_DAYS = 30, DEFAULT_DEVICES = 3, MAX_DEVICES = 10;
const enabled = async (db: D1Database) => (await db.prepare("SELECT value FROM app_flags WHERE key = ?").bind(FLAG).first<{ value: string }>())?.value === "1";
const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const GONE = "This link is no longer active. Ask the person who sent it for a new one.";

/** Guests whose link is gone, revoked or past its date have nothing left to do: remove them and what they saved. */
async function sweep(db: D1Database) {
  await db.prepare(
    `DELETE FROM users WHERE guest_link_id IS NOT NULL AND NOT EXISTS
       (SELECT 1 FROM guest_links g WHERE g.id = users.guest_link_id AND g.revoked_at IS NULL AND g.expires_at > ?)`,
  ).bind(now()).run();
  // the record of a finished link tidies itself away a month after it ended (the Activity log keeps its own history)
  await db.prepare("DELETE FROM guest_links WHERE COALESCE(revoked_at, expires_at) < ? AND (revoked_at IS NOT NULL OR expires_at <= ?)").bind(now() - KEEP_FINISHED_DAYS * 86400, now()).run();
}

/** Writes to the activity log for an action that has no signed-in person (a guest opening a link). */
async function logGuest(c: C, linkId: string, bookId: string, detail: string) {
  try {
    const book = await c.env.DB.prepare("SELECT title FROM books WHERE id = ?").bind(bookId).first<{ title: string }>();
    await c.env.DB.prepare("INSERT INTO activity_log (id, at, actor_id, actor_name, action, target_type, target_id, target_label, detail) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), now(), null, "A guest", "guest.open", "book", bookId, book?.title ?? null, detail).run();
  } catch (e) { console.error("activity log failed", e); }
  void linkId;
}

/** Someone opens a guest link. No sign-in needed; the link itself is the key. */
guest.post("/open", async (c) => {
  const b = await c.req.json<{ token?: string }>().catch(() => ({}) as any);
  const token = String(b.token ?? "");
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return c.json({ error: GONE }, 404);
  const link = await c.env.DB.prepare("SELECT id, book_id, max_sessions, expires_at, revoked_at FROM guest_links WHERE token_hash = ?").bind(await sha256Hex(token))
    .first<{ id: string; book_id: string; max_sessions: number; expires_at: number; revoked_at: number | null }>();
  const book = link && await c.env.DB.prepare("SELECT id FROM books WHERE id = ? AND status = 'ready'").bind(link.book_id).first();
  if (!(await enabled(c.env.DB)) || !link || !book || link.revoked_at || link.expires_at <= now()) return c.json({ error: GONE }, 404);

  const s = await loadSession(c);
  if (s && !s.user.guest) return c.json({ bookId: link.book_id, member: true }); // already signed in with an account: don't touch that session
  if (s?.user.guest?.linkId === link.id) return c.json({ bookId: link.book_id }); // this device already has a guest session for this link
  void sweep(c.env.DB);

  const active = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.guest_link_id = ? AND s.expires_at > ?").bind(link.id, now()).first<{ n: number }>())?.n ?? 0;
  if (active >= link.max_sessions) return c.json({ error: `This link has already been opened on ${link.max_sessions} ${link.max_sessions === 1 ? "device" : "devices"}. Ask the person who sent it.` }, 429);

  const id = crypto.randomUUID(), t = now();
  await c.env.DB.batch([
    // "disabled" keeps guests out of every list of members and makes sign-in with a password impossible
    c.env.DB.prepare("INSERT INTO users (id, email, name, password_hash, role, disabled, must_change_password, guest_link_id, created_at, updated_at) VALUES (?,?,?,?,?,1,0,?,?,?)")
      .bind(id, `guest-${id}@guest.invalid`, "Guest", "!", "member", link.id, t, t),
    c.env.DB.prepare("UPDATE guest_links SET opens = opens + 1, last_opened_at = ? WHERE id = ?").bind(t, link.id),
  ]);
  await createSession(c, id, { quiet: true });
  await logGuest(c, link.id, link.book_id, "a guest opened a shared link");
  return c.json({ bookId: link.book_id });
});

// ---- everything below is for signed-in people ----
guest.use("/status", requireReady);
guest.use("/links", requireReady);
guest.use("/links/*", requireReady);
guest.use("/sessions/*", requireReady);
guest.use("/admin", requireReady, requireAdmin);
guest.use("/admin/*", requireReady, requireAdmin);

guest.get("/status", async (c) => c.json({ enabled: await enabled(c.env.DB) }));

/** May this person manage guest links for this book? Admins, and the person who uploaded it. */
async function mayManage(c: C, bookId: string): Promise<{ id: string; title: string } | null> {
  const me = c.get("user");
  const book = await c.env.DB.prepare("SELECT id, title, uploaded_by, approved FROM books WHERE id = ? AND status = 'ready'").bind(bookId).first<{ id: string; title: string; uploaded_by: string | null; approved: number }>();
  if (!book || !(me.role === "admin" || book.uploaded_by === me.id) || !(await canSeeBook(c.env.DB, me, bookId))) return null;
  return book;
}

async function linkRows(c: C, where: string, args: unknown[]) {
  const links = (await c.env.DB.prepare(
    `SELECT g.id, g.book_id, b.title AS book_title, g.note, g.browse, g.max_sessions, g.opens, g.last_opened_at, g.created_at, g.expires_at, g.revoked_at,
            COALESCE(NULLIF(cu.name, ''), cu.email) AS created_by
       FROM guest_links g JOIN books b ON b.id = g.book_id LEFT JOIN users cu ON cu.id = g.created_by
      WHERE ${where} ORDER BY g.created_at DESC LIMIT 100`,
  ).bind(...args).all<any>()).results;
  if (!links.length) return [];
  const sess = (await c.env.DB.prepare(
    `SELECT substr(s.token_hash, 1, 16) AS id, u.guest_link_id AS link_id, s.user_agent, s.country, s.city, s.created_at, s.last_seen_at, s.expires_at,
            COALESCE((SELECT p.percent FROM progress p WHERE p.user_id = u.id ORDER BY p.updated_at DESC LIMIT 1), 0) AS percent,
            COALESCE((SELECT SUM(r.seconds) FROM reading_time r WHERE r.user_id = u.id), 0) AS seconds
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE u.guest_link_id IN (${links.map(() => "?").join(",")}) AND s.expires_at > ? ORDER BY s.last_seen_at DESC`,
  ).bind(...links.map((l) => l.id), now()).all<any>()).results;
  const t = now();
  return links.map((l) => ({
    id: l.id, bookId: l.book_id, bookTitle: l.book_title, note: l.note, browse: !!l.browse, maxSessions: l.max_sessions, opens: l.opens, lastOpenedAt: l.last_opened_at,
    createdAt: l.created_at, expiresAt: l.expires_at, createdBy: l.created_by,
    status: l.revoked_at ? "revoked" : l.expires_at <= t ? "expired" : "active",
    sessions: l.revoked_at || l.expires_at <= t ? [] : sess.filter((s) => s.link_id === l.id).map((s) => ({
      id: s.id, userAgent: s.user_agent, country: s.country, city: s.city, createdAt: s.created_at, lastSeenAt: s.last_seen_at,
      percent: Math.round((s.percent ?? 0) * 100), seconds: s.seconds,
    })),
  }));
}

/** Make a link for one book. The address is shown once: only a hash of it is kept. */
guest.post("/links", async (c) => {
  if (!(await enabled(c.env.DB))) return c.json({ error: "Guest sharing is switched off." }, 403);
  const b = await c.req.json<{ bookId?: string; note?: string; days?: number; maxSessions?: number; browse?: boolean }>().catch(() => ({}) as any);
  const book = await mayManage(c, String(b.bookId ?? ""));
  if (!book) return c.json({ error: "Not found" }, 404);
  const full = await c.env.DB.prepare("SELECT approved FROM books WHERE id = ?").bind(book.id).first<{ approved: number }>();
  if (!full?.approved) return c.json({ error: "This book is still waiting for approval." }, 403);
  const days = Number.isInteger(b.days) ? Math.min(MAX_DAYS, Math.max(1, b.days!)) : DEFAULT_DAYS;
  const devices = Number.isInteger(b.maxSessions) ? Math.min(MAX_DEVICES, Math.max(1, b.maxSessions!)) : DEFAULT_DEVICES;
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const id = crypto.randomUUID(), t = now();
  const browse = b.browse === true ? 1 : 0; // only an explicit yes: the guest may also look around the public library (never open another book)
  await c.env.DB.prepare("INSERT INTO guest_links (id, token_hash, book_id, created_by, note, browse, max_sessions, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .bind(id, await sha256Hex(token), book.id, c.get("user").id, clip(b.note, 120) || null, browse, devices, t, t + days * 86400).run();
  void logActivity(c, "guest.link", { type: "book", id: book.id, label: book.title }, `made a guest link (${days} days, ${devices} devices${browse ? ", may browse the library" : ""})`);
  return c.json({ id, token, url: `${new URL(c.req.url).origin}/g/${token}`, expiresAt: t + days * 86400 }, 201);
});

/** The links for one book, with who has opened them. */
guest.get("/links", async (c) => {
  const bookId = String(c.req.query("bookId") ?? "");
  if (!(await mayManage(c, bookId))) return c.json({ error: "Not found" }, 404);
  return c.json({ enabled: await enabled(c.env.DB), links: await linkRows(c, "g.book_id = ?", [bookId]) });
});

/** Take a finished (revoked or expired) link out of the list. Only the record goes; the Activity log is left as it is. */
guest.delete("/links/:id/record", async (c) => {
  const link = await c.env.DB.prepare("SELECT id, book_id, expires_at, revoked_at FROM guest_links WHERE id = ?").bind(c.req.param("id")).first<{ id: string; book_id: string; expires_at: number; revoked_at: number | null }>();
  const book = link && await mayManage(c, link.book_id);
  if (!link || !book) return c.json({ error: "Not found" }, 404);
  if (!link.revoked_at && link.expires_at > now()) return c.json({ error: "This link is still active. Revoke it first." }, 409);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM users WHERE guest_link_id = ?").bind(link.id),
    c.env.DB.prepare("DELETE FROM guest_links WHERE id = ?").bind(link.id),
  ]);
  return c.json({ ok: true });
});

/** Stop a link for good and remove every guest that came in through it. */
guest.delete("/links/:id", async (c) => {
  const link = await c.env.DB.prepare("SELECT id, book_id FROM guest_links WHERE id = ?").bind(c.req.param("id")).first<{ id: string; book_id: string }>();
  const book = link && await mayManage(c, link.book_id);
  if (!link || !book) return c.json({ error: "Not found" }, 404);
  const n = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE guest_link_id = ?").bind(link.id).first<{ n: number }>())?.n ?? 0;
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE guest_links SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(now(), link.id),
    c.env.DB.prepare("DELETE FROM users WHERE guest_link_id = ?").bind(link.id), // sessions and everything the guest saved go with it
  ]);
  void logActivity(c, "guest.revoke", { type: "book", id: book.id, label: book.title }, `revoked a guest link${n ? ` and ended ${n} guest ${n === 1 ? "session" : "sessions"}` : ""}`);
  return c.json({ ok: true, ended: n });
});

/** End one guest's session: that device is out at once. */
guest.delete("/sessions/:id", async (c) => {
  const row = await c.env.DB.prepare(
    `SELECT u.id AS user_id, g.book_id FROM sessions s JOIN users u ON u.id = s.user_id JOIN guest_links g ON g.id = u.guest_link_id
      WHERE substr(s.token_hash, 1, 16) = ? AND u.guest_link_id IS NOT NULL`,
  ).bind(c.req.param("id")).first<{ user_id: string; book_id: string }>();
  const book = row && await mayManage(c, row.book_id);
  if (!row || !book) return c.json({ error: "Not found" }, 404);
  await c.env.DB.prepare("DELETE FROM users WHERE id = ? AND guest_link_id IS NOT NULL").bind(row.user_id).run();
  void logActivity(c, "guest.end", { type: "book", id: book.id, label: book.title }, "ended a guest session");
  return c.json({ ok: true });
});

// ---- admin: the switch, and every link and guest at a glance ----
/** Clear the list of every finished link at once. Active links are never touched. */
guest.post("/admin/clear-finished", async (c) => {
  await c.env.DB.prepare("DELETE FROM users WHERE guest_link_id IN (SELECT id FROM guest_links WHERE revoked_at IS NOT NULL OR expires_at <= ?)").bind(now()).run();
  const r = await c.env.DB.prepare("DELETE FROM guest_links WHERE revoked_at IS NOT NULL OR expires_at <= ?").bind(now()).run();
  void logActivity(c, "guest.clear", { type: "setting", id: FLAG, label: "Guest sharing" }, `cleared ${r.meta.changes} finished ${r.meta.changes === 1 ? "link" : "links"} from the list`);
  return c.json({ ok: true, removed: r.meta.changes });
});

guest.get("/admin", async (c) => {
  await sweep(c.env.DB);
  return c.json({ enabled: await enabled(c.env.DB), links: await linkRows(c, "1 = 1", []) });
});

guest.put("/admin", async (c) => {
  const b = await c.req.json<{ enabled?: boolean }>().catch(() => ({}) as any);
  if (typeof b.enabled !== "boolean") return c.json({ error: "Expected enabled: true or false" }, 400);
  await c.env.DB.prepare("INSERT INTO app_flags (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(FLAG, b.enabled ? "1" : "0", now()).run();
  // switching off ends every guest straight away (their sessions stop working at once anyway; this also removes what they saved)
  if (!b.enabled) await c.env.DB.prepare("DELETE FROM users WHERE guest_link_id IS NOT NULL").run();
  void logActivity(c, "guest.switch", { type: "setting", id: FLAG, label: "Guest sharing" }, b.enabled ? "turned on" : "turned off, all guests ended");
  return c.json({ ok: true });
});
