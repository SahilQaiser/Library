import { Hono } from "hono";
import type { AppEnv } from "../env";
import { hashPassword } from "../auth/password";
import { now, sha256Hex } from "../auth/session";
import { requireAdmin, requireReady } from "../auth/middleware";
import { MIN_PASSWORD } from "./auth";
import { labelOf, logActivity } from "../activity";
import { languageKey } from "../lang";
import { DEFAULT_QUOTA } from "./quota";

export const admin = new Hono<AppEnv>();
admin.use("*", requireReady, requireAdmin);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

admin.get("/users", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, email, name, role, premium, can_upload, research_search, disabled, must_change_password, created_at, quota_bytes,
            (SELECT COUNT(*) FROM books WHERE uploaded_by = users.id AND status = 'ready') AS uploads,
            (SELECT COALESCE(SUM(size_bytes), 0) FROM books WHERE uploaded_by = users.id AND status = 'ready') AS used_bytes,
            (SELECT note FROM quota_requests WHERE user_id = users.id AND status = 'open' ORDER BY created_at DESC LIMIT 1) AS quota_note,
            EXISTS (SELECT 1 FROM quota_requests WHERE user_id = users.id AND status = 'open') AS quota_request,
            -- the latest sign-in activity or reading progress (signed-out devices leave no trace, so this can be empty)
            NULLIF(MAX(COALESCE((SELECT MAX(last_seen_at) FROM sessions WHERE user_id = users.id), 0), COALESCE((SELECT MAX(updated_at) FROM progress WHERE user_id = users.id), 0)), 0) AS last_active
       FROM users WHERE guest_link_id IS NULL ORDER BY created_at`,
  ).all();
  return c.json({
    defaultQuota: DEFAULT_QUOTA,
    globalUploads: (await c.env.DB.prepare("SELECT value FROM app_flags WHERE key = 'uploads.global'").first<{ value: string }>())?.value === "1",
    users: results.map((u: any) => ({ ...u, quota_request: !!u.quota_request, premium: !!u.premium, can_upload: !!u.can_upload, research_search: !!u.research_search, disabled: !!u.disabled, must_change_password: !!u.must_change_password })),
  });
});

/** What one person is reading and has finished, and how much they read. Titles, progress and time only: never highlights, notes or the journal. */
admin.get("/users/:id/reading", async (c) => {
  const id = c.req.param("id");
  const who = await c.env.DB.prepare("SELECT id, email, name FROM users WHERE id = ?").bind(id).first<{ id: string; email: string; name: string | null }>();
  if (!who) return c.json({ error: "Not found" }, 404);
  // Looking at someone's reading is recorded on the Activity page. Once per admin and person every 10 minutes (the panel reloads often),
  // and never for looking at your own.
  const me = c.get("user");
  if (me.id !== id) {
    const recent = await c.env.DB.prepare("SELECT 1 FROM activity_log WHERE actor_id = ? AND action = 'user.view_reading' AND target_id = ? AND at > ?").bind(me.id, id, now() - 600).first();
    if (!recent) void logActivity(c, "user.view_reading", { type: "user", id, label: who.email });
  }
  const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const [books, time] = await Promise.all([
    c.env.DB.prepare(
      `SELECT b.id, b.title, b.authors, b.format, b.cover_v, CASE WHEN b.cover_key IS NULL THEN 0 ELSE 1 END AS has_cover, p.percent, p.updated_at, p.page, p.page_total, p.chapter, p.device
         FROM progress p JOIN books b ON b.id = p.book_id
        WHERE p.user_id = ? AND b.status = 'ready' AND p.percent > 0 ORDER BY p.updated_at DESC LIMIT 300`,
    ).bind(id).all<any>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(seconds), 0) AS total, COALESCE(SUM(CASE WHEN day >= ? THEN seconds ELSE 0 END), 0) AS last30,
              COUNT(DISTINCT CASE WHEN seconds >= 60 THEN day END) AS days FROM reading_time WHERE user_id = ?`,
    ).bind(since, id).first<{ total: number; last30: number; days: number }>(),
  ]);
  const shape = (r: any) => ({ id: r.id, title: r.title, authors: JSON.parse(r.authors || "[]") as string[], hasCover: !!r.has_cover, coverV: Number(r.cover_v ?? 0), percent: r.percent, at: r.updated_at, format: r.format as string, page: r.page ?? null, pageTotal: r.page_total ?? null, chapter: r.chapter ?? null, device: r.device ?? null });
  const rows = books.results.map(shape);
  return c.json({
    user: { id: who.id, email: who.email, name: who.name },
    stats: { totalSeconds: time?.total ?? 0, last30Seconds: time?.last30 ?? 0, readingDays: time?.days ?? 0 },
    reading: rows.filter((b) => b.percent < 0.98),
    finished: rows.filter((b) => b.percent >= 0.98),
  });
});

admin.post("/users", async (c) => {
  const b = await c.req.json<{ email?: string; name?: string; role?: string; tempPassword?: string }>().catch(() => ({}) as any);
  const email = String(b.email ?? "").trim().toLowerCase();
  const role = b.role === "admin" ? "admin" : "member";
  const temp = String(b.tempPassword ?? "");
  if (!EMAIL_RE.test(email)) return c.json({ error: "Invalid email" }, 400);
  if (temp.length < MIN_PASSWORD) return c.json({ error: `Temporary password must be at least ${MIN_PASSWORD} characters` }, 400);
  const exists = await c.env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(email).first();
  if (exists) return c.json({ error: "A user with this email already exists" }, 409);
  const id = crypto.randomUUID();
  const t = now();
  await c.env.DB.prepare(
    "INSERT INTO users (id, email, name, password_hash, role, must_change_password, created_at, updated_at) VALUES (?,?,?,?,?,1,?,?)",
  ).bind(id, email, b.name?.trim() || null, await hashPassword(temp), role, t, t).run();
  void logActivity(c, "user.create", { type: "user", id, label: email }, role);
  return c.json({ id }, 201);
});

admin.patch("/users/:id", async (c) => {
  const id = c.req.param("id");
  const me = c.get("user");
  const b = await c.req.json<{ name?: string; role?: string; disabled?: boolean; premium?: boolean; canUpload?: boolean; researchSearch?: boolean; quotaMb?: number | null; declineQuota?: boolean }>().catch(() => ({}) as any);
  if (id === me.id && (b.disabled || (b.role && b.role !== "admin"))) {
    return c.json({ error: "You cannot disable or demote yourself" }, 400);
  }
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (typeof b.name === "string") { sets.push("name = ?"); vals.push(b.name.trim() || null); }
  if (b.role === "admin" || b.role === "member") { sets.push("role = ?"); vals.push(b.role); }
  if (typeof b.disabled === "boolean") { sets.push("disabled = ?"); vals.push(b.disabled ? 1 : 0); }
  if (typeof b.canUpload === "boolean") { sets.push("can_upload = ?"); vals.push(b.canUpload ? 1 : 0); }
  if (typeof b.researchSearch === "boolean") { sets.push("research_search = ?"); vals.push(b.researchSearch ? 1 : 0); }
  if (typeof b.premium === "boolean") { sets.push("premium = ?"); vals.push(b.premium ? 1 : 0); }
  // storage limit in MB; null puts the person back on the default
  const quotaSet = b.quotaMb === null || (typeof b.quotaMb === "number" && Number.isFinite(b.quotaMb) && b.quotaMb >= 0 && b.quotaMb <= 1_000_000);
  if (quotaSet) { sets.push("quota_bytes = ?"); vals.push(b.quotaMb === null ? null : Math.round((b.quotaMb as number) * 1048576)); }
  if (b.declineQuota === true && !sets.length) {
    await c.env.DB.prepare("UPDATE quota_requests SET status = 'declined', resolved_at = ? WHERE user_id = ? AND status = 'open'").bind(now(), id).run();
    void logActivity(c, "user.update", { type: "user", id, label: await labelOf(c, "users", id) }, "storage request declined");
    return c.json({ ok: true });
  }
  if (!sets.length) return c.json({ error: "Nothing to update" }, 400);
  sets.push("updated_at = ?"); vals.push(now());
  const res = await c.env.DB.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id).run();
  if (!res.meta.changes) return c.json({ error: "Not found" }, 404);
  const what = [
    typeof b.name === "string" ? "name" : "", b.role === "admin" || b.role === "member" ? `role → ${b.role}` : "",
    typeof b.disabled === "boolean" ? (b.disabled ? "disabled" : "enabled") : "",
    typeof b.canUpload === "boolean" ? (b.canUpload ? "uploads allowed" : "uploads stopped") : "",
    typeof b.researchSearch === "boolean" ? (b.researchSearch ? "in-book search history saving on" : "in-book search history saving off") : "",
    typeof b.premium === "boolean" ? (b.premium ? "made premium" : "premium removed") : "",
    quotaSet ? (b.quotaMb === null ? "storage limit back to default" : `storage limit ${b.quotaMb} MB`) : "",
  ].filter(Boolean).join(", ");
  void logActivity(c, "user.update", { type: "user", id, label: await labelOf(c, "users", id) }, what);
  if (quotaSet) await c.env.DB.prepare("UPDATE quota_requests SET status = 'granted', resolved_at = ? WHERE user_id = ? AND status = 'open'").bind(now(), id).run();
  if (b.disabled) await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id).run();
  // premium lists can only be shared by premium members: losing premium un-shares them
  // (admins count as premium, so demoting one to a non-premium member un-shares them too)
  if (b.premium === false || b.role === "member")
    await c.env.DB.prepare(
      "UPDATE shelves SET is_public = 0, premium_only = 0 WHERE user_id = ? AND premium_only = 1 AND EXISTS (SELECT 1 FROM users WHERE id = ? AND premium = 0 AND role = 'member')",
    ).bind(id, id).run();
  return c.json({ ok: true });
});

admin.post("/users/:id/reset-password", async (c) => {
  const id = c.req.param("id");
  const b = await c.req.json<{ tempPassword?: string }>().catch(() => ({}) as any);
  const temp = String(b.tempPassword ?? "");
  if (temp.length < MIN_PASSWORD) return c.json({ error: `Temporary password must be at least ${MIN_PASSWORD} characters` }, 400);
  const res = await c.env.DB.prepare(
    "UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = ? WHERE id = ?",
  ).bind(await hashPassword(temp), now(), id).run();
  if (!res.meta.changes) return c.json({ error: "Not found" }, 404);
  await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id).run();
  void logActivity(c, "user.reset_password", { type: "user", id, label: await labelOf(c, "users", id) });
  return c.json({ ok: true });
});

// ---- approving uploads from non-admins ----
admin.get("/approvals", async (c) => {
  const [pending, library] = await Promise.all([
    c.env.DB.prepare(
      `SELECT b.id, b.title, b.authors, b.format, b.size_bytes, b.added_at, b.language, b.visibility, b.uploaded_by, b.cover_v, b.description, b.series_index,
              CASE WHEN b.cover_key IS NULL THEN 0 ELSE 1 END AS has_cover, u.name AS uploader_name, u.email AS uploader_email
         FROM books b LEFT JOIN users u ON u.id = b.uploaded_by WHERE b.status = 'ready' AND b.approved = 0 ORDER BY b.added_at ASC LIMIT 200`,
    ).all<any>(),
    c.env.DB.prepare("SELECT id, title, authors, series_index, approved FROM books WHERE status = 'ready'").all<any>(),
  ]);
  // books that look like another one: already in the library, or another upload waiting in this same list
  const waiting = new Set(pending.results.map((r) => r.id));
  const similar = new Map<string, { id: string; title: string; waiting: boolean }[]>();
  for (const g of findDuplicateGroups(library.results)) {
    for (const r of g) {
      if (!waiting.has(r.id)) continue;
      similar.set(r.id, g.filter((o: any) => o.id !== r.id).slice(0, 3).map((o: any) => ({ id: o.id, title: o.title, waiting: !o.approved })));
    }
  }
  return c.json({ books: pending.results.map((r) => ({
    id: r.id, title: r.title, authors: JSON.parse(r.authors || "[]") as string[], format: r.format, sizeBytes: r.size_bytes, addedAt: r.added_at,
    language: r.language, hasCover: !!r.has_cover, coverV: Number(r.cover_v ?? 0), uploader: r.uploader_name || r.uploader_email || "Someone", uploaderId: r.uploaded_by ?? null,
    visibility: r.visibility ?? "public", description: r.description ? String(r.description).slice(0, 600) : null, similar: similar.get(r.id) ?? [],
  })) });
});

/** Turn uploads down: each is removed, and the person who uploaded it is told why (the reason is optional). */
admin.post("/approvals/decline", async (c) => {
  const b = await c.req.json<{ bookIds?: unknown; reason?: unknown }>().catch(() => ({}) as any);
  const ids: string[] = Array.isArray(b.bookIds) ? [...new Set<string>(b.bookIds.map(String))].slice(0, 100) : [];
  if (!ids.length) return c.json({ error: "Choose some books" }, 400);
  const reason = String(b.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || null;
  const me = c.get("user");
  let declined = 0;
  for (const id of ids) {
    const row = await c.env.DB.prepare("SELECT r2_key, cover_key, uploaded_by, title FROM books WHERE id = ? AND status = 'ready' AND approved = 0").bind(id).first<{ r2_key: string; cover_key: string | null; uploaded_by: string | null; title: string }>();
    if (!row) continue; // already answered by someone else
    await c.env.DB.prepare("DELETE FROM books WHERE id = ?").bind(id).run(); // row first, like any delete: a stray file is better than a book with no file
    try { await c.env.BUCKET.delete([row.r2_key, ...(row.cover_key ? [row.cover_key] : [])]); } catch (e) { console.error("R2 delete failed", e); }
    if (row.uploaded_by && row.uploaded_by !== me.id) {
      await c.env.DB.prepare("INSERT INTO notices (id, user_id, kind, title, body, link, created_at) VALUES (?,?,?,?,?,?,?)").bind(crypto.randomUUID(), row.uploaded_by, "upload_declined", row.title.slice(0, 200), reason, null, now()).run();
    }
    declined++;
    void logActivity(c, "book.delete", { type: "book", id: null, label: row.title }, reason ? `declined: ${reason}` : "declined");
  }
  return c.json({ declined });
});

admin.get("/approvals/count", async (c) => {
  const r = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM books WHERE status = 'ready' AND approved = 0").first<{ n: number }>();
  return c.json({ count: r?.n ?? 0 });
});

/** Publish uploads so everyone who may see them can. */
admin.post("/approvals/approve", async (c) => {
  const b = await c.req.json<{ bookIds?: unknown }>().catch(() => ({}) as any);
  const ids: string[] = Array.isArray(b.bookIds) ? [...new Set<string>(b.bookIds.map(String))].slice(0, 200) : [];
  if (!ids.length) return c.json({ error: "Choose some books" }, 400);
  let approved = 0;
  const me = c.get("user");
  for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50);
    const mark = part.map(() => "?").join(",");
    // who to tell: the people whose uploads these are (not an admin approving their own)
    const { results: who } = await c.env.DB.prepare(`SELECT id, title, uploaded_by FROM books WHERE status = 'ready' AND approved = 0 AND id IN (${mark})`).bind(...part).all<{ id: string; title: string; uploaded_by: string | null }>();
    const r = await c.env.DB.prepare(`UPDATE books SET approved = 1, updated_at = ? WHERE status = 'ready' AND approved = 0 AND id IN (${mark})`).bind(now(), ...part).run();
    approved += r.meta.changes ?? 0;
    const tell = who.filter((w) => w.uploaded_by && w.uploaded_by !== me.id);
    if (tell.length) await c.env.DB.batch(tell.map((w) => c.env.DB.prepare("INSERT INTO notices (id, user_id, kind, title, body, link, created_at) VALUES (?,?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), w.uploaded_by, "upload_approved", w.title.slice(0, 200), null, `/book/${w.id}`, now())));
  }
  if (approved) void logActivity(c, "book.approve", { type: "books", id: null, label: `${approved} book${approved === 1 ? "" : "s"}` });
  return c.json({ approved });
});

// ---- invite links ----
admin.get("/invites", async (c) => {
  const t = now();
  const { results } = await c.env.DB.prepare(
    `SELECT i.id, i.note, i.role, i.premium, i.can_upload, i.created_at, i.expires_at, i.used_at, u.email AS used_by_email, u.name AS used_by_name
       FROM invites i LEFT JOIN users u ON u.id = i.used_by WHERE i.used_at IS NOT NULL OR i.expires_at > ? ORDER BY i.created_at DESC LIMIT 100`,
  ).bind(t - 30 * 24 * 3600).all<any>();
  return c.json({ invites: results.map((r) => ({
    id: r.id, note: r.note, role: r.role, premium: !!r.premium, canUpload: !!r.can_upload, createdAt: r.created_at, expiresAt: r.expires_at,
    status: r.used_at ? "used" : r.expires_at <= t ? "expired" : "open", usedAt: r.used_at, usedBy: r.used_by_name || r.used_by_email || null,
  })) });
});

admin.post("/invites", async (c) => {
  const b = await c.req.json<{ note?: string; role?: string; premium?: boolean; canUpload?: boolean; days?: number }>().catch(() => ({}) as any);
  const days = Math.min(Math.max(Math.floor(Number(b.days)) || 7, 1), 30);
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const id = crypto.randomUUID(), t = now();
  const note = String(b.note ?? "").trim().slice(0, 100) || null;
  await c.env.DB.prepare("INSERT INTO invites (id, token_hash, note, role, premium, can_upload, created_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .bind(id, await sha256Hex(token), note, b.role === "admin" ? "admin" : "member", b.premium ? 1 : 0, b.canUpload ? 1 : 0, c.get("user").id, t, t + days * 24 * 3600).run();
  void logActivity(c, "user.invite", { type: "user", id: null, label: note ?? "an invite link" }, `${b.role === "admin" ? "admin" : "member"}, ${days} day${days === 1 ? "" : "s"}`);
  return c.json({ id, token, expiresAt: t + days * 24 * 3600 }, 201); // the link can't be shown again: only its hash is kept
});

admin.delete("/invites/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM invites WHERE id = ? AND used_at IS NULL").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

// ---- member insights: counts per person (how much they use the app and which features), never the content of what they wrote ----
admin.get("/members", async (c) => {
  const me = c.get("user");
  // looking at everyone's habits is recorded, once per admin every 10 minutes
  const recent = await c.env.DB.prepare("SELECT 1 FROM activity_log WHERE actor_id = ? AND action = 'members.view' AND at > ?").bind(me.id, now() - 600).first();
  if (!recent) void logActivity(c, "members.view");
  const t = now();
  const day = (n: number) => new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);
  const counts = async (sql: string) => new Map((await c.env.DB.prepare(sql).all<{ user_id: string; n: number }>()).results.map((r) => [r.user_id, r.n]));
  const [users, time, started, sess, high, jour, mark, lists, rate, reqs, ups, goals, smart, fb] = await Promise.all([
    c.env.DB.prepare("SELECT id, email, name, role, disabled, created_at FROM users WHERE guest_link_id IS NULL ORDER BY created_at").all<any>(),
    c.env.DB.prepare(
      `SELECT user_id, COALESCE(SUM(seconds), 0) AS total, COALESCE(SUM(CASE WHEN day >= ? THEN seconds ELSE 0 END), 0) AS t7, COALESCE(SUM(CASE WHEN day >= ? THEN seconds ELSE 0 END), 0) AS t30,
              COUNT(DISTINCT CASE WHEN day >= ? AND seconds >= 60 THEN day END) AS d30, MAX(day) AS last_day FROM reading_time GROUP BY user_id`,
    ).bind(day(7), day(30), day(30)).all<any>(),
    c.env.DB.prepare(
      `SELECT p.user_id, COUNT(*) AS started, SUM(CASE WHEN p.percent >= 0.98 THEN 1 ELSE 0 END) AS finished, MAX(p.updated_at) AS last,
              SUM(CASE WHEN b.format = 'pdf' THEN 1 ELSE 0 END) AS pdfs
         FROM progress p JOIN books b ON b.id = p.book_id WHERE p.percent > 0.02 GROUP BY p.user_id`,
    ).all<any>(),
    c.env.DB.prepare("SELECT user_id, COUNT(*) AS n, MAX(last_seen_at) AS last, SUM(CASE WHEN user_agent LIKE '%Mobile%' OR user_agent LIKE '%Android%' OR user_agent LIKE '%iPhone%' THEN 1 ELSE 0 END) AS phones FROM sessions WHERE expires_at > ? GROUP BY user_id").bind(t).all<any>(),
    c.env.DB.prepare("SELECT user_id, COUNT(*) AS n, SUM(CASE WHEN note IS NOT NULL AND TRIM(note) != '' THEN 1 ELSE 0 END) AS notes FROM highlights GROUP BY user_id").all<any>(),
    counts("SELECT user_id, COUNT(*) AS n FROM journal_entries GROUP BY user_id"),
    counts("SELECT user_id, COUNT(*) AS n FROM bookmarks GROUP BY user_id"),
    counts("SELECT user_id, COUNT(*) AS n FROM shelves GROUP BY user_id"),
    counts("SELECT user_id, COUNT(*) AS n FROM ratings GROUP BY user_id"),
    counts("SELECT user_id, COUNT(*) AS n FROM book_requests GROUP BY user_id"),
    counts("SELECT uploaded_by AS user_id, COUNT(*) AS n FROM books WHERE status = 'ready' AND uploaded_by IS NOT NULL GROUP BY uploaded_by"),
    counts("SELECT user_id, COUNT(*) AS n FROM reading_goals GROUP BY user_id"),
    counts("SELECT user_id, COUNT(*) AS n FROM smart_collections GROUP BY user_id"),
    c.env.DB.prepare("SELECT f.id, f.question, f.answer, f.created_at, f.status, f.admin_note, u.name, u.email FROM member_feedback f JOIN users u ON u.id = f.user_id ORDER BY f.created_at DESC LIMIT 300").all<any>().catch(() => ({ results: [] as any[] })), // before the migration exists
  ]);
  // the last 12 weeks, newest last: each week is 7 days ending today minus 7 x its distance back. Group totals only.
  const WEEKS = 12, DAY = 86400_000, today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const weekStart = (i: number) => new Date(today.getTime() - ((i + 1) * 7 - 1) * DAY); // i = 0 is the latest week
  const firstDay = weekStart(WEEKS - 1).toISOString().slice(0, 10);
  const startSec = Math.floor(weekStart(WEEKS - 1).getTime() / 1000);
  const [daily, finishedRows] = await Promise.all([
    c.env.DB.prepare("SELECT user_id, day, SUM(seconds) AS s FROM reading_time WHERE day >= ? GROUP BY user_id, day").bind(firstDay).all<{ user_id: string; day: string; s: number }>(),
    c.env.DB.prepare("SELECT updated_at FROM progress WHERE percent >= 0.98 AND locator != '' AND updated_at >= ?").bind(startSec).all<{ updated_at: number }>(),
  ]);
  const weekOfDay = (d: string) => { const n = Math.floor((today.getTime() - new Date(`${d}T00:00:00Z`).getTime()) / DAY); return n < 0 ? -1 : Math.floor(n / 7); }; // 0 = latest week
  const weekOfSec = (t: number) => { const n = Math.floor((today.getTime() + DAY - t * 1000) / DAY); return n < 0 ? -1 : Math.floor(n / 7); };
  const weeks = Array.from({ length: WEEKS }, (_, i) => ({ start: weekStart(i).toISOString().slice(0, 10), seconds: 0, readers: 0, finished: 0, joined: 0, who: new Map<string, number>() }));
  for (const r of daily.results) { const w = weekOfDay(r.day); if (w >= 0 && w < WEEKS) { weeks[w]!.seconds += r.s; weeks[w]!.who.set(r.user_id, (weeks[w]!.who.get(r.user_id) ?? 0) + r.s); } }
  for (const r of finishedRows.results) { const w = weekOfSec(r.updated_at); if (w >= 0 && w < WEEKS) weeks[w]!.finished++; }
  for (const u of users.results as any[]) { const w = weekOfSec(u.created_at); if (w >= 0 && w < WEEKS) weeks[w]!.joined++; }
  const trend = weeks.map((w) => ({ start: w.start, seconds: w.seconds, readers: [...w.who.values()].filter((s) => s >= 60).length, finished: w.finished, joined: w.joined })).reverse(); // oldest first

  const by = <T extends { user_id: string }>(rows: T[]) => new Map(rows.map((r) => [r.user_id, r]));
  const T = by(time.results), S = by(started.results), N = by(sess.results), H = by(high.results);
  return c.json({
    trend,
    members: users.results.map((u: any) => {
      const tm = T.get(u.id), st = S.get(u.id), se = N.get(u.id), hi = H.get(u.id);
      const last = Math.max(se?.last ?? 0, st?.last ?? 0) || null;
      return {
        id: u.id, name: u.name?.trim() || null, email: u.email, role: u.role, disabled: !!u.disabled, joinedAt: u.created_at, lastActive: last,
        seconds7: tm?.t7 ?? 0, seconds30: tm?.t30 ?? 0, secondsTotal: tm?.total ?? 0, readDays30: tm?.d30 ?? 0,
        started: st?.started ?? 0, finished: st?.finished ?? 0, pdfs: st?.pdfs ?? 0,
        devices: se?.n ?? 0, phones: se?.phones ?? 0,
        highlights: hi?.n ?? 0, notes: hi?.notes ?? 0, journal: jour.get(u.id) ?? 0, bookmarks: mark.get(u.id) ?? 0, lists: lists.get(u.id) ?? 0,
        ratings: rate.get(u.id) ?? 0, requests: reqs.get(u.id) ?? 0, uploads: ups.get(u.id) ?? 0, goals: goals.get(u.id) ?? 0, smart: smart.get(u.id) ?? 0,
      };
    }),
    feedback: fb.results.map((r: any) => ({ id: r.id, question: r.question, answer: r.answer, at: r.created_at, status: r.status ?? "new", note: r.admin_note ?? null, who: r.name?.trim() || r.email })),
  });
});

// What to do with an answer: mark it, add a private note, or delete it.
const FB_STATUS = ["new", "planned", "done", "archived"];
admin.patch("/feedback/:id", async (c) => {
  const b = await c.req.json<{ status?: unknown; note?: unknown }>().catch(() => ({}) as any);
  const sets: string[] = [], vals: unknown[] = [];
  if (b.status !== undefined) { if (!FB_STATUS.includes(String(b.status))) return c.json({ error: "Unknown status" }, 400); sets.push("status = ?"); vals.push(b.status); }
  if (b.note !== undefined) { sets.push("admin_note = ?"); vals.push(String(b.note ?? "").trim().slice(0, 500) || null); }
  if (!sets.length) return c.json({ error: "Nothing to change" }, 400);
  const r = await c.env.DB.prepare(`UPDATE member_feedback SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, c.req.param("id")).run();
  if (!r.meta.changes) return c.json({ error: "Not found" }, 404);
  return c.json({ ok: true });
});

admin.delete("/feedback/:id", async (c) => {
  const row = await c.env.DB.prepare("SELECT u.name, u.email FROM member_feedback f JOIN users u ON u.id = f.user_id WHERE f.id = ?").bind(c.req.param("id")).first<{ name: string | null; email: string }>();
  if (!row) return c.json({ error: "Not found" }, 404);
  await c.env.DB.prepare("DELETE FROM member_feedback WHERE id = ?").bind(c.req.param("id")).run();
  void logActivity(c, "feedback.delete", undefined, `an answer from ${row.name?.trim() || row.email}`);
  return c.json({ ok: true });
});

// ---- what people read: counts only, never who read what ----
admin.get("/popular", async (c) => {
  const days = c.req.query("days") === "all" ? 0 : Math.min(Math.max(Math.floor(Number(c.req.query("days"))) || 30, 1), 365);
  const since = days ? new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10) : "0000-00-00";
  const by = c.req.query("by") === "time" ? "time" : c.req.query("by") === "finished" ? "finished" : "readers"; // how "Most read" is ranked
  const { results: read } = await c.env.DB.prepare(
    `SELECT b.id, b.title, b.authors, b.cover_v, CASE WHEN b.cover_key IS NULL THEN 0 ELSE 1 END AS has_cover, COUNT(DISTINCT r.user_id) AS readers, SUM(r.seconds) AS seconds,
            (SELECT COUNT(*) FROM progress p WHERE p.book_id = b.id AND p.percent >= 0.98) AS finished
       FROM reading_time r JOIN books b ON b.id = r.book_id WHERE b.status = 'ready' AND r.day >= ? GROUP BY b.id
      ORDER BY ${by === "time" ? "seconds DESC, readers DESC" : by === "finished" ? "finished DESC, readers DESC, seconds DESC" : "readers DESC, seconds DESC"} LIMIT 25`,
  ).bind(since).all<any>();
  // "Never opened" can be limited to books added at least `age` days ago (a new book hasn't had a fair chance yet)
  const age = Math.min(Math.max(Math.floor(Number(c.req.query("age"))) || 0, 0), 3650);
  const olderSql = age ? " AND b.added_at <= ?" : "";
  const olderBind = age ? [Math.floor(Date.now() / 1000) - age * 86400] : [];
  const { results: never } = await c.env.DB.prepare(
    `SELECT b.id, b.title, b.authors, b.added_at, b.format, b.size_bytes, b.cover_v, CASE WHEN b.cover_key IS NULL THEN 0 ELSE 1 END AS has_cover,
            (SELECT COALESCE(NULLIF(u.name, ''), u.email) FROM users u WHERE u.id = b.uploaded_by) AS uploader
       FROM books b
      WHERE b.status = 'ready' AND NOT EXISTS (SELECT 1 FROM progress p WHERE p.book_id = b.id) AND NOT EXISTS (SELECT 1 FROM reading_time r WHERE r.book_id = b.id)${olderSql}
      ORDER BY b.added_at ASC LIMIT 100`,
  ).bind(...olderBind).all<any>();
  const totals = await c.env.DB.prepare(
    `SELECT COUNT(DISTINCT user_id) AS readers, COALESCE(SUM(seconds), 0) AS seconds, COALESCE(SUM(pages), 0) AS pages FROM reading_time WHERE day >= ?`,
  ).bind(since).first<any>();
  const finished = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM progress p JOIN books b ON b.id = p.book_id WHERE b.status = 'ready' AND p.percent >= 0.98 AND p.updated_at >= ?")
    .bind(days ? Math.floor(Date.now() / 1000) - days * 86400 : 0).first<{ n: number }>();
  // the lists above are capped (25 and 100): say how many there really are, and how many people could have read
  const readBooks = (await c.env.DB.prepare("SELECT COUNT(DISTINCT r.book_id) AS n FROM reading_time r JOIN books b ON b.id = r.book_id WHERE b.status = 'ready' AND r.day >= ?").bind(since).first<{ n: number }>())?.n ?? 0;
  const unopenedSql = `SELECT COUNT(*) AS n FROM books b WHERE b.status = 'ready' AND NOT EXISTS (SELECT 1 FROM progress p WHERE p.book_id = b.id) AND NOT EXISTS (SELECT 1 FROM reading_time r WHERE r.book_id = b.id)`;
  const unopenedAll = (await c.env.DB.prepare(unopenedSql).first<{ n: number }>())?.n ?? 0;
  const unopenedMatch = age ? (await c.env.DB.prepare(unopenedSql + olderSql).bind(...olderBind).first<{ n: number }>())?.n ?? 0 : unopenedAll;
  const members = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE disabled = 0").first<{ n: number }>())?.n ?? 0;
  // the same totals for the period just before this one, to compare with ("all time" has nothing before it)
  let prev: { readers: number; seconds: number; pages: number; finished: number } | null = null;
  if (days) {
    const before = new Date(Date.now() - 2 * days * 86400_000).toISOString().slice(0, 10);
    const t = await c.env.DB.prepare(`SELECT COUNT(DISTINCT user_id) AS readers, COALESCE(SUM(seconds), 0) AS seconds, COALESCE(SUM(pages), 0) AS pages FROM reading_time WHERE day >= ? AND day < ?`).bind(before, since).first<any>();
    const f = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM progress p JOIN books b ON b.id = p.book_id WHERE b.status = 'ready' AND p.percent >= 0.98 AND p.updated_at >= ? AND p.updated_at < ?")
      .bind(Math.floor(Date.now() / 1000) - 2 * days * 86400, Math.floor(Date.now() / 1000) - days * 86400).first<{ n: number }>();
    prev = { readers: t?.readers ?? 0, seconds: t?.seconds ?? 0, pages: t?.pages ?? 0, finished: f?.n ?? 0 };
  }
  // books that several people started and few finished: counts only
  const { results: dropped } = await c.env.DB.prepare(
    `SELECT b.id, b.title, b.authors, b.cover_v, CASE WHEN b.cover_key IS NULL THEN 0 ELSE 1 END AS has_cover, COUNT(*) AS started, SUM(CASE WHEN p.percent >= 0.98 THEN 1 ELSE 0 END) AS finished, AVG(p.percent) AS avg
       FROM progress p JOIN books b ON b.id = p.book_id WHERE b.status = 'ready' AND p.percent > 0.02
      GROUP BY b.id HAVING started >= 2 AND finished * 4 < started ORDER BY started DESC, avg ASC LIMIT 10`,
  ).all<any>();
  const shape = (r: any) => ({ id: r.id, title: r.title, authors: JSON.parse(r.authors || "[]") as string[], hasCover: !!r.has_cover, coverV: Number(r.cover_v ?? 0) });
  return c.json({
    members, readBooks, unopenedAll, unopenedMatch, prev,
    dropped: dropped.map((r) => ({ ...shape(r), started: r.started, finished: r.finished, avgPercent: r.avg })),
    days: days || null, readers: totals?.readers ?? 0, seconds: totals?.seconds ?? 0, pages: totals?.pages ?? 0, finished: finished?.n ?? 0,
    popular: read.map((r) => ({ ...shape(r), readers: r.readers, seconds: r.seconds, finished: r.finished })),
    unopened: never.map((r) => ({ ...shape(r), addedAt: r.added_at, format: r.format, sizeBytes: r.size_bytes, uploader: r.uploader || null })),
  });
});

// ---- activity log: what people changed, and who signed in ----
const PAGE = 50;
const GROUPS = ["book", "user", "author", "category", "bundle", "request", "storage"];

admin.get("/activity", async (c) => {
  const group = c.req.query("group") ?? "", actor = c.req.query("actor") ?? "", cur = (c.req.query("before") ?? "").split(":");
  const where: string[] = [], args: unknown[] = [];
  if (GROUPS.includes(group)) { where.push("action LIKE ?"); args.push(`${group}.%`); }
  if (actor) { where.push("actor_id = ?"); args.push(actor); }
  const target = c.req.query("target") ?? "";
  if (target) { where.push("target_id = ?"); args.push(target); } // everything that happened to one book, user, ...
  const term = (c.req.query("q") ?? "").trim().slice(0, 100);
  if (term) { // words in the thing's name, the details, or who did it ("%" and "_" are searched for literally)
    const like = `%${term.replace(/[\\%_]/g, (m) => "\\" + m)}%`;
    where.push("(target_label LIKE ? ESCAPE '\\' OR detail LIKE ? ESCAPE '\\' OR actor_name LIKE ? ESCAPE '\\')"); args.push(like, like, like);
  }
  if (cur.length >= 2 && Number.isFinite(Number(cur[0]))) { where.push("(at < ? OR (at = ? AND id < ?))"); args.push(Number(cur[0]), Number(cur[0]), cur.slice(1).join(":")); }
  const { results } = await c.env.DB.prepare(
    `SELECT id, at, actor_id, actor_name, action, target_type, target_id, target_label, detail FROM activity_log
      ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY at DESC, id DESC LIMIT ?`,
  ).bind(...args, PAGE + 1).all<any>();
  const page = results.slice(0, PAGE);
  const last = page[page.length - 1];
  const people = (await c.env.DB.prepare("SELECT actor_id AS id, MAX(actor_name) AS name FROM activity_log WHERE actor_id IS NOT NULL GROUP BY actor_id ORDER BY name").all<{ id: string; name: string }>()).results;
  return c.json({
    entries: page.map((r) => ({
      id: r.id, at: r.at, actorId: r.actor_id, actor: r.actor_name, action: r.action,
      targetType: r.target_type, targetId: r.target_id, target: r.target_label, detail: r.detail,
    })),
    next: results.length > PAGE && last ? `${last.at}:${last.id}` : null,
    people,
  });
});

admin.get("/signins", async (c) => {
  const cur = (c.req.query("before") ?? "").split(":");
  const where: string[] = [], args: unknown[] = [];
  if (c.req.query("kind") === "failed") where.push("e.kind = 'failed'");
  if (cur.length >= 2 && Number.isFinite(Number(cur[0]))) { where.push("(e.created_at < ? OR (e.created_at = ? AND e.id < ?))"); args.push(Number(cur[0]), Number(cur[0]), cur.slice(1).join(":")); }
  const { results } = await c.env.DB.prepare(
    `SELECT e.id, e.kind, e.user_agent, e.country, e.city, e.created_at, u.email, u.name FROM security_events e JOIN users u ON u.id = e.user_id
      ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY e.created_at DESC, e.id DESC LIMIT ?`,
  ).bind(...args, PAGE + 1).all<any>();
  const page = results.slice(0, PAGE);
  const last = page[page.length - 1];
  const failed24 = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM security_events WHERE kind = 'failed' AND created_at > ?").bind(now() - 86400).first<{ n: number }>())?.n ?? 0;
  return c.json({
    failed24,
    entries: page.map((r) => ({ id: r.id, kind: r.kind, userAgent: r.user_agent, country: r.country, city: r.city, at: r.created_at, who: r.name || r.email, email: r.email })),
    next: results.length > PAGE && last ? `${last.created_at}:${last.id}` : null,
  });
});

// ---- duplicate finder: the same book uploaded twice as different files (identical files are already refused) ----
const plain = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
const titleKey = (t: string) => plain(t).replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/^(the|a|an) /, "");
const authorKey = (a: string) => { const [head = ""] = a.includes(",") ? a.split(",") : [a]; const w = plain(head).replace(/[^a-z0-9]+/g, " ").trim().split(" "); return w[w.length - 1] ?? ""; }; // surname: "J. R. R. Tolkien" ~ "Tolkien, J.R.R."

/** Groups of books that look like the same book: same title, overlapping author, never different volumes of a series. */
function findDuplicateGroups(results: any[]): any[][] {
  const byTitle = new Map<string, any[]>();
  for (const r of results) {
    const k = titleKey(r.title);
    if (k) byTitle.set(k, [...(byTitle.get(k) ?? []), { ...r, who: new Set((JSON.parse(r.authors || "[]") as string[]).map(authorKey).filter(Boolean)) }]);
  }
  const groups: any[] = [];
  for (const list of byTitle.values()) {
    if (list.length < 2) continue;
    // same title counts as the same book when authors overlap (or one side has none) and they aren't different volumes of a series
    const same = (a: any, b: any) =>
      (!a.who.size || !b.who.size || [...a.who].some((w) => b.who.has(w))) &&
      !(a.series_index != null && b.series_index != null && a.series_index !== b.series_index);
    const parent = list.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (same(list[i], list[j])) parent[find(i)] = find(j);
    const comps = new Map<number, any[]>();
    list.forEach((r, i) => comps.set(find(i), [...(comps.get(find(i)) ?? []), r]));
    for (const g of comps.values()) if (g.length > 1) groups.push(g);
  }
  return groups;
}

admin.get("/duplicates", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT b.id, b.title, b.authors, b.series, b.series_index, b.format, b.size_bytes, b.added_at, b.visibility,
            CASE WHEN b.cover_key IS NULL THEN 0 ELSE 1 END AS has_cover, u.name AS uploader,
            (SELECT COUNT(*) FROM progress p WHERE p.book_id = b.id) AS readers,
            -- what deleting this copy would take with it
            (SELECT COUNT(*) FROM highlights h WHERE h.book_id = b.id) AS highlights,
            (SELECT COUNT(*) FROM bookmarks k WHERE k.book_id = b.id) AS bookmarks,
            (SELECT COUNT(*) FROM shelf_books sb WHERE sb.book_id = b.id) AS lists,
            (SELECT COUNT(*) FROM journal_entries j WHERE j.book_id = b.id) AS journal
       FROM books b LEFT JOIN users u ON u.id = b.uploaded_by WHERE b.status = 'ready'`,
  ).all<any>();
  const groups = findDuplicateGroups(results);
  return c.json({
    groups: groups
      .map((g) => g.sort((a: any, b: any) => a.added_at - b.added_at).map((r: any) => ({
        id: r.id, title: r.title, authors: JSON.parse(r.authors || "[]") as string[], series: r.series, seriesIndex: r.series_index,
        format: r.format, sizeBytes: r.size_bytes, addedAt: r.added_at, visibility: r.visibility, hasCover: !!r.has_cover,
        uploader: r.uploader?.trim() || null, readers: r.readers, highlights: r.highlights, bookmarks: r.bookmarks, lists: r.lists, journal: r.journal,
      })))
      .sort((a: any, b: any) => a[0].title.localeCompare(b[0].title)),
  });
});

// ---- library health: books that are missing something, with the counts in one place ----
const LOOKS_LIKE_FILENAME = /_|\.(epub|pdf|mobi|azw3?|txt)$/i;

admin.get("/health", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT b.id, b.title, b.authors, b.language, b.description, b.series, b.series_index, b.format, b.added_at, b.visibility,
            CASE WHEN b.cover_key IS NULL THEN 0 ELSE 1 END AS has_cover,
            (SELECT COUNT(*) FROM book_categories bc WHERE bc.book_id = b.id) AS cats
       FROM books b WHERE b.status = 'ready'`,
  ).all<any>();
  const pending = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM books WHERE status = 'pending' AND updated_at < ?").bind(now() - 3600).first<{ n: number }>())?.n ?? 0;
  const row = (r: any) => ({ id: r.id, title: r.title, authors: JSON.parse(r.authors || "[]") as string[], format: r.format, language: r.language, series: r.series });
  const defs: { id: string; title: string; hint: string; fix?: string; test: (r: any) => boolean }[] = [
    { id: "no-cover", title: "No cover", hint: "These show a plain title card. Open the book and use Edit details to add a cover.", test: (r) => !r.has_cover },
    { id: "no-author", title: "No author", hint: "Without an author, search and duplicate checks have less to go on.", fix: "authors", test: (r) => !JSON.parse(r.authors || "[]").length },
    { id: "no-language", title: "No language", hint: "Books with no language can't be found under Languages, and right-to-left books turn pages the wrong way.", fix: "language", test: (r) => !(r.language ?? "").trim() },
    { id: "odd-language", title: "Language not recognised", hint: "The language is written in a way the library doesn't know (a typo, perhaps), so it shows as its own entry under Languages.", fix: "language", test: (r) => !!(r.language ?? "").trim() && (languageKey(r.language) ?? "").startsWith("x:") },
    { id: "uncategorized", title: "Not in any category", hint: "These only appear under Uncategorized.", fix: "category", test: (r) => !r.cats },
    { id: "series-no-number", title: "In a series, but no volume number", hint: "Volumes without numbers can't be put in order.", test: (r) => !!(r.series ?? "").trim() && r.series_index == null },
    { id: "filename-title", title: "Title looks like a file name", hint: "Titles with underscores or a file ending usually came from the file's name, not the book.", test: (r) => LOOKS_LIKE_FILENAME.test(r.title) },
    { id: "no-description", title: "No description", hint: "Optional, but it helps people choose.", test: (r) => !(r.description ?? "").trim() },
  ];
  const checks = defs.map((d) => {
    const hits = results.filter(d.test);
    return { id: d.id, title: d.title, hint: d.hint, fix: d.fix ?? null, count: hits.length, books: hits.slice(0, 200).map(row) };
  });
  const duplicates = findDuplicateGroups(results.map((r) => ({ ...r, who: undefined }))).length;
  // how many different books have at least one problem that matters (a missing cover or description is only nice to have)
  const NICE = new Set(["no-cover", "no-description"]);
  const needAttention = results.filter((r) => defs.some((d) => !NICE.has(d.id) && d.test(r))).length;
  return c.json({ total: results.length, checks, duplicates, pending, needAttention });
});

// ---- storage usage (admin dashboard) ----
const GB = 1024 ** 3, MB = 1024 ** 2;
let storageCache: { at: number; data: unknown } | null = null; // R2 listing is metered, so reuse a recent answer
const CACHE_MS = 60_000;

admin.get("/storage", async (c) => {
  if (!c.req.query("refresh") && storageCache && Date.now() - storageCache.at < CACHE_MS) return c.json(storageCache.data);

  // Real usage, straight from the bucket: everything stored, split by kind.
  const parts = { books: { bytes: 0, count: 0 }, covers: { bytes: 0, count: 0 }, other: { bytes: 0, count: 0 } };
  let cursor: string | undefined;
  for (let page = 0; page < 100; page++) { // 100 x 1000 objects is far beyond a personal library
    const res = await c.env.BUCKET.list({ cursor, limit: 1000 });
    for (const o of res.objects) {
      const kind = o.key.startsWith("books/") ? "books" : o.key.startsWith("covers/") ? "covers" : "other";
      parts[kind].bytes += o.size; parts[kind].count += 1;
    }
    if (!res.truncated) break;
    cursor = res.cursor;
  }
  const used = parts.books.bytes + parts.covers.bytes + parts.other.bytes;

  const dbProbe = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM books").run<{ n: number }>();
  const dbBytes = typeof (dbProbe.meta as any)?.size_after === "number" ? ((dbProbe.meta as any).size_after as number) : null;

  const lib = await c.env.DB.prepare(
    "SELECT SUM(status = 'ready') AS ready, SUM(status = 'pending') AS pending FROM books",
  ).first<{ ready: number | null; pending: number | null }>();

  const { results } = await c.env.DB.prepare(
    `SELECT b.uploaded_by AS id, u.name, u.email, COUNT(*) AS books, COALESCE(SUM(b.size_bytes), 0) AS bytes
       FROM books b LEFT JOIN users u ON u.id = b.uploaded_by
      WHERE b.status = 'ready' GROUP BY b.uploaded_by ORDER BY bytes DESC`,
  ).all<{ id: string | null; name: string | null; email: string | null; books: number; bytes: number }>();

  // where the space went, and what could be freed
  const { results: biggest } = await c.env.DB.prepare(
    `SELECT b.id, b.title, b.authors, b.format, b.size_bytes, (SELECT COUNT(*) FROM progress p WHERE p.book_id = b.id) AS readers
       FROM books b WHERE b.status = 'ready' ORDER BY b.size_bytes DESC LIMIT 10`,
  ).all<any>();
  const { results: all } = await c.env.DB.prepare(
    `SELECT b.id, b.title, b.authors, b.series_index, b.format, b.size_bytes, b.added_at, (SELECT COUNT(*) FROM progress p WHERE p.book_id = b.id) AS readers
       FROM books b WHERE b.status = 'ready'`,
  ).all<any>();
  let dupBytes = 0;
  const dupGroups = findDuplicateGroups(all.map((r) => ({ ...r, who: undefined })));
  for (const g of dupGroups) { // keeping the copy people already read, then EPUB, then the oldest (the same rule the Duplicates page suggests)
    const keep = [...g].sort((a: any, b: any) => b.readers - a.readers || (a.format === "epub" ? 0 : 1) - (b.format === "epub" ? 0 : 1) || a.added_at - b.added_at)[0];
    dupBytes += g.reduce((n: number, x: any) => n + x.size_bytes, 0) - keep.size_bytes;
  }
  const stale = await c.env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(size_bytes), 0) AS bytes FROM books WHERE status = 'pending' AND updated_at < ?").bind(now() - 3600).first<{ n: number; bytes: number }>();

  const r2Quota = Math.max(Number(c.env.R2_QUOTA_GB) || 10, 0.001) * GB;
  const d1Quota = Math.max(Number(c.env.D1_QUOTA_MB) || 500, 0.001) * MB;
  const data = {
    generatedAt: Date.now(),
    files: { used, quota: r2Quota, objects: parts.books.count + parts.covers.count + parts.other.count, ...parts },
    database: { used: dbBytes, quota: d1Quota },
    library: { books: lib?.ready ?? 0, pending: lib?.pending ?? 0 },
    largest: biggest.map((r) => ({ id: r.id, title: r.title, authors: JSON.parse(r.authors || "[]") as string[], format: r.format, sizeBytes: r.size_bytes, readers: r.readers })),
    savings: { duplicateGroups: dupGroups.length, duplicateBytes: dupBytes, staleUploads: stale?.n ?? 0, staleBytes: stale?.bytes ?? 0 },
    uploaders: results.map((r) => ({
      id: r.id, name: r.id ? (r.name?.trim() || (r.email ?? "").split("@")[0] || "Unknown") : "Unknown uploader",
      books: r.books, bytes: r.bytes,
    })),
    quotaSource: c.env.R2_QUOTA_GB || c.env.D1_QUOTA_MB ? "custom" : "default",
  };
  storageCache = { at: Date.now(), data };
  return c.json(data);
});

/** Remove unfinished uploads that have sat untouched for an hour, and any files they left in storage. */
admin.post("/purge-pending", async (c) => {
  // replacement files that were never finished
  const stale = (await c.env.DB.prepare("SELECT book_id, r2_key FROM book_replacements WHERE updated_at < ?").bind(now() - 3600).all<{ book_id: string; r2_key: string }>()).results;
  for (const r of stale) {
    await c.env.DB.prepare("DELETE FROM book_replacements WHERE book_id = ?").bind(r.book_id).run();
    try { await c.env.BUCKET.delete(r.r2_key); } catch (e) { console.error("R2 delete failed", e); }
  }
  const { results } = await c.env.DB.prepare("SELECT id, r2_key, cover_key FROM books WHERE status = 'pending' AND updated_at < ?")
    .bind(now() - 3600).all<{ id: string; r2_key: string; cover_key: string | null }>();
  if (!results.length) return c.json({ removed: stale.length });
  await c.env.DB.batch(results.map((r) => c.env.DB.prepare("DELETE FROM books WHERE id = ? AND status = 'pending'").bind(r.id)));
  for (const r of results) {
    try { await c.env.BUCKET.delete([r.r2_key, ...(r.cover_key ? [r.cover_key] : [])]); } catch (e) { console.error("R2 delete failed", e); }
  }
  storageCache = null; // the next Storage view must re-measure
  void logActivity(c, "storage.purge", undefined, `${results.length} unfinished upload${results.length === 1 ? "" : "s"}`);
  return c.json({ removed: results.length });
});
