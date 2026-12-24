// Access-rule tests: who may see which book, through every route that can return or count books.
// Runs the BUILT worker (dist/library/index.js) in Miniflare with a throwaway D1 + R2, so `npm test` builds first.
//   npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const sha = (s) => createHash("sha256").update(s).digest("hex");
const T = Math.floor(Date.now() / 1000);

// distinctive markers: if one shows up in a response, that response leaked the book
/** The app starts a new "books version" after every library change made through its API; a test that edits the database directly does it by hand. */
const bump = () => db.prepare("INSERT INTO app_flags (key, value, updated_at) VALUES ('books.v', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(crypto.randomUUID(), Math.floor(Date.now() / 1000)).run();
const BOOKS = {
  pub:   { id: "bk-public-0001",  title: "Zxpublic Tome",  vis: "public",  series: "Zxsaga", idx: 1 },
  prem:  { id: "bk-premium-0002", title: "Zxpremium Tome", vis: "premium", series: "Zxsaga", idx: 2 },
  priv:  { id: "bk-private-0003", title: "Zxprivate Tome", vis: "private", series: "Zxsaga", idx: 3 },
  draft: { id: "bk-pending-0004", title: "Zxdraft Tome",   vis: "public",  status: "pending", by: "u-uploader" },
};
const USERS = {
  admin:    { id: "u-admin",    role: "admin" },
  premium:  { id: "u-premium",  premium: 1 },
  member:   { id: "u-member" },
  grantee:  { id: "u-grantee" },    // member who was individually granted the private book
  uploader: { id: "u-uploader", can_upload: 1 },
  disabled: { id: "u-disabled", disabled: 1 },
};
const token = (name) => `token-${name}`;

let mf, db;
const get = (name, path, init = {}) =>
  mf.dispatchFetch(`http://localhost${path}`, { ...init, headers: { ...(name ? { cookie: `sid=${token(name)}` } : {}), ...(init.headers ?? {}) } });
const send = (name, method, path, body) =>
  get(name, path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const text = async (res) => await res.text();
/** Fail if the response body contains any of the restricted book's markers. */
async function assertNoLeak(res, ...books) {
  const body = await text(res);
  for (const b of books) {
    assert.ok(!body.includes(b.id), `response leaked ${b.id}: ${body.slice(0, 300)}`);
    assert.ok(!body.includes(b.title), `response leaked "${b.title}": ${body.slice(0, 300)}`);
  }
  return body;
}

before(async () => {
  mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, scriptPath: "dist/library/index.js", modulesRoot: "dist/library",
    compatibilityDate: "2026-11-01", compatibilityFlags: ["nodejs_compat"],
    d1Databases: { DB: "test-db" }, r2Buckets: { BUCKET: "test-bucket" },
    serviceBindings: { ASSETS: async () => { const r = new Response("<!doctype html><html><head><title>Library</title></head><body>app</body></html>", { headers: { "content-type": "text/html" } }); Object.defineProperty(r, "headers", { value: Object.freeze(Object.assign(new Headers(r.headers), { set() { throw new TypeError("Can't modify immutable headers.") }, append() { throw new TypeError("Can't modify immutable headers.") }, delete() { throw new TypeError("Can't modify immutable headers.") } })) }); return r; } },
    bindings: { GOOGLE_BOOKS_KEY: "g-key" },
    // the metadata lookup talks to outside services; tests answer in their place
    outboundService: async (req) => {
      const u = new URL(req.url);
      if (u.hostname === "www.googleapis.com") {
        assert.equal(u.searchParams.get("key"), "g-key");
        if ((u.searchParams.get("q") ?? "").includes("Zxfail")) return new Response("quota", { status: 429 });
        return Response.json({ items: [{ volumeInfo: { title: "Zxlookup", authors: ["Ann Author"], publisher: "G Pub", publishedDate: "1999-05-01", language: "en", description: "<p>From <b>Google</b>.</p>", industryIdentifiers: [{ type: "ISBN_13", identifier: "9780000000002" }] } }] });
      }
      if (u.pathname === "/search.json") return Response.json({ docs: [{ key: "/works/OL1W", title: "Zxlookup", subtitle: "A Tale", author_name: ["Ann Author"], first_publish_year: 1999, publisher: ["Pub House"], language: ["eng"], isbn: ["9780000000002"], cover_i: 1 }, { key: "/bad/key", title: "Odd", language: ["eng", "fre"] }], _q: u.search });
      if (u.pathname === "/works/OL1W.json") return Response.json({ description: { value: "A long story." } });
      return new Response("nope", { status: 404 });
    },
  }));
  db = await mf.getD1Database("DB");
  for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(`migrations/${f}`, "utf8").split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    const stmts = [];
    for (const part of sql.split(/;\s*(?:\r?\n|$)/).map((s) => s.trim()).filter(Boolean)) {
      const last = stmts[stmts.length - 1];
      // a trigger body holds ";" itself: keep gluing pieces on until the closing END
      if (last && /^CREATE TRIGGER/i.test(last) && !/\bEND$/i.test(last)) stmts[stmts.length - 1] = last + ";\n" + part; else stmts.push(part);
    }
    await db.batch(stmts.map((s) => db.prepare(s)));
  }
  const q = (s, ...a) => db.prepare(s).bind(...a);
  const batch = [];
  for (const [name, u] of Object.entries(USERS)) {
    batch.push(q("INSERT INTO users (id, email, name, password_hash, role, premium, can_upload, disabled, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      u.id, `${name}@example.test`, name, "x", u.role ?? "member", u.premium ?? 0, u.can_upload ?? 0, u.disabled ?? 0, T, T));
    batch.push(q("INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, expires_at) VALUES (?,?,?,?,?)", sha(token(name)), u.id, T, T, T + 86400));
  }
  // an expired session for an otherwise valid user
  batch.push(q("INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, expires_at) VALUES (?,?,?,?,?)", sha("token-expired"), USERS.member.id, T - 999, T - 999, T - 10));
  for (const b of Object.values(BOOKS)) {
    batch.push(q(
      `INSERT INTO books (id, sha256, status, title, sort_title, authors, series, series_index, format, size_bytes, r2_key, cover_key, uploaded_by, added_at, updated_at, visibility)
       VALUES (?,?,?,?,?,?,?,?,'epub',5,?,?,?,?,?,?)`,
      b.id, sha(b.id), b.status ?? "ready", b.title, b.title.toLowerCase(), '["An Author"]', b.series ?? null, b.idx ?? null,
      `books/${b.id}.epub`, `covers/${b.id}.webp`, b.by ?? null, T, T, b.vis));
  }
  batch.push(q("INSERT INTO book_access (book_id, user_id) VALUES (?,?)", BOOKS.priv.id, USERS.grantee.id));
  // categories: "Zxcat" holds public + premium; the private book is uncategorised
  batch.push(q("INSERT INTO categories (id, name, created_at) VALUES ('cat-1','Zxcat',?)", T));
  batch.push(q("INSERT INTO book_categories (book_id, category_id) VALUES (?, 'cat-1')", BOOKS.pub.id));
  batch.push(q("INSERT INTO book_categories (book_id, category_id) VALUES (?, 'cat-1')", BOOKS.prem.id));
  // bundles: a private one (only admins) that holds the PUBLIC book, and a public one holding all three
  batch.push(q("INSERT INTO bundles (id, title, sort_title, visibility, created_at, updated_at) VALUES ('bn-hidden','Zxhidden Bundle','zxhidden bundle','private',?,?)", T, T));
  batch.push(q("INSERT INTO bundle_books (bundle_id, book_id, position) VALUES ('bn-hidden', ?, 0)", BOOKS.pub.id));
  batch.push(q("INSERT INTO bundles (id, title, sort_title, visibility, created_at, updated_at) VALUES ('bn-open','Zxopen Bundle','zxopen bundle','public',?,?)", T, T));
  for (const [i, b] of [BOOKS.pub, BOOKS.prem, BOOKS.priv].entries()) batch.push(q("INSERT INTO bundle_books (bundle_id, book_id, position) VALUES ('bn-open', ?, ?)", b.id, i));
  // a shared list, owned by the admin, that contains the restricted books
  batch.push(q("INSERT INTO shelves (id, user_id, name, created_at, is_public, premium_only) VALUES ('sh-1', ?, 'Zxshared', ?, 1, 0)", USERS.admin.id, T));
  for (const b of [BOOKS.pub, BOOKS.prem, BOOKS.priv]) batch.push(q("INSERT INTO shelf_books (shelf_id, book_id, added_at) VALUES ('sh-1', ?, ?)", b.id, T));
  await db.batch(batch);
  // files and a cover for every book
  const bucket = await mf.getR2Bucket("BUCKET");
  for (const b of Object.values(BOOKS)) {
    await bucket.put(`books/${b.id}.epub`, "hello");
    await bucket.put(`covers/${b.id}.webp`, "img");
  }
});
after(async () => { await mf?.dispose(); });

// ---- who is who -----------------------------------------------------------------------------------------

test("no session, an unknown token, an expired session and a disabled user are all refused", async () => {
  assert.equal((await get(null, "/api/books")).status, 401);
  assert.equal((await mf.dispatchFetch("http://localhost/api/books", { headers: { cookie: "sid=nope" } })).status, 401);
  assert.equal((await mf.dispatchFetch("http://localhost/api/books", { headers: { cookie: "sid=token-expired" } })).status, 401);
  assert.equal((await get("disabled", "/api/books")).status, 401);
  assert.equal((await get(null, `/files/${BOOKS.pub.id}`)).status, 401);
  assert.equal((await get(null, `/covers/${BOOKS.prem.id}`)).status, 401);
  assert.equal((await get(null, `/covers/${BOOKS.priv.id}`)).status, 401);
  assert.equal((await get(null, `/covers/${BOOKS.draft.id}`)).status, 401, "unpublished books are never public");
  // (the cover of a book everybody can see is public on purpose: that is what lets a chat app preview a shared link; see the shared-links test)
});

// ---- the book list, per viewer ----------------------------------------------------------------------------

const EXPECT = {
  admin: ["pub", "prem", "priv"], premium: ["pub", "prem"], member: ["pub"], grantee: ["pub", "priv"], uploader: ["pub"],
};
for (const [who, titles] of Object.entries(EXPECT)) {
  test(`book list for ${who}: exactly the books they may see`, async () => {
    const { books } = await (await get(who, "/api/books")).json();
    assert.deepEqual(books.map((b) => b.id).sort(), titles.map((k) => BOOKS[k].id).sort());
  });
}

test("a pending (unpublished) upload never appears in lists, to anyone but is never leaked by search either", async () => {
  for (const who of Object.keys(EXPECT)) {
    await assertNoLeak(await get(who, "/api/books"), BOOKS.draft);
    await assertNoLeak(await get(who, `/api/books?q=${encodeURIComponent("Zxdraft")}`), BOOKS.draft);
    assert.equal((await get(who, `/api/books/${BOOKS.draft.id}`)).status, 404, `${who} must not open a draft`);
    assert.equal((await get(who, `/files/${BOOKS.draft.id}`)).status, 404);
  }
});

test("search, sorting and paging cannot reveal restricted books", async () => {
  for (const url of ["/api/books?q=Zxpremium", "/api/books?q=Zxprivate", "/api/books?q=Zxsaga", "/api/books?sort=added", "/api/books?limit=1000&offset=0", "/api/books?q=%25", "/api/books?q=_"]) {
    await assertNoLeak(await get("member", url), BOOKS.prem, BOOKS.priv);
  }
  await assertNoLeak(await get("premium", "/api/books?q=Zxprivate"), BOOKS.priv);
});

test("filters (category, uploader) are applied on top of access, never instead of it", async () => {
  await assertNoLeak(await get("member", "/api/books?category=cat-1"), BOOKS.prem, BOOKS.priv);
  await assertNoLeak(await get("member", "/api/books?category=none"), BOOKS.prem, BOOKS.priv);
  const none = await (await get("admin", "/api/books?category=none")).json();
  assert.deepEqual(none.books.map((b) => b.id), [BOOKS.priv.id]);
  await assertNoLeak(await get("member", `/api/books?uploader=${USERS.uploader.id}`), BOOKS.draft);
});

// ---- single book, file, cover ---------------------------------------------------------------------------

test("opening, downloading and fetching the cover of a restricted book is a plain 404", async () => {
  for (const [who, allowed] of Object.entries(EXPECT)) {
    for (const k of ["pub", "prem", "priv"]) {
      const want = allowed.includes(k) ? 200 : 404;
      const b = BOOKS[k];
      assert.equal((await get(who, `/api/books/${b.id}`)).status, want, `${who} → book ${k}`);
      const f = await get(who, `/files/${b.id}`);
      assert.equal(f.status, want, `${who} → file ${k}`);
      await f.arrayBuffer();
      const c = await get(who, `/covers/${b.id}`);
      assert.notEqual(c.status === 200, !allowed.includes(k), `${who} → cover ${k} (${c.status})`);
      await c.arrayBuffer();
    }
  }
});

test("a ranged download of a restricted book is refused too", async () => {
  const r = await get("member", `/files/${BOOKS.prem.id}`, { headers: { range: "bytes=0-1" } });
  assert.equal(r.status, 404);
  await r.arrayBuffer();
});

// ---- counts and groupings -------------------------------------------------------------------------------

test("category counts only count what the viewer can see", async () => {
  const m = await (await get("member", "/api/categories")).json();
  assert.equal(m.categories.find((c) => c.id === "cat-1").count, 1);
  assert.equal(m.uncategorized, 0);
  const p = await (await get("premium", "/api/categories")).json();
  assert.equal(p.categories.find((c) => c.id === "cat-1").count, 2);
  const a = await (await get("admin", "/api/categories")).json();
  assert.equal(a.categories.find((c) => c.id === "cat-1").count, 2);
  assert.equal(a.uncategorized, 1);
  const g = await (await get("grantee", "/api/categories")).json();
  assert.equal(g.uncategorized, 1);
});

test("bundles: a hidden bundle is invisible, and a visible one lists only the volumes the viewer may see", async () => {
  const list = await get("member", "/api/bundles");
  const body = await assertNoLeak(list, BOOKS.prem, BOOKS.priv);
  assert.ok(!body.includes("Zxhidden"), "member can see a private bundle's title");
  assert.equal((await get("member", "/api/bundles/bn-hidden")).status, 404);
  const open = await get("member", "/api/bundles/bn-open");
  assert.equal(open.status, 200);
  await assertNoLeak(open, BOOKS.prem, BOOKS.priv);
  // the admin sees everything
  const a = await text(await get("admin", "/api/bundles/bn-open"));
  for (const k of ["pub", "prem", "priv"]) assert.ok(a.includes(BOOKS[k].id));
  assert.equal((await get("admin", "/api/bundles/bn-hidden")).status, 200);
});

test("series groups never expose restricted volumes or their count", async () => {
  // all three books share the series "Zxsaga"; a member only has volume 1
  const body = await assertNoLeak(await get("member", "/api/bundles"), BOOKS.prem, BOOKS.priv);
  const m = await get("member", `/api/bundles/for-book/${BOOKS.pub.id}`);
  await assertNoLeak(m, BOOKS.prem, BOOKS.priv);
  assert.ok(body.length > 0);
  const r = await get("member", `/api/bundles/for-book/${BOOKS.prem.id}`);
  await assertNoLeak(r, BOOKS.prem, BOOKS.priv);
});

test("shared lists show the owner's restricted books to nobody who couldn't open them", async () => {
  const pub = await get("member", "/api/lists/public");
  await assertNoLeak(pub, BOOKS.prem, BOOKS.priv);
  const lists = (await (await get("member", "/api/lists/public")).json()).lists;
  assert.equal(lists.find((l) => l.id === "sh-1")?.count, 1, "list count must only include visible books");
  const premium = (await (await get("premium", "/api/lists/public")).json()).lists;
  assert.equal(premium.find((l) => l.id === "sh-1")?.count, 2);
  await assertNoLeak(await get("member", "/api/lists/sh-1"), BOOKS.prem, BOOKS.priv);
  await assertNoLeak(await get("member", "/api/lists/sh-1/books"), BOOKS.prem, BOOKS.priv);
});

// ---- writing against a book you can't see ---------------------------------------------------------------

test("progress, highlights and list membership can't be created on a restricted book", async () => {
  const mk = await send("member", "POST", "/api/lists", { name: "Mine" });
  const listId = (await mk.json()).list?.id ?? (await (await get("member", "/api/lists")).json()).lists[0].id;
  for (const k of ["prem", "priv", "draft"]) {
    const id = BOOKS[k].id;
    assert.equal((await send("member", "PUT", `/api/progress/${id}`, { locator: "x", percent: 0.5 })).status, 404, `progress ${k}`);
    assert.equal((await send("member", "POST", "/api/highlights", { bookId: id, cfi: "epubcfi(/6/2)", color: "yellow", text: "t" })).status, 404, `highlight ${k}`);
    assert.equal((await send("member", "PUT", `/api/lists/${listId}/books/${id}`)).status, 404, `list ${k}`);
  }
  // control: the same calls on a visible book work
  assert.equal((await send("member", "PUT", `/api/progress/${BOOKS.pub.id}`, { locator: "x", percent: 0.5 })).status, 200);
  assert.equal((await send("member", "PUT", `/api/lists/${listId}/books/${BOOKS.pub.id}`)).status, 200);
});

test("members can't use admin or other people's controls", async () => {
  assert.equal((await get("member", `/api/books/${BOOKS.pub.id}/access`)).status, 403);
  assert.equal((await send("member", "PUT", `/api/books/${BOOKS.pub.id}/access`, { visibility: "public" })).status, 403);
  assert.equal((await send("member", "POST", "/api/categories", { name: "Nope" })).status, 403);
  assert.equal((await send("member", "POST", "/api/bundles", { title: "Nope" })).status, 403);
  assert.equal((await get("member", "/api/admin/users")).status, 403);
  // editing or deleting a book you didn't upload
  assert.equal((await send("member", "PATCH", `/api/books/${BOOKS.pub.id}`, { title: "Hacked" })).status, 403);
  assert.equal((await send("member", "DELETE", `/api/books/${BOOKS.pub.id}`)).status, 403);
  // a restricted book looks like it doesn't exist
  assert.equal((await send("member", "PATCH", `/api/books/${BOOKS.prem.id}`, { title: "Hacked" })).status, 404);
  assert.equal((await send("member", "DELETE", `/api/books/${BOOKS.prem.id}`)).status, 404);
  assert.equal((await send("member", "PUT", `/api/books/${BOOKS.prem.id}/categories`, { categoryIds: ["cat-1"] })).status, 404);
  // and uploads need the permission
  assert.equal((await send("member", "POST", "/api/books", { sha256: sha("z"), format: "epub", sizeBytes: 5, title: "x" })).status, 403);
});

test("someone else's unfinished upload can't be touched", async () => {
  assert.equal((await send("member", "DELETE", `/api/books/${BOOKS.draft.id}`)).status, 404);
  assert.ok([403, 404].includes((await send("member", "POST", `/api/books/${BOOKS.draft.id}/commit`, {})).status)); // refused either way
  assert.equal((await get("member", `/api/books/${BOOKS.draft.id}`)).status, 404);
});

// ---- access changes take effect immediately -------------------------------------------------------------

test("changing premium / grants / visibility changes what a user sees at once", async () => {
  const ids = async (who) => (await (await get(who, "/api/books")).json()).books.map((b) => b.id);
  // premium revoked
  await db.prepare("UPDATE users SET premium = 0 WHERE id = ?").bind(USERS.premium.id).run();
  await bump(); // a write made behind the app's back (not through the API) has to tell the cache
  assert.ok(!(await ids("premium")).includes(BOOKS.prem.id));
  await db.prepare("UPDATE users SET premium = 1 WHERE id = ?").bind(USERS.premium.id).run();
  await bump(); // a write made behind the app's back (not through the API) has to tell the cache
  assert.ok((await ids("premium")).includes(BOOKS.prem.id));
  // grant removed
  await db.prepare("DELETE FROM book_access WHERE user_id = ?").bind(USERS.grantee.id).run();
  await bump(); // a write made behind the app's back (not through the API) has to tell the cache
  assert.ok(!(await ids("grantee")).includes(BOOKS.priv.id));
  await db.prepare("INSERT INTO book_access (book_id, user_id) VALUES (?,?)").bind(BOOKS.priv.id, USERS.grantee.id).run();
  await bump(); // a write made behind the app's back (not through the API) has to tell the cache
  assert.ok((await ids("grantee")).includes(BOOKS.priv.id));
  // admin makes a public book private through the API
  const r = await send("admin", "PUT", `/api/books/${BOOKS.pub.id}/access`, { visibility: "private", userIds: [] });
  assert.equal(r.status, 200);
  assert.ok(!(await ids("member")).includes(BOOKS.pub.id));
  assert.equal((await get("member", `/files/${BOOKS.pub.id}`)).status, 404);
  await send("admin", "PUT", `/api/books/${BOOKS.pub.id}/access`, { visibility: "public" });
  assert.ok((await ids("member")).includes(BOOKS.pub.id));
  // a disabled account loses access even with a valid session
  await db.prepare("UPDATE users SET disabled = 1 WHERE id = ?").bind(USERS.member.id).run();
  assert.equal((await get("member", "/api/books")).status, 401);
  await db.prepare("UPDATE users SET disabled = 0 WHERE id = ?").bind(USERS.member.id).run();
});

test("private highlights and progress belong to their owner only", async () => {
  const mk = await send("grantee", "POST", "/api/highlights", { bookId: BOOKS.priv.id, cfi: "epubcfi(/6/2)", color: "pink", text: "secret thought" });
  assert.equal(mk.status, 201);
  const mine = await (await get("grantee", `/api/highlights?bookId=${BOOKS.priv.id}`)).json();
  assert.equal(mine.highlights.length, 1);
  const other = await text(await get("admin", `/api/highlights?bookId=${BOOKS.priv.id}`));
  assert.ok(!other.includes("secret thought"), "another user's highlight leaked");
  const id = (await mk.json()).highlight.id;
  assert.equal((await send("admin", "DELETE", `/api/highlights/${id}`)).status, 200); // deletes nothing: not theirs
  assert.equal((await (await get("grantee", `/api/highlights?bookId=${BOOKS.priv.id}`)).json()).highlights.length, 1);
});

test("resetting progress only clears the caller's own position", async () => {
  await send("member", "PUT", `/api/progress/${BOOKS.pub.id}`, { locator: "x", percent: 0.4 });
  await send("premium", "PUT", `/api/progress/${BOOKS.pub.id}`, { locator: "y", percent: 0.7 });
  assert.equal((await send("member", "DELETE", `/api/progress/${BOOKS.pub.id}`)).status, 200);
  assert.equal((await (await get("member", `/api/progress/${BOOKS.pub.id}`)).json()).progress, null);
  assert.equal((await (await get("premium", `/api/progress/${BOOKS.pub.id}`)).json()).progress.percent, 0.7);
});

test("resetting many books at once only clears the caller's own positions", async () => {
  for (const k of ["pub", "priv"]) await send("admin", "PUT", `/api/progress/${BOOKS[k].id}`, { locator: "a", percent: 0.3 });
  await send("premium", "PUT", `/api/progress/${BOOKS.pub.id}`, { locator: "y", percent: 0.7 });
  const r = await send("admin", "POST", "/api/progress/reset", { bookIds: [BOOKS.pub.id, BOOKS.priv.id, "nope"] });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).reset, 2);
  assert.equal((await (await get("admin", `/api/progress/${BOOKS.pub.id}`)).json()).progress, null);
  assert.equal((await (await get("premium", `/api/progress/${BOOKS.pub.id}`)).json()).progress.percent, 0.7);
  assert.equal((await send("admin", "POST", "/api/progress/reset", { bookIds: [] })).status, 400);
});

test("devices and sign-in alerts: only your own, sign out one or all others, never this device by id", async () => {
  const t0 = T + 1;
  const other = sha("token-other-phone");
  await db.batch([
    db.prepare("INSERT INTO sessions (token_hash, user_id, user_agent, created_at, last_seen_at, expires_at, country, city) VALUES (?,?,?,?,?,?,?,?)").bind(other, USERS.member.id, "Mozilla/5.0 (Linux; Android 14) Chrome/120", t0, t0, t0 + 86400, "PK", "Karachi"),
    db.prepare("INSERT INTO sessions (token_hash, user_id, user_agent, created_at, last_seen_at, expires_at) VALUES (?,?,?,?,?,?)").bind(sha("token-premium-2"), USERS.premium.id, "x", t0, t0, t0 + 86400),
    db.prepare("INSERT INTO security_events (id, user_id, kind, session_hash, user_agent, country, city, created_at) VALUES ('ev1',?,'signin',?,?,?,?,?)").bind(USERS.member.id, other, "Mozilla/5.0 (Linux; Android 14) Chrome/120", "PK", "Karachi", t0),
    db.prepare("INSERT INTO security_events (id, user_id, kind, session_hash, user_agent, created_at) VALUES ('ev2',?,'failed',NULL,'curl',?)").bind(USERS.member.id, t0),
    db.prepare("INSERT INTO security_events (id, user_id, kind, session_hash, user_agent, created_at) VALUES ('ev3',?,'failed',NULL,'curl',?)").bind(USERS.premium.id, t0),
  ]);
  const mine = (await (await get("member", "/api/auth/sessions")).json()).sessions;
  assert.equal(mine.length, 2, "an expired session and other people's sessions are not listed");
  assert.equal(mine.filter((x) => x.current).length, 1);
  assert.ok(!JSON.stringify(mine).includes(other), "the full token hash is never exposed");
  const phone = mine.find((x) => !x.current);
  assert.equal(phone.city, "Karachi");
  // alerts: seen from the *other* session the unseen sign-in is the first device's; from here, the phone's sign-in and the failed try
  const a = (await (await get("member", "/api/auth/alerts")).json()).alerts;
  assert.deepEqual(a.map((x) => x.kind).sort(), ["failed", "signin"]);
  assert.equal(JSON.stringify(a).includes("ev3"), false);
  await new Promise((r) => setTimeout(r, 1100)); // "seen" is stamped in whole seconds, after the events above
  assert.equal((await send("member", "POST", "/api/auth/alerts/seen")).status, 200);
  assert.equal((await (await get("member", "/api/auth/alerts")).json()).alerts.length, 0);
  // can't sign out this device through the per-device route, or someone else's device
  const me = mine.find((x) => x.current);
  assert.equal((await send("member", "DELETE", `/api/auth/sessions/${me.id}`)).status, 400);
  const prem = (await (await get("premium", "/api/auth/sessions")).json()).sessions.find((x) => !x.current);
  assert.equal((await send("member", "DELETE", `/api/auth/sessions/${prem.id}`)).status, 200); // no such device of mine: removes nothing
  assert.equal((await (await get("premium", "/api/auth/sessions")).json()).sessions.length, 2);
  assert.equal((await send("member", "DELETE", `/api/auth/sessions/${phone.id}`)).status, 200);
  assert.equal((await (await get("member", "/api/auth/sessions")).json()).sessions.length, 1);
  assert.equal((await send("member", "POST", "/api/auth/sessions/revoke-others")).status, 200);
  assert.equal((await get("member", "/api/auth/me")).status, 200, "this device stays signed in");
});

test("continue a series: resume what you were reading, else the next unfinished volume after your last one", async () => {
  const next = async () => (await (await get("admin", "/api/bundles")).json()).bundles.find((e) => e.ref === "bn-open")?.nextBookId;
  const put = (k, percent) => send("admin", "PUT", `/api/progress/${BOOKS[k].id}`, { locator: "x", percent });
  await send("admin", "POST", "/api/progress/reset", { bookIds: Object.values(BOOKS).map((b) => b.id) });
  assert.equal(await next(), BOOKS.pub.id, "nothing started: volume 1");
  await put("prem", 1);
  assert.equal(await next(), BOOKS.priv.id, "finished volume 2: carry on with volume 3, not back to volume 1");
  await put("priv", 1);
  assert.equal(await next(), BOOKS.pub.id, "finished the later ones: wrap round to the unfinished volume 1");
  await put("pub", 0.3);
  assert.equal(await next(), BOOKS.pub.id, "a volume in progress comes first");
  await put("pub", 1);
  assert.equal(await next(), BOOKS.pub.id, "everything read: start again from volume 1");
  await send("admin", "POST", "/api/progress/reset", { bookIds: Object.values(BOOKS).map((b) => b.id) });
});

test("reading stats: your own time only, never on a book you can't open, with sane limits", async () => {
  const day = new Date().toISOString().slice(0, 10);
  const r = await send("member", "POST", "/api/stats/ping", { entries: [
    { day, bookId: BOOKS.pub.id, seconds: 120 },
    { day, bookId: BOOKS.pub.id, seconds: 30 },
    { day, bookId: BOOKS.priv.id, seconds: 500 },                    // a book the member can't see
    { day: "2001-01-01", bookId: BOOKS.pub.id, seconds: 500 },       // far too old
    { day: "not-a-day", bookId: BOOKS.pub.id, seconds: 500 },
    { day, bookId: BOOKS.pub.id, seconds: -5 },
    { day, bookId: BOOKS.pub.id, seconds: 999999 },                  // capped per entry
  ] });
  assert.equal((await r.json()).saved, 3);
  await send("admin", "POST", "/api/stats/ping", { entries: [{ day, bookId: BOOKS.priv.id, seconds: 77 }] });
  const mine = await (await get("member", `/api/stats?yearStart=0`)).json();
  assert.equal(mine.totalSeconds, 120 + 30 + 3600);
  assert.equal(mine.days.length, 1);
  assert.deepEqual(mine.books.map((t) => t.id), [BOOKS.pub.id]);
  const admin = await (await get("admin", `/api/stats?yearStart=0`)).json();
  assert.equal(admin.totalSeconds, 77, "someone else's time never shows up");
  assert.equal((await get(null, "/api/stats")).status, 401);
  assert.equal((await send("member", "DELETE", "/api/stats")).status, 200);
  assert.equal((await (await get("member", `/api/stats?yearStart=0`)).json()).totalSeconds, 0);
  assert.equal((await (await get("admin", `/api/stats?yearStart=0`)).json()).totalSeconds, 77, "clearing mine leaves yours");
});

test("activity log: admins only; records who changed what, and survives the thing being deleted", async () => {
  const wait = () => new Promise((r) => setTimeout(r, 300)); // the entry is written just after the response
  assert.equal((await get("member", "/api/admin/activity")).status, 403);
  assert.equal((await get("member", "/api/admin/signins")).status, 403);
  assert.equal((await get(null, "/api/admin/activity")).status, 401);
  assert.equal((await send("admin", "PATCH", `/api/books/${BOOKS.pub.id}`, { title: "Zxrenamed Tome" })).status, 200);
  const cat = await (await send("admin", "POST", "/api/categories", { name: "Zxlogged" })).json();
  await send("admin", "DELETE", `/api/categories/${cat.id}`);
  await send("admin", "PATCH", `/api/admin/users/${USERS.member.id}`, { premium: true });
  await send("admin", "PATCH", `/api/admin/users/${USERS.member.id}`, { premium: false });
  await wait();
  const all = (await (await get("admin", "/api/admin/activity")).json()).entries;
  const actions = all.map((e) => e.action);
  for (const a of ["book.edit", "category.create", "category.delete", "user.update"]) assert.ok(actions.includes(a), `missing ${a}`);
  const edit = all.find((e) => e.action === "book.edit");
  assert.equal(edit.actor, "admin");
  assert.equal(edit.target, "Zxrenamed Tome");
  assert.match(edit.detail, /title/);
  assert.equal(all.find((e) => e.action === "category.delete").target, "Zxlogged", "the name is kept after the category is gone");
  const onlyUsers = (await (await get("admin", "/api/admin/activity?group=user")).json()).entries;
  assert.ok(onlyUsers.length >= 2 && onlyUsers.every((e) => e.action.startsWith("user.")));
  const mine = (await (await get("admin", `/api/admin/activity?actor=${USERS.member.id}`)).json()).entries;
  assert.equal(mine.length, 0);
  await send("admin", "PATCH", `/api/books/${BOOKS.pub.id}`, { title: "Zxpublic Tome" });
  const si = await get("admin", "/api/admin/signins");
  assert.equal(si.status, 200);
});

test("device names: set and cleared per sign-in, only on your own devices", async () => {
  const list = async (who) => (await (await get(who, "/api/auth/sessions")).json()).sessions;
  const mine = (await list("member")).find((s) => s.current);
  assert.equal((await send("member", "PATCH", `/api/auth/sessions/${mine.id}`, { name: "  My   Android " })).status, 200);
  assert.equal((await list("member")).find((s) => s.current).name, "My Android");
  assert.equal((await send("admin", "PATCH", `/api/auth/sessions/${mine.id}`, { name: "Hijack" })).status, 404, "not someone else's device");
  assert.equal((await send("member", "PATCH", `/api/auth/sessions/${mine.id}`, { name: "" })).status, 200);
  assert.equal((await list("member")).find((s) => s.current).name, null);
  assert.equal((await send("member", "PATCH", `/api/auth/sessions/${mine.id}`, { name: 5 })).status, 400);
});

test("mark as read: only books I can see, lands on the Read shelf, leaves Want to Read, not counted as finished this year", async () => {
  await send("member", "POST", "/api/progress/reset", { bookIds: [BOOKS.pub.id, BOOKS.prem.id] });
  const list = await (await send("member", "POST", "/api/lists", { name: "Want to Read" })).json();
  assert.equal((await send("member", "PUT", `/api/lists/${list.id}/books/${BOOKS.pub.id}`)).status, 200);
  assert.ok((await (await get("member", `/api/lists/${list.id}/books`)).json()).books.some((b) => b.id === BOOKS.pub.id), "on the list to begin with");
  const r = await send("member", "POST", "/api/progress/mark-read", { bookIds: [BOOKS.pub.id, BOOKS.priv.id, "nope"] });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).marked, 1, "the private book (no access) and a made-up id are ignored");
  assert.equal((await send("member", "POST", "/api/progress/mark-read", { bookIds: [] })).status, 400);
  const done = (await (await get("member", "/api/progress?status=finished")).json()).books.map((b) => b.id);
  assert.ok(done.includes(BOOKS.pub.id) && !done.includes(BOOKS.priv.id));
  const inList = (await (await get("member", `/api/lists/${list.id}/books`)).json()).books.map((b) => b.id);
  assert.ok(!inList.includes(BOOKS.pub.id), "it comes off Want to Read");
  const st = await (await get("member", "/api/stats")).json();
  assert.equal(st.finished.thisYear, 0, "hand-marked books don't count as finished this year");
  await send("member", "POST", "/api/progress/reset", { bookIds: [BOOKS.pub.id] });
  await send("member", "DELETE", `/api/lists/${list.id}`);
});

test("replace and remove a cover: managers only, real images only, new version each time", async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
  const putCover = (who, id, body, type = "image/webp") => get(who, `/api/books/${id}/cover`, { method: "PUT", headers: { "content-type": type }, body });
  const info = async () => (await (await get("admin", `/api/books/${BOOKS.pub.id}`)).json()).book;
  const before = (await info()).coverV;
  assert.equal((await putCover("member", BOOKS.pub.id, png)).status, 403, "members can't");
  assert.equal((await putCover("uploader", BOOKS.pub.id, png)).status, 404, "an uploader can't touch someone else's book");
  assert.equal((await putCover("admin", BOOKS.pub.id, new TextEncoder().encode("<script>not an image</script>"))).status, 400);
  assert.equal((await putCover("admin", BOOKS.pub.id, png)).status, 200);
  const after = await info();
  assert.equal(after.coverV, before + 1);
  assert.equal(after.hasCover, true);
  const img = await get("admin", `/covers/${BOOKS.pub.id}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/png", "served as the type it really is");
  await img.arrayBuffer();
  assert.equal((await get("member", `/api/books/${BOOKS.pub.id}/cover`, { method: "DELETE" })).status, 403);
  assert.equal((await get("admin", `/api/books/${BOOKS.pub.id}/cover`, { method: "DELETE" })).status, 200);
  const gone = await info();
  assert.equal(gone.hasCover, false);
  assert.equal(gone.coverV, before + 2);
  assert.equal((await get("admin", `/covers/${BOOKS.pub.id}`)).status, 404);
  // put the fixture's cover back for the tests that follow
  await db.prepare("UPDATE books SET cover_key = ? WHERE id = ?").bind(`covers/${BOOKS.pub.id}.webp`, BOOKS.pub.id).run();
});

test("two-page scan mark: managers set it, everyone sees it", async () => {
  const flag = async (who) => (await (await get(who, `/api/books/${BOOKS.pub.id}`)).json()).book.twoPage;
  assert.equal(await flag("member"), false);
  assert.equal((await send("member", "PATCH", `/api/books/${BOOKS.pub.id}`, { twoPage: true })).status, 403, "members can't");
  assert.equal((await send("uploader", "PATCH", `/api/books/${BOOKS.pub.id}`, { twoPage: true })).status, 403, "nor an uploader, on someone else's book");
  assert.equal((await send("admin", "PATCH", `/api/books/${BOOKS.pub.id}`, { twoPage: true })).status, 200);
  assert.equal(await flag("member"), true, "readers see the mark");
  assert.equal((await send("admin", "PATCH", `/api/books/${BOOKS.pub.id}`, { twoPage: "yes" })).status, 400, "only a real true/false");
  await send("admin", "PATCH", `/api/books/${BOOKS.pub.id}`, { twoPage: false });
  assert.equal(await flag("member"), false);
});

test("reading counts: pages, words and sentences add up per day and book, with caps, only on books you can open", async () => {
  const day = new Date().toISOString().slice(0, 10);
  const r = await send("member", "POST", "/api/stats/ping", { entries: [
    { day, bookId: BOOKS.pub.id, pages: 3, words: 900, sentences: 60 },
    { day, bookId: BOOKS.pub.id, seconds: 10, pages: 2, words: 400, sentences: 25 },
    { day, bookId: BOOKS.priv.id, pages: 50, words: 99999 },          // a book the member can't open
    { day, bookId: BOOKS.pub.id, pages: -4, words: "lots" },          // nothing usable
    { day, bookId: BOOKS.pub.id, words: 99999999999 },                 // capped per entry
  ] });
  assert.equal((await r.json()).saved, 3);
  const m = await (await get("member", `/api/stats?yearStart=0`)).json();
  assert.equal(m.totals.pages, 5);
  assert.equal(m.totals.sentences, 85);
  assert.equal(m.totals.words, 900 + 400 + 2_000_000);
  assert.equal(m.days[0].pages, 5);
  const b = m.books.find((x) => x.id === BOOKS.pub.id);
  assert.equal(b.pages, 5);
  assert.ok(!m.books.some((x) => x.id === BOOKS.priv.id));
  const other = await (await get("admin", `/api/stats?yearStart=0`)).json();
  assert.equal(other.totals.pages, 0, "your numbers are yours alone");
  await send("member", "DELETE", "/api/stats");
});

test("browse by language: every spelling of a language counts as one, restricted books never show", async () => {
  const add = (id, language, vis = "public") => db.prepare(
    `INSERT INTO books (id, sha256, status, title, sort_title, authors, language, format, size_bytes, r2_key, added_at, updated_at, visibility)
     VALUES (?,?,'ready',?,?,'[]',?,'epub',5,?,?,?,?)`).bind(id, sha(id), `Zxlang ${id}`, `zxlang ${id}`, language, `books/${id}`, T, T, vis).run();
  await add("lg-1", "ur"); await add("lg-2", "Urdu"); await add("lg-3", "ur-PK"); await add("lg-4", "اردو");
  await add("lg-5", "Kashmiri (Perso-Arabic)"); await add("lg-6", "ks"); await add("lg-7", "English");
  await add("lg-8", "Klingon"); await add("lg-9", "  "); await add("lg-10", "ur", "private");
  const langs = await (await get("member", "/api/books/languages")).json();
  const by = Object.fromEntries(langs.languages.map((l) => [l.code, l]));
  assert.equal(by.ur.count, 4, "ur, Urdu, ur-PK and اردو are one language; the private book isn't counted");
  assert.equal(by.ur.label, "Urdu");
  assert.equal(by.ks.count, 2);
  assert.equal(by.en.label, "English");
  assert.ok(by["x:klingon"], "text we don't recognise is kept as it is");
  assert.ok(langs.unset >= 1, "blank language counts as unset");
  const ids = async (who, q) => (await (await get(who, `/api/books?language=${encodeURIComponent(q)}`)).json()).books.map((b) => b.id).sort();
  assert.deepEqual(await ids("member", "ur"), ["lg-1", "lg-2", "lg-3", "lg-4"]);
  assert.deepEqual(await ids("admin", "ur"), ["lg-1", "lg-10", "lg-2", "lg-3", "lg-4"], "an admin sees the private one too");
  assert.deepEqual(await ids("member", "ks"), ["lg-5", "lg-6"]);
  assert.deepEqual(await ids("member", "xx"), []);
  assert.ok((await ids("member", "none")).includes("lg-9"));
  await db.prepare("DELETE FROM books WHERE id LIKE 'lg-%'").run();
});

test("bulk edit: only what you may change, visibility admin-only, authors add/replace, series numbered in order", async () => {
  const add = (id, by, vis = "public", authors = "[]") => db.prepare(
    `INSERT INTO books (id, sha256, status, title, sort_title, authors, format, size_bytes, r2_key, uploaded_by, added_at, updated_at, visibility)
     VALUES (?,?,'ready',?,?,?,'epub',5,?,?,?,?,?)`).bind(id, sha(id), `Zxbulk ${id}`, `zxbulk ${id}`, authors, `books/${id}`, by, T, T, vis).run();
  await add("be-a", "u-uploader", "public", '["Ann Writer"]'); await add("be-b", "u-uploader"); await add("be-c", null);
  const row = async (id) => db.prepare("SELECT authors, series, series_index, language, visibility FROM books WHERE id = ?").bind(id).first();
  assert.equal((await send("member", "POST", "/api/books/bulk-edit", { bookIds: ["be-a"], series: { name: "X" } })).status, 403, "members can't");
  assert.equal((await send("uploader", "POST", "/api/books/bulk-edit", { bookIds: ["be-a"], visibility: "private" })).status, 403, "visibility is for admins");
  assert.equal((await send("admin", "POST", "/api/books/bulk-edit", { bookIds: ["be-a"] })).status, 400, "nothing to change");
  // an uploader: own books change, someone else's is skipped
  const up = await (await send("uploader", "POST", "/api/books/bulk-edit", { bookIds: ["be-a", "be-b", "be-c"], language: "Urdu" })).json();
  assert.deepEqual(up, { updated: 2, skipped: 1 });
  assert.equal((await row("be-a")).language, "Urdu"); assert.equal((await row("be-c")).language, null);
  // an admin: add an author (no duplicate of one already there), then replace, then series with numbering in the order given
  await send("admin", "POST", "/api/books/bulk-edit", { bookIds: ["be-a", "be-b"], authors: { mode: "add", names: ["ann writer", "Bo Newer"] } });
  assert.deepEqual(JSON.parse((await row("be-a")).authors), ["Ann Writer", "Bo Newer"]);
  assert.deepEqual(JSON.parse((await row("be-b")).authors), ["ann writer", "Bo Newer"]);
  await send("admin", "POST", "/api/books/bulk-edit", { bookIds: ["be-b", "be-a", "be-c"], authors: { mode: "set", names: ["Only One"] }, series: { name: "Zxsaga2", number: true, startAt: 5 } });
  assert.deepEqual(JSON.parse((await row("be-a")).authors), ["Only One"]);
  assert.deepEqual([await row("be-b"), await row("be-a"), await row("be-c")].map((r) => r.series_index), [5, 6, 7], "numbered in the order given");
  assert.equal((await row("be-c")).series, "Zxsaga2");
  await send("admin", "POST", "/api/books/bulk-edit", { bookIds: ["be-a"], series: { name: null } });
  assert.equal((await row("be-a")).series, null); assert.equal((await row("be-a")).series_index, null);
  // private means admins only: named people lose access, so they can't keep what an earlier setting gave them
  await db.prepare("INSERT INTO book_access (book_id, user_id) VALUES ('be-c', ?)").bind(USERS.grantee.id).run();
  await send("admin", "POST", "/api/books/bulk-edit", { bookIds: ["be-c"], visibility: "private" });
  assert.equal((await row("be-c")).visibility, "private");
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM book_access WHERE book_id = 'be-c'").first()).n, 0);
  assert.equal((await get("grantee", "/api/books/be-c")).status, 404);
  await db.prepare("DELETE FROM books WHERE id LIKE 'be-%'").run();
});

test("ratings: private to you, only on books you can open, sort and filter by them", async () => {
  const put = (who, id, body) => send(who, "PUT", `/api/ratings/${id}`, body);
  assert.equal((await put("member", BOOKS.priv.id, { stars: 5 })).status, 404, "a book you can't open can't be rated");
  assert.equal((await put("member", BOOKS.pub.id, { stars: 6 })).status, 400);
  assert.equal((await put("member", BOOKS.pub.id, { stars: 4, review: "  Lovely.  " })).status, 200);
  assert.deepEqual((await (await get("member", `/api/ratings/${BOOKS.pub.id}`)).json()).rating, { stars: 4, review: "Lovely.", shared: false });
  assert.equal((await (await get("admin", `/api/ratings/${BOOKS.pub.id}`)).json()).rating, null, "nobody else sees it");
  const list = async (who, q) => (await (await get(who, `/api/books?${q}`)).json()).books;
  assert.equal((await list("member", "")).find((b) => b.id === BOOKS.pub.id).myRating, 4);
  assert.deepEqual((await list("member", "rating=4")).map((b) => b.id), [BOOKS.pub.id]);
  assert.deepEqual(await list("member", "rating=5"), []);
  assert.equal((await list("member", "sort=rating"))[0].id, BOOKS.pub.id, "rated books come first");
  assert.equal((await list("admin", "rating=1")).length, 0, "someone else's rating never counts for you");
  await put("member", BOOKS.pub.id, { stars: null, review: "" });
  assert.equal((await (await get("member", `/api/ratings/${BOOKS.pub.id}`)).json()).rating, null, "empty clears it");
});

test("recommended books: admins pick, everyone sees the row, restricted ones never leak", async () => {
  assert.equal((await send("member", "PUT", `/api/books/${BOOKS.pub.id}/recommended`, { on: true })).status, 403);
  assert.equal((await send("admin", "PUT", `/api/books/${BOOKS.pub.id}/recommended`, { on: "yes" })).status, 400);
  assert.equal((await send("admin", "PUT", `/api/books/${BOOKS.pub.id}/recommended`, { on: true })).status, 200);
  await send("admin", "PUT", `/api/books/${BOOKS.priv.id}/recommended`, { on: true });
  const ids = async (who) => (await (await get(who, "/api/books?recommended=1")).json()).books.map((b) => b.id).sort();
  assert.deepEqual(await ids("member"), [BOOKS.pub.id]);
  assert.ok((await ids("admin")).includes(BOOKS.priv.id));
  await send("admin", "PUT", `/api/books/${BOOKS.pub.id}/recommended`, { on: false });
  await send("admin", "PUT", `/api/books/${BOOKS.priv.id}/recommended`, { on: false });
  assert.deepEqual(await ids("member"), []);
});

test("notes page: all my highlights, only mine, only books I can open, searchable", async () => {
  const t = Math.floor(Date.now() / 1000);
  const add = (id, user, book, color, text, note, at) => db.prepare(
    "INSERT INTO highlights (id, user_id, book_id, cfi, color, text, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(id, user, book, `epubcfi(/6/${id})`, color, text, note, at, at).run();
  await add("hz1", USERS.member.id, BOOKS.pub.id, "yellow", "The quick brown fox", null, t - 30);
  await add("hz2", USERS.member.id, BOOKS.pub.id, "green", "Jumps over", "remember this", t - 20);
  await add("hz3", USERS.member.id, BOOKS.prem.id, "blue", "A premium passage", null, t - 10); // a book the member can't open
  await add("hz4", USERS.admin.id, BOOKS.pub.id, "pink", "Admin only quote", null, t - 5);
  const all = async (who, q = "") => (await (await get(who, `/api/highlights/all${q}`)).json());
  assert.deepEqual((await all("member")).highlights.map((h) => h.id), ["hz2", "hz1"], "newest first; not the admin's; not a book she can't open");
  assert.equal((await all("member")).highlights[0].bookTitle, BOOKS.pub.title);
  assert.deepEqual((await all("member", "?notes=1")).highlights.map((h) => h.id), ["hz2"]);
  assert.deepEqual((await all("member", "?color=yellow")).highlights.map((h) => h.id), ["hz1"]);
  assert.deepEqual((await all("member", "?q=fox")).highlights.map((h) => h.id), ["hz1"]);
  assert.deepEqual((await all("member", "?q=premium")).highlights, []);
  assert.equal((await get(null, "/api/highlights/all")).status, 401);
  await db.prepare("DELETE FROM highlights WHERE id LIKE 'hz%'").run();
});

test("reading goal: yours, this year, sensible numbers", async () => {
  const year = new Date().getUTCFullYear();
  assert.equal((await send("member", "PUT", "/api/stats/goal", { year, books: 0 })).status, 400);
  assert.equal((await send("member", "PUT", "/api/stats/goal", { year: 1999, books: 5 })).status, 400);
  assert.equal((await send("member", "PUT", "/api/stats/goal", { year, books: 24, dailyMinutes: 20 })).status, 200);
  assert.deepEqual(await (await get("member", `/api/stats/goal?year=${year}`)).json(), { year, books: 24, dailyMinutes: 20 });
  assert.equal((await (await get("admin", `/api/stats/goal?year=${year}`)).json()).books, null, "not shared");
  await send("member", "PUT", "/api/stats/goal", { year, books: null, dailyMinutes: null });
  assert.equal((await (await get("member", `/api/stats/goal?year=${year}`)).json()).books, null, "empty removes it");
});

test("library health: admins only, finds what each book is missing", async () => {
  assert.equal((await get("member", "/api/admin/health")).status, 403);
  const add = (id, o) => db.prepare(
    `INSERT INTO books (id, sha256, status, title, sort_title, authors, language, description, series, series_index, format, size_bytes, r2_key, cover_key, added_at, updated_at, visibility)
     VALUES (?,?,'ready',?,?,?,?,?,?,?,'epub',5,?,?,?,?,'public')`).bind(id, sha(id), o.title, o.title.toLowerCase(), o.authors ?? '["Someone"]', o.language === undefined ? "en" : o.language, o.description === undefined ? "Has one" : o.description,
      o.series ?? null, o.index ?? null, `books/${id}`, o.cover ? `covers/${id}` : null, T, T).run();
  await add("hl-bare", { title: "bare_file_name.epub", authors: "[]", language: null, description: null });
  await add("hl-typo", { title: "Zxhealth Typo", language: "Urdoo", cover: true });
  await add("hl-ser", { title: "Zxhealth Series", series: "Zxhs", cover: true });
  await add("hl-fine", { title: "Zxhealth Fine", cover: true });
  const h = await (await get("admin", "/api/admin/health")).json();
  const by = Object.fromEntries(h.checks.map((c) => [c.id, c]));
  const ids = (c) => by[c].books.map((b) => b.id);
  assert.ok(ids("no-cover").includes("hl-bare") && !ids("no-cover").includes("hl-fine"));
  assert.ok(ids("no-author").includes("hl-bare") && !ids("no-author").includes("hl-fine"));
  assert.ok(ids("no-language").includes("hl-bare"));
  assert.ok(ids("odd-language").includes("hl-typo") && !ids("odd-language").includes("hl-fine"));
  assert.ok(ids("series-no-number").includes("hl-ser") && !ids("series-no-number").includes("hl-fine"));
  assert.ok(ids("filename-title").includes("hl-bare"));
  assert.ok(ids("uncategorized").includes("hl-fine"), "none of these are in a category");
  assert.ok(!Object.values(by).some((c) => c.id !== "uncategorized" && c.id !== "no-cover" && c.id !== "no-description" && c.books.some((b) => b.id === "hl-fine")), "a complete book is flagged for nothing else");
  assert.equal(by["no-cover"].count, by["no-cover"].books.length);
  await db.prepare("DELETE FROM books WHERE id LIKE 'hl-%'").run();
});

test("settings that follow you: yours only, newest wins, only known keys", async () => {
  const t0 = Date.now();
  const put = (who, prefs) => send(who, "PUT", "/api/prefs", { prefs });
  const read = async (who) => (await (await get(who, "/api/prefs")).json()).prefs;
  assert.equal((await get(null, "/api/prefs")).status, 401);
  const r = await (await put("member", {
    theme: { v: "dark", t: t0 }, "reader.settings": { v: '{"size":120}', t: t0 },
    "reader.split.bk-public-0001": { v: "on", t: t0 },
    "pin.lock": { v: "1234", t: t0 },                                // not a synced setting
    "library.view": { v: "x".repeat(5000), t: t0 },                  // too big
    "library.group": { v: 5, t: t0 },                                // not text
  })).json();
  assert.equal(r.saved, 3);
  assert.deepEqual(Object.keys(await read("member")).sort(), ["reader.settings", "reader.split.bk-public-0001", "theme"]);
  assert.deepEqual(await read("admin"), {}, "never shared");
  await put("member", { theme: { v: "light", t: t0 - 1000 } });   // an older change from a stale device
  assert.equal((await read("member")).theme.v, "dark", "the newer one stays");
  await put("member", { theme: { v: "light", t: t0 + 1000 } });
  assert.equal((await read("member")).theme.v, "light", "a newer change replaces it");
  await put("member", { theme: { v: null, t: t0 + 2000 } });
  assert.equal((await read("member")).theme.v, null, "clearing is a change too");
  // a person's library name is theirs alone
  await put("member", { "library.name": { v: "Zxmy Shelf", t: t0 } });
  assert.equal((await read("member"))["library.name"].v, "Zxmy Shelf");
  assert.ok(!("library.name" in await read("admin")), "other people never see it");
  await db.prepare("DELETE FROM user_prefs").run();
});

test("invite links: admin makes them, one use, expire, the person picks their own password", async () => {
  assert.equal((await send("member", "POST", "/api/admin/invites", {})).status, 403);
  const made = await (await send("admin", "POST", "/api/admin/invites", { note: "For Sara", days: 7, role: "member", premium: true })).json();
  assert.ok(made.token && made.token.length > 30);
  const list = await (await get("admin", "/api/admin/invites")).json();
  assert.equal(list.invites[0].status, "open");
  assert.ok(!JSON.stringify(list).includes(made.token), "the link itself is never listed again");
  const peek = await get(null, `/api/invite/${made.token}`);
  assert.equal(peek.status, 200);
  assert.equal((await get(null, "/api/invite/not-a-real-link")).status, 404);
  const join = (body, token = made.token) => send(null, "POST", `/api/invite/${token}`, body);
  assert.equal((await join({ email: "nope", password: "a-long-enough-password" })).status, 400);
  assert.equal((await join({ email: "sara@example.test", password: "short" })).status, 400);
  const ok = await join({ name: "Sara", email: "Sara@Example.test", password: "a-long-enough-password" });
  assert.equal(ok.status, 201);
  assert.ok(ok.headers.get("set-cookie")?.includes("sid="), "signed in straight away");
  const u = await db.prepare("SELECT role, premium, can_upload, must_change_password FROM users WHERE email = 'sara@example.test'").first();
  assert.deepEqual({ ...u }, { role: "member", premium: 1, can_upload: 0, must_change_password: 0 });
  assert.equal((await join({ name: "Again", email: "other@example.test", password: "a-long-enough-password" })).status, 404, "works once");
  assert.equal((await get(null, `/api/invite/${made.token}`)).status, 404);
  const second = await (await send("admin", "POST", "/api/admin/invites", {})).json();
  assert.equal((await join({ email: "sara@example.test", password: "a-long-enough-password" }, second.token)).status, 409, "an email already in use");
  assert.equal((await get(null, `/api/invite/${second.token}`)).status, 200, "and the link isn't used up by that");
  // expiry, and taking one back
  const old = await (await send("admin", "POST", "/api/admin/invites", { days: 1 })).json();
  await db.prepare("UPDATE invites SET expires_at = ? WHERE id = ?").bind(T - 10, old.id).run();
  assert.equal((await get(null, `/api/invite/${old.token}`)).status, 404, "expired");
  const gone = await (await send("admin", "POST", "/api/admin/invites", {})).json();
  assert.equal((await send("admin", "DELETE", `/api/admin/invites/${gone.id}`)).status, 200);
  assert.equal((await get(null, `/api/invite/${gone.token}`)).status, 404, "revoked");
  await db.prepare("DELETE FROM users WHERE email = 'sara@example.test'").run();
  await db.prepare("DELETE FROM invites").run();
});

test("new since your last visit: only what's new to you, never your own uploads or what you can't see", async () => {
  await db.prepare("UPDATE users SET library_seen_at = ? WHERE id IN (?, ?)").bind(T + 1, USERS.member.id, USERS.admin.id).run();
  const add = (id, by, vis, at) => db.prepare(
    `INSERT INTO books (id, sha256, status, title, sort_title, authors, format, size_bytes, r2_key, uploaded_by, added_at, updated_at, visibility)
     VALUES (?,?,'ready',?,?,'[]','epub',5,?,?,?,?,?)`).bind(id, sha(id), `Zxnew ${id}`, `zxnew ${id}`, `books/${id}`, by, at, at, vis).run();
  await add("nw-old", null, "public", T - 500);
  await add("nw-pub", null, "public", T + 5);
  await add("nw-mine", USERS.member.id, "public", T + 6);
  await add("nw-priv", null, "private", T + 7);
  const r = await (await get("member", "/api/books/new")).json();
  assert.deepEqual(r.books.map((b) => b.id), ["nw-pub"]);
  assert.equal(r.count, 1);
  assert.ok((await (await get("admin", "/api/books/new")).json()).books.some((b) => b.id === "nw-priv"), "an admin sees the private one too");
  assert.equal((await send("member", "POST", "/api/books/new/seen")).status, 200);
  assert.deepEqual((await (await get("member", "/api/books/new")).json()).books, [], "seen: starts again from now");
  assert.equal((await get(null, "/api/books/new")).status, 401);
  await db.prepare("DELETE FROM books WHERE id LIKE 'nw-%'").run();
});

test("what people read: admins only, counts and no names", async () => {
  assert.equal((await get("member", "/api/admin/popular")).status, 403);
  const day = new Date().toISOString().slice(0, 10);
  await send("member", "POST", "/api/stats/ping", { entries: [{ day, bookId: BOOKS.pub.id, seconds: 600, pages: 5 }] });
  await send("admin", "POST", "/api/stats/ping", { entries: [{ day, bookId: BOOKS.pub.id, seconds: 300 }] });
  const r = await (await get("admin", "/api/admin/popular?days=30")).json();
  const top = r.popular.find((b) => b.id === BOOKS.pub.id);
  assert.equal(top.readers, 2);
  assert.equal(top.seconds, 900);
  assert.ok(!JSON.stringify(r).includes(USERS.member.id), "no one's identity is in it");
  assert.ok(r.unopened.some((b) => b.id === BOOKS.prem.id), "a book nobody opened is listed");
  assert.ok(!r.unopened.some((b) => b.id === BOOKS.pub.id));
  await send("member", "DELETE", "/api/stats"); await send("admin", "DELETE", "/api/stats");
});

test("shared reviews: only when you choose, only for books you can open, no emails, admin can take one down", async () => {
  const put = (who, id, body) => send(who, "PUT", `/api/ratings/${id}`, body);
  const shared = async (who, id) => (await get(who, `/api/ratings/${id}/shared`));
  await put("member", BOOKS.pub.id, { stars: 5, review: "Wonderful", shared: false });
  assert.equal((await (await shared("admin", BOOKS.pub.id)).json()).count, 0, "private by default");
  await put("member", BOOKS.pub.id, { stars: 5, review: "Wonderful", shared: true });
  await put("admin", BOOKS.pub.id, { stars: 3, shared: true });
  const r = await (await shared("premium", BOOKS.pub.id)).json();
  assert.equal(r.count, 2);
  assert.equal(r.average, 4);
  assert.ok(r.reviews.some((x) => x.review === "Wonderful"));
  assert.ok(!JSON.stringify(r).includes("@"), "never an email address");
  assert.equal(r.reviews.find((x) => x.review === "Wonderful").userId, undefined, "only admins see who");
  assert.equal((await shared("member", BOOKS.priv.id)).status, 404, "a book you can't open has no reviews for you");
  const adminView = await (await shared("admin", BOOKS.pub.id)).json();
  const theirs = adminView.reviews.find((x) => x.review === "Wonderful");
  assert.equal((await send("member", "DELETE", `/api/ratings/${BOOKS.pub.id}/shared/${theirs.userId}`)).status, 403);
  assert.equal((await send("admin", "DELETE", `/api/ratings/${BOOKS.pub.id}/shared/${theirs.userId}`)).status, 200);
  assert.equal((await (await shared("premium", BOOKS.pub.id)).json()).reviews.some((x) => x.review === "Wonderful"), false);
  assert.equal((await (await get("member", `/api/ratings/${BOOKS.pub.id}`)).json()).rating.review, "Wonderful", "still theirs, privately");
  await db.prepare("DELETE FROM ratings").run();
});

test("year in reading: your own days and finished books for the year", async () => {
  const year = new Date().getUTCFullYear();
  const day = new Date().toISOString().slice(0, 10);
  await send("member", "POST", "/api/stats/ping", { entries: [{ day, bookId: BOOKS.pub.id, seconds: 120, pages: 4 }] });
  const r = await (await get("member", `/api/stats/year?year=${year}`)).json();
  assert.equal(r.days[0].seconds, 120);
  assert.equal(r.books[0].id, BOOKS.pub.id);
  assert.equal((await get("member", "/api/stats/year?year=abc")).status, 400);
  assert.equal((await (await get("admin", `/api/stats/year?year=${year}`)).json()).days.length, 0, "not shared");
  await send("member", "DELETE", "/api/stats");
});

test("upload approval: a non-admin's upload is hidden from everyone but its uploader and admins until approved", async () => {
  const body = `zxapproval-${Math.random()}`;
  const reg = await send("uploader", "POST", "/api/books", { sha256: sha(body), format: "epub", sizeBytes: body.length, title: "Zxapproval Tome", authors: ["U. Ploader"], language: "Urdu" });
  assert.equal(reg.status, 201, await reg.clone().text());
  const { id } = await reg.json();
  assert.equal((await get("uploader", `/api/books/${id}/file`, { method: "PUT", body })).status, 200);
  const done = await (await send("uploader", "POST", `/api/books/${id}/commit`, { title: "Zxapproval Tome" })).json();
  assert.equal(done.approved, false);
  const ids = async (who, path = "/api/books") => (await (await get(who, path)).json()).books.map((b) => b.id);
  for (const who of ["member", "premium", "grantee"]) {
    assert.ok(!(await ids(who)).includes(id), `${who}: not in the library`);
    assert.ok(!(await ids(who, "/api/books?q=Zxapproval")).includes(id), `${who}: not in search`);
    assert.equal((await get(who, `/api/books/${id}`)).status, 404, `${who}: no detail page`);
    const f = await get(who, `/files/${id}`); assert.equal(f.status, 404, `${who}: no file`); await f.arrayBuffer();
    assert.ok(!(await ids(who, "/api/books/new")).includes(id), `${who}: not in "new"`);
    assert.ok(!(await (await get(who, "/api/books/languages")).json()).languages.some((l) => l.code === "ur"), `${who}: its language isn't counted`);
  }
  assert.ok((await ids("uploader")).includes(id), "its uploader sees it");
  assert.equal((await (await get("uploader", `/api/books/${id}`)).json()).book.approved, false, "and knows it's waiting");
  assert.ok((await ids("admin")).includes(id), "admins see it");
  assert.equal((await get("member", "/api/admin/approvals")).status, 403);
  const waiting = await (await get("admin", "/api/admin/approvals")).json();
  assert.ok(waiting.books.some((b) => b.id === id));
  assert.equal((await (await get("admin", "/api/admin/approvals/count")).json()).count >= 1, true);
  assert.equal((await send("uploader", "POST", "/api/admin/approvals/approve", { bookIds: [id] })).status, 403, "the uploader can't approve their own");
  assert.equal((await (await send("admin", "POST", "/api/admin/approvals/approve", { bookIds: [id] })).json()).approved, 1);
  assert.ok((await ids("member")).includes(id), "visible to everyone once approved");
  assert.equal((await get("member", `/api/books/${id}`)).status, 200);
  // an admin's own upload is published straight away
  const body2 = `zxapproval2-${Math.random()}`;
  const id2 = (await (await send("admin", "POST", "/api/books", { sha256: sha(body2), format: "epub", sizeBytes: body2.length, title: "Zxapproval Admin" })).json()).id;
  await get("admin", `/api/books/${id2}/file`, { method: "PUT", body: body2 });
  assert.equal((await (await send("admin", "POST", `/api/books/${id2}/commit`, {})).json()).approved, true);
  assert.ok((await ids("member")).includes(id2));
  await send("admin", "DELETE", `/api/books/${id}`); await send("admin", "DELETE", `/api/books/${id2}`);
});

test("duplicate finder: admins only; same title + overlapping author, never other volumes or other authors", async () => {
  assert.equal((await get("member", "/api/admin/duplicates")).status, 403);
  const add = (id, title, authors, idx = null, fmt = "pdf") => db.prepare(
    `INSERT INTO books (id, sha256, status, title, sort_title, authors, series_index, format, size_bytes, r2_key, uploaded_by, added_at, updated_at, visibility)
     VALUES (?,?,'ready',?,?,?,?,?,5,?,NULL,?,?,'public')`).bind(id, sha(id), title, title.toLowerCase(), JSON.stringify(authors), idx, fmt, `books/${id}`, T, T).run();
  await add("dup-a", "The Zxdup Book", ["J. R. Tolkien"], null, "epub");
  await add("dup-b", "Zxdup Book (2nd edition)", ["Tolkien, J."], null, "pdf");
  await add("dup-c", "Zxdup Book", ["Someone Else"]);
  await add("dup-d", "Zxvol", ["Ann Writer"], 1);
  await add("dup-e", "Zxvol", ["Ann Writer"], 2);
  const groups = (await (await get("admin", "/api/admin/duplicates")).json()).groups;
  const ids = groups.map((g) => g.map((c) => c.id).sort().join());
  assert.ok(ids.includes("dup-a,dup-b"), "same book in two formats is found");
  assert.ok(!ids.some((g) => g.includes("dup-c")), "a different author is not a duplicate");
  assert.ok(!ids.some((g) => g.includes("dup-d")), "volumes 1 and 2 are not duplicates");
  await db.prepare("DELETE FROM books WHERE id LIKE 'dup-%'").run();
});

test("book requests: members see only their own; only admins answer or count them", async () => {
  const mk = await send("member", "POST", "/api/requests", { title: "Zxwanted Book", author: "Someone" });
  assert.equal(mk.status, 201);
  assert.equal((await send("member", "POST", "/api/requests", { title: "   " })).status, 400);
  const mine = (await (await get("member", "/api/requests")).json()).requests;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].requester, undefined, "a member's own list doesn't need requester details");
  // another member sees nothing of it, even when asking for everything
  assert.deepEqual((await (await get("premium", "/api/requests?scope=all")).json()).requests, []);
  assert.equal((await text(await get("premium", "/api/requests"))).includes("Zxwanted"), false);
  // admin sees everyone's, with the requester
  const all = (await (await get("admin", "/api/requests?scope=all")).json()).requests;
  assert.equal(all.length, 1);
  assert.ok(all[0].requester);
  assert.equal((await (await get("admin", "/api/requests/open-count")).json()).count, 1);
  assert.equal((await (await get("member", "/api/requests/open-count")).json()).count, 0);
  const id = mine[0].id;
  assert.equal((await send("member", "PATCH", `/api/requests/${id}`, { status: "added" })).status, 403);
  assert.equal((await send("premium", "DELETE", `/api/requests/${id}`)).status, 404, "someone else can't withdraw it");
  assert.equal((await send("admin", "PATCH", `/api/requests/${id}`, { status: "declined", adminNote: "Not available" })).status, 200);
  const after = (await (await get("member", "/api/requests")).json()).requests[0];
  assert.equal(after.status, "declined");
  assert.equal(after.adminNote, "Not available");
  assert.equal((await send("member", "DELETE", `/api/requests/${id}`)).status, 404, "only open requests can be withdrawn");
  assert.equal((await send("admin", "DELETE", `/api/requests/${id}`)).status, 200);
});

test("metadata lookup: uploaders only, input checked, results shaped", async () => {
  assert.equal((await get("member", "/api/lookup?title=x")).status, 403);
  assert.equal((await get(null, "/api/lookup?title=x")).status, 401);
  assert.equal((await get("uploader", "/api/lookup")).status, 400);
  const r = await (await get("uploader", "/api/lookup?title=Zxlookup&author=Ann")).json();
  assert.deepEqual(r.results.map((x) => x.source), ["google", "openlibrary", "openlibrary"]);
  assert.equal(r.results[0].description, "From Google.", "markup is stripped from descriptions");
  assert.equal(r.results[0].language, "en");
  const ol = r.results[1];
  assert.equal(ol.title, "Zxlookup: A Tale");
  assert.deepEqual(ol.authors, ["Ann Author"]);
  assert.equal(ol.language, "en");
  assert.equal(ol.key, "/works/OL1W");
  assert.equal(r.results[2].language, null, "ambiguous languages are not guessed");
  assert.equal(r.results[2].key, null, "an unexpected key is never passed on");
  // one source failing doesn't lose the others
  const part = await (await get("uploader", "/api/lookup?title=Zxfail")).json();
  assert.deepEqual(part.failed, ["google"]);
  assert.ok(part.results.length > 0);
  assert.deepEqual(await (await get("uploader", "/api/lookup/sources")).json(), { openlibrary: true, google: true });
  const d = await (await get("uploader", "/api/lookup/description?key=/works/OL1W")).json();
  assert.equal(d.description, "A long story.");
  assert.equal((await get("uploader", "/api/lookup/description?key=/etc/passwd")).status, 400);
  assert.equal((await get("admin", "/api/lookup?isbn=978-0-00-000000-2")).status, 200);
});

test("bulk categories: admins change any book, uploaders only their own, members nothing", async () => {
  await db.prepare(`INSERT INTO books (id, sha256, status, title, sort_title, authors, format, size_bytes, r2_key, uploaded_by, added_at, updated_at, visibility)
                    VALUES ('bk-own-0009', ?, 'ready', 'Zxown Tome', 'zxown tome', '[]', 'epub', 5, 'books/own.epub', ?, ?, ?, 'public')`).bind(sha("own"), USERS.uploader.id, T, T).run();
  await db.prepare("INSERT INTO categories (id, name, created_at) VALUES ('cat-2','Zxbulk',?)").bind(T).run();
  const cats = async (id) => (await db.prepare("SELECT category_id FROM book_categories WHERE book_id = ?").bind(id).all()).results.map((r) => r.category_id).sort();
  assert.equal((await send("member", "POST", "/api/books/bulk-categories", { bookIds: [BOOKS.pub.id], add: ["cat-2"] })).status, 403);
  // uploader: own book changes, someone else's is skipped
  const up = await (await send("uploader", "POST", "/api/books/bulk-categories", { bookIds: ["bk-own-0009", BOOKS.pub.id], add: ["cat-2"] })).json();
  assert.deepEqual([up.updated, up.skipped], [1, 1]);
  assert.deepEqual(await cats("bk-own-0009"), ["cat-2"]);
  assert.ok(!(await cats(BOOKS.pub.id)).includes("cat-2"));
  // admin: any ready book (not drafts), several categories added in one go, harmless repeats
  const ad = await (await send("admin", "POST", "/api/books/bulk-categories", { bookIds: [BOOKS.pub.id, BOOKS.priv.id, BOOKS.draft.id, "no-such-book"], add: ["cat-2", "cat-1", "no-such-cat"] })).json();
  assert.deepEqual([ad.updated, ad.skipped], [2, 2]);
  assert.deepEqual(await cats(BOOKS.priv.id), ["cat-1", "cat-2"]);
  assert.deepEqual(await cats(BOOKS.draft.id), []);
  assert.equal((await send("admin", "POST", "/api/books/bulk-categories", { bookIds: [BOOKS.pub.id], add: ["cat-2"] })).status, 200);
  // removing
  await send("admin", "POST", "/api/books/bulk-categories", { bookIds: [BOOKS.pub.id, BOOKS.priv.id, "bk-own-0009"], remove: ["cat-2"] });
  assert.ok(!(await cats(BOOKS.priv.id)).includes("cat-2"));
  assert.deepEqual(await cats("bk-own-0009"), []);
  assert.equal((await send("admin", "POST", "/api/books/bulk-categories", { bookIds: [], add: ["cat-2"] })).status, 400);
  // more than D1's 100-value limit in one request still works
  const many = Array.from({ length: 300 }, (_, i) => `bk-none-${i}`).concat(BOOKS.pub.id);
  assert.equal((await send("admin", "POST", "/api/books/bulk-categories", { bookIds: many, add: ["cat-2"] })).status, 200);
  await db.prepare("DELETE FROM books WHERE id = 'bk-own-0009'").run();
  await db.prepare("DELETE FROM book_categories WHERE category_id = 'cat-2'").run();
  await db.prepare("DELETE FROM categories WHERE id = 'cat-2'").run();
});

test("highlight of the day: mine only, only books I can open, steady through the day", async () => {
  const ins = (id, user, book, text) => db.prepare(
    "INSERT INTO highlights (id, user_id, book_id, cfi, color, text, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(id, user, book, `epubcfi(/6/${id})`, "yellow", text, null, T, T).run();
  const daily = async (who, day = "2026-12-15") => (await (await get(who, `/api/highlights/daily?day=${day}`)).json());
  assert.equal((await daily("member")).highlight, null, "nothing yet");
  await ins("hd-secret", USERS.member.id, BOOKS.priv.id, "Zxsecret passage"); // a book she can't open
  await ins("hd-admin", USERS.admin.id, BOOKS.pub.id, "admin's own");
  assert.equal((await daily("member")).highlight, null, "other people's and unreachable ones never show");
  await ins("hd-1", USERS.member.id, BOOKS.pub.id, "first");
  await ins("hd-2", USERS.member.id, BOOKS.pub.id, "second");
  const a = (await daily("member")).highlight, b = (await daily("member")).highlight;
  assert.ok(["hd-1", "hd-2"].includes(a.id) && a.bookTitle === BOOKS.pub.title);
  assert.equal(a.id, b.id, "the same one all day");
  assert.equal((await get("member", "/api/highlights/daily?day=nope")).status, 400);
  assert.equal((await get(null, "/api/highlights/daily?day=2026-12-15")).status, 401);
  await db.prepare("DELETE FROM highlights WHERE id LIKE 'hd-%'").run();
});

test("discover: random unread books, never ones I can't see or have started", async () => {
  const ids = async (who) => (await (await get(who, "/api/books/discover")).json()).books.map((b) => b.id);
  const body = await assertNoLeak(await get("member", "/api/books/discover"), BOOKS.prem, BOOKS.priv, BOOKS.draft);
  assert.ok(body.includes(BOOKS.pub.id), "an unread public book is offered");
  await db.prepare("INSERT INTO progress (user_id, book_id, locator, percent, updated_at) VALUES (?,?,?,?,?)").bind(USERS.member.id, BOOKS.pub.id, "x", 0.1, T).run();
  assert.ok(!(await ids("member")).includes(BOOKS.pub.id), "a book I've started is not offered");
  assert.ok((await ids("admin")).includes(BOOKS.pub.id), "but it is still offered to others");
  await db.prepare("DELETE FROM progress WHERE user_id = ? AND book_id = ?").bind(USERS.member.id, BOOKS.pub.id).run();
  assert.equal((await get(null, "/api/books/discover")).status, 401);
});

test("achievement counts: only my own highlights, notes and ratings", async () => {
  const ins = (id, user, note) => db.prepare(
    "INSERT INTO highlights (id, user_id, book_id, cfi, color, text, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(id, user, BOOKS.pub.id, `epubcfi(/6/${id})`, "yellow", "t", note, T, T).run();
  await ins("ha-1", USERS.member.id, null);
  await ins("ha-2", USERS.member.id, "a note");
  await ins("ha-3", USERS.admin.id, "not hers");
  const made = async (who) => (await (await get(who, "/api/stats?yearStart=0")).json()).made;
  assert.deepEqual(await made("member"), { highlights: 2, notes: 1, ratings: 0, journal: 0, smart: 0, seriesDone: 0 });
  assert.equal((await made("admin")).highlights, 1);
  await send("member", "POST", "/api/journal", { bookId: BOOKS.pub.id, body: "an entry" });
  await send("member", "POST", "/api/smart", { name: "Mine", filters: { state: "unread" } });
  const m2 = await made("member");
  assert.equal(m2.journal, 1);
  assert.equal(m2.smart, 1);
  assert.equal((await made("admin")).journal, 0, "other people's don't count");
  await db.prepare("DELETE FROM journal_entries WHERE user_id = ?").bind(USERS.member.id).run();
  await db.prepare("DELETE FROM smart_collections WHERE user_id = ?").bind(USERS.member.id).run();
  await db.prepare("DELETE FROM highlights WHERE id LIKE 'ha-%'").run();
});

test("smart collections: mine only, live counts that respect access, reading-state filter", async () => {
  const mk = async (who, name, filters) => (await send(who, "POST", "/api/smart", { name, filters }));
  assert.equal((await mk("member", "Empty", {})).status, 400, "needs at least one filter");
  assert.equal((await mk("member", "", { state: "unread" })).status, 400, "needs a name");
  assert.equal((await mk("member", "Junk", { state: "bogus", evil: "x" })).status, 400, "unknown filters are dropped, leaving nothing");
  const made = await (await mk("member", "My unread", { state: "unread" })).json();
  const list = async (who) => (await (await get(who, "/api/smart")).json()).collections;
  const find = async (who) => (await list(who)).find((x) => x.id === made.id);
  // the member can open only the public book among the three (+ the pending draft is never ready)
  assert.equal((await find("member")).count, 1);
  assert.equal((await find("member")).filters.state, "unread");
  assert.equal(await find("admin"), undefined, "other people never see it");
  await assertNoLeak(await get("member", "/api/smart"), BOOKS.prem, BOOKS.priv, BOOKS.draft);
  // starting the book takes it out of "unread" for her, and the books list agrees
  await db.prepare("INSERT INTO progress (user_id, book_id, locator, percent, updated_at) VALUES (?,?,?,?,?)").bind(USERS.member.id, BOOKS.pub.id, "x", 0.2, T).run();
  assert.equal((await find("member")).count, 0);
  const unread = await (await get("member", "/api/books?state=unread")).json();
  const reading = await (await get("member", "/api/books?state=reading")).json();
  assert.ok(!unread.books.some((b) => b.id === BOOKS.pub.id));
  assert.ok(reading.books.some((b) => b.id === BOOKS.pub.id));
  assert.equal((await send("admin", "DELETE", `/api/smart/${made.id}`)).status, 200); // deletes nothing: not hers
  assert.ok(await find("member"));
  assert.equal((await send("admin", "PATCH", `/api/smart/${made.id}`, { name: "Hijack" })).status, 404);
  assert.equal((await send("member", "PATCH", `/api/smart/${made.id}`, { name: "Renamed" })).status, 200);
  assert.equal((await find("member")).name, "Renamed");
  assert.equal((await send("member", "DELETE", `/api/smart/${made.id}`)).status, 200);
  assert.equal(await find("member"), undefined);
  assert.equal((await get(null, "/api/smart")).status, 401);
  await db.prepare("DELETE FROM progress WHERE user_id = ? AND book_id = ?").bind(USERS.member.id, BOOKS.pub.id).run();
});

test("reading journal: private to its owner, only for books I can open", async () => {
  const add = (who, bookId, body, percent) => send(who, "POST", "/api/journal", { bookId, body, percent });
  assert.equal((await add("member", BOOKS.priv.id, "sneaky")).status, 404, "not on a book she can't open");
  assert.equal((await add("member", BOOKS.pub.id, "   ")).status, 400, "needs some text");
  const made = await (await add("member", BOOKS.pub.id, "Loved the opening", 0.25)).json();
  assert.equal(made.entry.percent, 0.25);
  const mine = async (who) => (await (await get(who, `/api/journal?bookId=${BOOKS.pub.id}`)).json()).entries;
  assert.equal((await mine("member")).length, 1);
  assert.equal((await mine("admin")).length, 0, "nobody else sees it");
  assert.equal((await send("admin", "PATCH", `/api/journal/${made.entry.id}`, { body: "hijack" })).status, 404);
  assert.equal((await send("admin", "DELETE", `/api/journal/${made.entry.id}`)).status, 200); // deletes nothing: not theirs
  assert.equal((await mine("member")).length, 1);
  assert.equal((await send("member", "PATCH", `/api/journal/${made.entry.id}`, { body: "Changed my mind" })).status, 200);
  assert.equal((await mine("member"))[0].body, "Changed my mind");
  assert.equal((await send("member", "DELETE", `/api/journal/${made.entry.id}`)).status, 200);
  assert.equal((await mine("member")).length, 0);
  assert.equal((await get(null, `/api/journal?bookId=${BOOKS.pub.id}`)).status, 401);
});

test("journal across books: only mine, only books I can open, searchable, paged", async () => {
  const ins = (id, user, book, body, at) => db.prepare("INSERT INTO journal_entries (id, user_id, book_id, body, percent, created_at, updated_at) VALUES (?,?,?,?,?,?,?)").bind(id, user, book, body, null, at, at).run();
  await ins("jz1", USERS.member.id, BOOKS.pub.id, "The quick brown fox", T - 30);
  await ins("jz2", USERS.member.id, BOOKS.pub.id, "Jumps over", T - 20);
  await ins("jz3", USERS.member.id, BOOKS.prem.id, "A premium thought", T - 10); // a book the member can't open
  await ins("jz4", USERS.admin.id, BOOKS.pub.id, "Admin only", T - 5);
  const all = async (who, q = "") => (await (await get(who, `/api/journal/all${q}`)).json());
  assert.deepEqual((await all("member")).entries.map((e) => e.id), ["jz2", "jz1"], "newest first; not the admin's; not a book she can't open");
  assert.equal((await all("member")).entries[0].bookTitle, BOOKS.pub.title);
  assert.deepEqual((await all("member", "?q=fox")).entries.map((e) => e.id), ["jz1"]);
  assert.deepEqual((await all("member", "?q=premium")).entries, []);
  assert.equal((await all("member")).next, null);
  assert.equal((await get(null, "/api/journal/all")).status, 401);
  await db.prepare("DELETE FROM journal_entries WHERE id LIKE 'jz%'").run();
});

test("completed series: every volume read and none missing, only books I can see", async () => {
  const addBook = (id, series, idx, vis = "public") => db.prepare(
    `INSERT INTO books (id, sha256, status, title, sort_title, authors, series, series_index, format, size_bytes, r2_key, cover_key, uploaded_by, added_at, updated_at, visibility)
     VALUES (?,?,?,?,?,?,?,?,'epub',5,?,?,?,?,?,?)`).bind(id, sha(id), "ready", id, id, '["A"]', series, idx, `books/${id}.epub`, null, null, T, T, vis).run();
  const read = (id, pct) => db.prepare("INSERT INTO progress (user_id, book_id, locator, percent, updated_at) VALUES (?,?,?,?,?)").bind(USERS.member.id, id, "x", pct, T).run();
  const done = async () => (await (await get("member", "/api/stats?yearStart=0")).json()).made.seriesDone;
  await addBook("sr-a1", "Zxfull", 1); await addBook("sr-a2", "Zxfull", 2);   // complete and finished
  await addBook("sr-b1", "Zxgap", 1); await addBook("sr-b3", "Zxgap", 3);     // volume 2 missing
  await addBook("sr-c1", "Zxhalf", 1); await addBook("sr-c2", "Zxhalf", 2);   // volume 2 not finished
  await addBook("sr-d1", "Zxhid", 1); await addBook("sr-d2", "Zxhid", 2, "private"); // volume 2 hidden from her
  for (const id of ["sr-a1", "sr-a2", "sr-b1", "sr-b3", "sr-c1", "sr-d1"]) await read(id, 1);
  await read("sr-c2", 0.4);
  assert.equal(await done(), 1, "only the complete, finished series: not the gap, the unfinished volume, or the one with a single volume visible to her");
  await db.prepare("DELETE FROM progress WHERE book_id LIKE 'sr-%'").run();
  await db.prepare("DELETE FROM books WHERE id LIKE 'sr-%'").run();
});

test("place marker: one per book, mine only, only on books I can open, valid locators only", async () => {
  const put = (who, bookId, locator, percent = 0.4) => send(who, "PUT", "/api/marker", { bookId, locator, percent });
  const mine = async (who) => (await (await get(who, `/api/marker?bookId=${BOOKS.pub.id}`)).json()).marker;
  assert.equal(await mine("member"), null, "none yet");
  assert.equal((await put("member", BOOKS.priv.id, "epubcfi(/6/4!/4/2,/1:3,/1:8)")).status, 404, "not on a book she can't open");
  assert.equal((await put("member", BOOKS.pub.id, "javascript:alert(1)")).status, 400, "junk is refused");
  assert.equal((await put("member", BOOKS.pub.id, "pin:i:3:1.5:0.2")).status, 400, "fractions stay inside the page");
  assert.equal((await put("member", BOOKS.pub.id, "epubcfi(/6/4!/4/2,/1:3,/1:8)", 0.25)).status, 200);
  assert.equal((await mine("member")).locator, "epubcfi(/6/4!/4/2,/1:3,/1:8)");
  assert.equal(await mine("admin"), null, "nobody else sees it");
  assert.equal((await put("member", BOOKS.pub.id, "pin:s:12:0.3125:0.5", 0.5)).status, 200, "moving it replaces it");
  const m = await mine("member");
  assert.equal(m.locator, "pin:s:12:0.3125:0.5");
  assert.equal(m.percent, 0.5);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM place_markers WHERE user_id = ?").bind(USERS.member.id).first()).n, 1, "still just one");
  assert.equal((await send("admin", "DELETE", `/api/marker?bookId=${BOOKS.pub.id}`)).status, 200); // deletes nothing: not hers
  assert.ok(await mine("member"));
  assert.equal((await send("member", "DELETE", `/api/marker?bookId=${BOOKS.pub.id}`)).status, 200);
  assert.equal(await mine("member"), null);
  assert.equal((await get(null, `/api/marker?bookId=${BOOKS.pub.id}`)).status, 401);
});

test("shared links: a preview only for books everybody can see, and a public cover only for those", async () => {
  const page = async (path) => await (await get(null, path)).text();
  // a public, published book: its title, description and cover are in the page head
  const bucket = await mf.getR2Bucket("BUCKET");
  for (const bk of [BOOKS.pub, BOOKS.prem]) await bucket.put(`covers/${bk.id}.webp`, "img");
  await db.prepare("UPDATE books SET description = ?, cover_key = ? WHERE id = ?").bind("<p>A <b>great</b> story</p>", `covers/${BOOKS.pub.id}.webp`, BOOKS.pub.id).run();
  await bump(); // a write made behind the app's back (not through the API) has to tell the cache
  const pub = await page(`/book/${BOOKS.pub.id}`);
  assert.ok(pub.includes(`og:title" content="${BOOKS.pub.title}`), "public book title is previewed");
  assert.ok(pub.includes("A great story"), "markup is stripped from the description");
  assert.ok(pub.includes(`/preview/${BOOKS.pub.id}.jpg`), "its cover is offered, as the preview picture");
  assert.ok(pub.includes("app"), "it is still the app page");
  // restricted, hidden, unpublished and unknown books show nothing about themselves
  for (const b of [BOOKS.prem, BOOKS.priv, BOOKS.draft]) {
    const html = await page(`/book/${b.id}`);
    assert.ok(!html.includes(b.title) && !html.includes("og:title"), `no preview for ${b.id}`);
  }
  assert.ok(!(await page("/book/does-not-exist")).includes("og:title"));
  for (const path of ["/book/does-not-exist", `/book/${BOOKS.prem.id}`, `/book/${BOOKS.pub.id}`, "/bundle/nope"]) {
    const r = await get(null, path);
    assert.equal(r.status, 200, `${path} serves the app page`);
    assert.match(r.headers.get("content-type") ?? "", /text\/html/);
  }
  // a public cover can be fetched without signing in; restricted ones can't
  await db.prepare("UPDATE books SET cover_key = ? WHERE id = ?").bind(`covers/${BOOKS.prem.id}.webp`, BOOKS.prem.id).run();
  assert.equal((await get(null, `/covers/${BOOKS.pub.id}`)).status, 200);
  assert.equal((await get(null, `/preview/${BOOKS.pub.id}.jpg`)).status, 200, "the preview picture needs no login for a public book");
  assert.equal((await get(null, `/preview/${BOOKS.prem.id}.jpg`)).status, 404, "…but not for a restricted one");
  assert.equal((await get(null, `/preview/${BOOKS.draft.id}.jpg`)).status, 404);
  assert.equal((await get(null, `/covers/${BOOKS.prem.id}`)).status, 401);
  assert.equal((await get(null, `/covers/${BOOKS.priv.id}`)).status, 401);
  assert.equal((await get("member", `/covers/${BOOKS.prem.id}`)).status, 404, "signed-in people still go through the access check");
  assert.equal((await get("premium", `/covers/${BOOKS.prem.id}`)).status, 200);
  // bundles: a public bundle is previewed, a private one is not; a series shows only its public volumes
  const bn = await page("/bundle/bn-open");
  assert.ok(bn.includes("Zxopen Bundle"), "public bundle title");
  assert.ok(!bn.includes(BOOKS.priv.title) && !bn.includes(BOOKS.prem.title), "never the restricted volumes");
  assert.ok(!(await page("/bundle/bn-hidden")).includes("Zxhidden"), "private bundle is not previewed");
  const key = Buffer.from("zxsaga").toString("base64url");
  const series = await page(`/bundle/s.${key}`);
  assert.ok(series.includes("Zxsaga") && series.includes("1 volume"), "series counts only its public volume");
  assert.ok(!series.includes(BOOKS.priv.title) && !series.includes(BOOKS.prem.title));
  await db.prepare("UPDATE books SET description = NULL WHERE id = ?").bind(BOOKS.pub.id).run();
  await db.prepare("UPDATE books SET cover_key = ? WHERE id IN (?,?)").bind(null, BOOKS.pub.id, BOOKS.prem.id).run();
});

test("lists shared with chosen people: only they see it, they can add books, never a restricted one, only the owner manages it", async () => {
  // the admin's private list, shared with the member only
  await db.prepare("INSERT INTO shelves (id, user_id, name, created_at, is_public, premium_only) VALUES ('sh-people', ?, 'Zxpeople', 1, 0, 0)").bind(USERS.admin.id).run();
  await db.prepare("INSERT INTO shelf_books (shelf_id, book_id, added_at) VALUES ('sh-people', ?, 1)").bind(BOOKS.prem.id).run();
  // nobody is chosen yet: invisible to everyone but the owner
  assert.equal((await get("member", "/api/lists/sh-people")).status, 404);

  // only the owner can see the member directory and change it; the directory never carries emails
  const dir = await get("admin", "/api/lists/sh-people/members");
  assert.equal(dir.status, 200);
  const dirBody = await dir.text();
  assert.ok(!dirBody.includes("@"), "directory has no email addresses");
  assert.ok(!dirBody.includes(USERS.disabled.id) && !dirBody.includes(USERS.admin.id), "no disabled users, not the owner");
  assert.equal((await get("member", "/api/lists/sh-people/members")).status, 404);
  assert.equal((await send("member", "PUT", `/api/lists/sh-people/members/${USERS.member.id}`)).status, 404, "a member can't invite themselves");
  assert.equal((await send("admin", "PUT", `/api/lists/sh-people/members/${USERS.disabled.id}`)).status, 404, "disabled users can't be chosen");
  assert.equal((await send("admin", "PUT", `/api/lists/sh-people/members/${USERS.admin.id}`)).status, 400, "not yourself");

  assert.equal((await send("admin", "PUT", `/api/lists/sh-people/members/${USERS.member.id}`)).status, 200);
  // the chosen member sees it (without the restricted book); others still don't
  const one = await (await get("member", "/api/lists/sh-people")).json();
  assert.equal(one.list.canEdit, true);
  assert.equal(one.list.mine, false);
  await assertNoLeak(await get("member", "/api/lists/sh-people/books"), BOOKS.prem, BOOKS.priv);
  assert.ok((await (await get("member", "/api/lists/public")).json()).lists.some((l) => l.id === "sh-people" && l.withMe));
  assert.equal((await get("grantee", "/api/lists/sh-people")).status, 404);
  assert.ok(!(await (await get("grantee", "/api/lists/public")).json()).lists.some((l) => l.id === "sh-people"));

  // they can add a book they can see, not one they can't, and not manage the list
  assert.equal((await send("member", "PUT", `/api/lists/sh-people/books/${BOOKS.pub.id}`)).status, 200);
  assert.equal((await send("member", "PUT", `/api/lists/sh-people/books/${BOOKS.prem.id}`)).status, 404);
  assert.ok((await (await get("member", "/api/lists/sh-people/books")).json()).books.some((b) => b.id === BOOKS.pub.id));
  assert.ok((await (await get("member", "/api/lists?withShared=1")).json()).lists.some((l) => l.id === "sh-people" && l.by));
  assert.ok(!(await (await get("member", "/api/lists")).json()).lists.some((l) => l.id === "sh-people"), "my own lists stay mine");
  assert.equal((await send("member", "PATCH", "/api/lists/sh-people", { name: "Hijack" })).status, 404);
  assert.equal((await send("member", "DELETE", "/api/lists/sh-people")).status, 200); // silently scoped to own lists
  assert.ok(await db.prepare("SELECT 1 FROM shelves WHERE id = 'sh-people'").first(), "a member's delete did nothing");
  assert.equal((await send("member", "DELETE", `/api/lists/sh-people/members/${USERS.member.id}`)).status, 404);

  // someone else who wasn't chosen can't add to it
  assert.equal((await send("grantee", "PUT", `/api/lists/sh-people/books/${BOOKS.pub.id}`)).status, 404);

  // removing them, or disabling the owner, closes it again
  assert.equal((await send("admin", "DELETE", `/api/lists/sh-people/members/${USERS.member.id}`)).status, 200);
  assert.equal((await get("member", "/api/lists/sh-people")).status, 404);
  await db.prepare("DELETE FROM shelves WHERE id = 'sh-people'").run();
});

test("deploy version: signed-in people only", async () => {
  assert.equal((await get(null, "/api/version")).status, 401);
  assert.equal((await get("member", "/api/version")).status, 200);
});

test("sign-in throttling: per email and address, per email from anywhere, per address across emails (IPv6 by /64)", async () => {
  const login = (email, ip, password = "wrong-password-1") => get(null, "/api/auth/login", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify({ email, password }) });
  // the usual: 5 wrong tries from one address, then it is closed to that address for that email
  for (let i = 0; i < 5; i++) assert.equal((await login("zx1@example.test", "10.9.0.1")).status, 401);
  assert.equal((await login("zx1@example.test", "10.9.0.1")).status, 429);
  assert.equal((await login("zx1@example.test", "10.9.0.2")).status, 401, "another address isn't affected yet");

  // many addresses against one account: closed after 30 wrong tries in total
  for (let i = 0; i < 30; i++) await login("zx2@example.test", `10.9.1.${i + 1}`);
  assert.equal((await login("zx2@example.test", "10.9.2.1")).status, 429, "a fresh address is refused for that account");
  assert.equal((await login("zx3@example.test", "10.9.2.1")).status, 401, "other accounts are fine");

  // one address spraying many accounts: closed after 40; IPv6 addresses in one /64 count as one
  for (let i = 0; i < 40; i++) await login(`zxspray${i}@example.test`, `2001:db8:1:2::${(i + 1).toString(16)}`);
  assert.equal((await login("zxspray99@example.test", "2001:db8:1:2:aaaa:bbbb:cccc:1")).status, 429);
  assert.equal((await login("zxspray99@example.test", "2001:db8:1:3::1")).status, 401, "a different /64 is separate");

  // absurd sizes are refused outright (and cost nothing)
  assert.equal((await login("zx4@example.test", "10.9.3.1", "x".repeat(2000))).status, 401);
  assert.equal((await login(`${"a".repeat(300)}@example.test`, "10.9.3.1")).status, 401);
  assert.equal((await send("member", "POST", "/api/auth/change-password", { current: "x", next: "y".repeat(2000) })).status, 400);
  await db.prepare("DELETE FROM login_attempts").run();
});

test("list sharing picker never shows any part of an email address", async () => {
  await db.prepare("INSERT INTO users (id, email, name, password_hash, role, premium, can_upload, disabled, created_at, updated_at) VALUES ('u-noname','zxghost.person@example.test',NULL,'x','member',0,0,0,1,1)").run();
  await db.prepare("INSERT INTO shelves (id, user_id, name, created_at, is_public, premium_only) VALUES ('sh-nm', ?, 'Zxnm', 1, 0, 0)").bind(USERS.member.id).run();
  const body = await text(await get("member", "/api/lists/sh-nm/members"));
  assert.ok(!body.includes("zxghost") && !body.includes("@"), body);
  assert.ok(body.includes("A member"));
  await db.prepare("DELETE FROM shelves WHERE id = 'sh-nm'").run();
  await db.prepare("DELETE FROM users WHERE id = 'u-noname'").run();
});

test("bulk edits: an uploader can't touch an upload an admin has made private to them", async () => {
  const T = 1;
  await db.prepare(`INSERT INTO books (id, sha256, status, title, sort_title, authors, format, size_bytes, r2_key, uploaded_by, added_at, updated_at, visibility)
    VALUES ('zxbp-1','zxbp-1','ready','Zxbp one','zxbp one','["A"]','epub',5,'books/zxbp-1',?,?,?,'private')`).bind(USERS.uploader.id, T, T).run();
  const r = await (await send("uploader", "POST", "/api/books/bulk-edit", { bookIds: ["zxbp-1"], language: "Urdu" })).json();
  assert.equal(r.updated, 0);
  const c = await (await send("uploader", "POST", "/api/books/bulk-categories", { bookIds: ["zxbp-1"], add: ["cat-1"] })).json();
  assert.equal(c.updated, 0);
  assert.equal((await db.prepare("SELECT language FROM books WHERE id = 'zxbp-1'").first()).language ?? null, null, "unchanged");
  // still works for a book they can see
  await db.prepare("UPDATE books SET visibility = 'public' WHERE id = 'zxbp-1'").run();
  assert.equal((await (await send("uploader", "POST", "/api/books/bulk-edit", { bookIds: ["zxbp-1"], language: "Urdu" })).json()).updated, 1);
  await db.prepare("DELETE FROM books WHERE id = 'zxbp-1'").run();
});

test("open uploads: off by default; on = anyone uploads without approval, can keep a book private, and has a 100 MB limit", async () => {
  const ids = async (who, path = "/api/books") => (await (await get(who, path)).json()).books.map((b) => b.id);
  const flag = (v) => send("admin", "PUT", "/api/quota/admin", { enabled: v });
  const up = async (who, body, extra = {}) => {
    const r = await send(who, "POST", "/api/books", { sha256: sha(body), format: "epub", sizeBytes: body.length, title: `Zxopen ${body}`, ...extra });
    if (r.status !== 201) return { status: r.status, json: await r.json() };
    const { id } = await r.json();
    await get(who, `/api/books/${id}/file`, { method: "PUT", body });
    return { status: 201, id, done: await (await send(who, "POST", `/api/books/${id}/commit`, extra.visibility ? { visibility: extra.visibility } : {})).json() };
  };
  assert.equal((await send("member", "POST", "/api/books", { sha256: sha("zxo0"), format: "epub", sizeBytes: 4 })).status, 403, "closed by default");
  assert.equal((await send("member", "PUT", "/api/quota/admin", { enabled: true })).status, 403, "only admins flip it");
  assert.equal((await flag(true)).status, 200);
  assert.equal((await (await get("member", "/api/auth/me")).json()).user.canUpload, true);

  const pub = await up("member", `zxo-pub-${Math.random()}`);
  assert.equal(pub.done.approved, true, "no approval while uploads are open");
  assert.ok((await ids("premium")).includes(pub.id), "public upload is visible to others");

  const priv = await up("member", `zxo-priv-${Math.random()}`, { visibility: "private" });
  assert.ok((await ids("member")).includes(priv.id), "uploader sees their own private book");
  assert.ok((await ids("admin")).includes(priv.id), "admin sees it");
  for (const who of ["premium", "grantee", "uploader"]) assert.ok(!(await ids(who)).includes(priv.id), `${who} doesn't`);
  // a member can't choose premium; it falls back to public
  const prem = await up("member", `zxo-prem-${Math.random()}`, { visibility: "premium" });
  assert.equal((await db.prepare("SELECT visibility FROM books WHERE id = ?").bind(prem.id).first()).visibility, "public");

  // limit: default 100 MB, counts the person's own books, raised per person, requests resolved when raised
  assert.deepEqual((await (await get("member", "/api/quota")).json()).limit, 100 * 1048576);
  assert.equal((await get("admin", "/api/quota")).status === 200 && (await (await get("admin", "/api/quota")).json()).limit, null, "admins are not limited");
  await db.prepare("UPDATE users SET quota_bytes = 40 WHERE id = ?").bind(USERS.member.id).run();
  const over = await up("member", "x".repeat(60));
  assert.equal(over.status, 413);
  assert.equal((await send("member", "POST", "/api/quota/request", { note: "more please" })).status, 201);
  assert.equal((await send("member", "POST", "/api/quota/request", {})).status, 409, "one request at a time");
  const row = (await (await get("admin", "/api/admin/users")).json()).users.find((u) => u.id === USERS.member.id);
  assert.equal(row.quota_request, true);
  assert.equal((await send("admin", "PATCH", `/api/admin/users/${USERS.member.id}`, { quotaMb: 5 })).status, 200);
  assert.equal((await (await get("member", "/api/quota")).json()).request, null, "granting closes the request");
  assert.equal((await up("member", "y".repeat(60))).status, 201);

  // off again: back to approval for allowed uploaders, and the switch hides the upload right from everyone else
  assert.equal((await flag(false)).status, 200);
  assert.equal((await (await get("member", "/api/auth/me")).json()).user.canUpload, false);
  await db.prepare("UPDATE users SET quota_bytes = NULL WHERE id = ?").bind(USERS.member.id).run();
  await db.prepare("DELETE FROM books WHERE title LIKE 'Zxopen %'").run();
});

test("AI covers: admins only; without a Gemini key it says so and sends nothing", async () => {
  assert.equal((await get("member", "/api/ai-cover/status")).status, 403);
  assert.equal((await send("member", "POST", "/api/ai-cover", { title: "X" })).status, 403);
  assert.equal((await get(null, "/api/ai-cover/status")).status, 401);
  assert.equal((await (await get("admin", "/api/ai-cover/status")).json()).enabled, false);
  assert.equal((await send("admin", "POST", "/api/ai-cover", { title: "X" })).status, 503);
});

test("AI descriptions: admins only; needs a name and a Gemini key", async () => {
  assert.equal((await send("member", "POST", "/api/ai-cover/describe", { kind: "book", name: "X" })).status, 403);
  assert.equal((await send("admin", "POST", "/api/ai-cover/describe", { kind: "book", name: "X" })).status, 503, "no key in tests");
});

test("AI descriptions are marked for readers and the mark goes when the text is replaced or cleared", async () => {
  await db.prepare(`INSERT INTO books (id, sha256, status, title, sort_title, authors, format, size_bytes, r2_key, uploaded_by, added_at, updated_at, visibility)
    VALUES ('zxai-1','zxai-1','ready','Zxai one','zxai one','["Zxai Writer"]','epub',5,'books/zxai-1',NULL,1,1,'public')`).run();
  const book = async () => (await (await get("member", "/api/books/zxai-1")).json()).book;
  assert.equal((await send("admin", "PATCH", "/api/books/zxai-1", { description: "Drafted.", descriptionAi: true })).status, 200);
  assert.equal((await book()).descriptionAi, true, "readers see the mark");
  await send("admin", "PATCH", "/api/books/zxai-1", { description: "Typed by hand." });
  assert.equal((await book()).descriptionAi, false, "replacing the text without the flag clears it");
  await send("admin", "PATCH", "/api/books/zxai-1", { description: "", descriptionAi: true });
  assert.equal((await book()).descriptionAi, false, "no text, no mark");
  // author bio
  const au = await db.prepare("SELECT id FROM authors WHERE name = 'Zxai Writer'").first() ?? { id: "zxai-a" };
  if (au.id === "zxai-a") await db.prepare("INSERT INTO authors (id, name, created_at) VALUES ('zxai-a','Zxai Writer',1)").run();
  assert.equal((await send("admin", "PATCH", `/api/authors/${au.id}`, { bio: "A bio.", bioAi: true })).status, 200);
  assert.equal((await (await get("member", `/api/authors/${au.id}`)).json()).author.bioAi, true);
  await send("admin", "PATCH", `/api/authors/${au.id}`, { bio: "Edited.", bioAi: false });
  assert.equal((await (await get("member", `/api/authors/${au.id}`)).json()).author.bioAi, false);
  // bundle
  const bn = (await (await send("admin", "POST", "/api/bundles", { title: "Zxai Bundle", bookIds: ["zxai-1"] })).json());
  const ref = bn.id ?? bn.ref;
  await send("admin", "PATCH", `/api/bundles/${ref}`, { description: "Drafted bundle.", descriptionAi: true });
  assert.equal((await (await get("member", `/api/bundles/${ref}`)).json()).bundle.descriptionAi, true);
  await send("admin", "PATCH", `/api/bundles/${ref}`, { description: "Mine." });
  assert.equal((await (await get("member", `/api/bundles/${ref}`)).json()).bundle.descriptionAi, false);
  await db.prepare("DELETE FROM bundles WHERE title = 'Zxai Bundle'").run();
  await db.prepare("DELETE FROM books WHERE id = 'zxai-1'").run();
  await db.prepare("DELETE FROM authors WHERE name = 'Zxai Writer'").run();
});

test("AI daily limits: admins set them, a limit of 0 blocks, failed requests aren't counted", async () => {
  assert.equal((await send("member", "PUT", "/api/ai-cover/limits", { cover: 5 })).status, 403);
  assert.equal((await send("admin", "PUT", "/api/ai-cover/limits", { cover: -1 })).status, 400);
  const st = await (await get("admin", "/api/ai-cover/status")).json();
  assert.deepEqual([st.cover.cap, st.cover.used, st.describe.cap], [30, 0, 200], "defaults");
  // no Gemini key in tests, so every request fails and gives its use back
  for (let i = 0; i < 3; i++) assert.equal((await send("admin", "POST", "/api/ai-cover", { title: "X" })).status, 503);
  assert.equal((await (await get("admin", "/api/ai-cover/status")).json()).cover.used, 0, "failures don't count");
  assert.equal((await send("admin", "PUT", "/api/ai-cover/limits", { cover: 0, describe: 1 })).status, 200);
  assert.equal((await send("admin", "POST", "/api/ai-cover", { title: "X" })).status, 429, "limit 0 blocks");
  assert.equal((await send("admin", "POST", "/api/ai-cover/describe", { kind: "book", name: "X" })).status, 503, "description limit 1 still lets a try through");
  // a used-up day blocks the next try
  const day = new Date().toISOString().slice(0, 10);
  await db.prepare("INSERT OR REPLACE INTO app_flags (key, value, updated_at) VALUES (?, '1', 1)").bind(`ai.used.describe.${day}`).run();
  const blocked = await send("admin", "POST", "/api/ai-cover/describe", { kind: "book", name: "X" });
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /limit of 1 descriptions/);
  await db.prepare("DELETE FROM app_flags WHERE key LIKE 'ai.%'").run();
});

test("AI year picture: any signed-in member, numbers only, a limit per person and one for everyone, failures cost nothing", async () => {
  const day = new Date().toISOString().slice(0, 10);
  const body = { year: 2026, finished: 5, minutes: 600, pages: 1234, streak: 4, busiest: 2, topBookId: BOOKS.pub.id };
  const pic = (who, b = body) => send(who, "POST", "/api/stats/year-picture", b);
  assert.equal((await pic(null)).status, 401);
  assert.equal((await get(null, "/api/stats/year-picture/status")).status, 401);
  // members can ask (admin-only AI covers are a different route); with no Gemini key here it says so and sends nothing
  const st = await (await get("member", "/api/stats/year-picture/status")).json();
  assert.deepEqual([st.enabled, st.left, st.perDay], [false, 3, 3]);
  assert.equal((await pic("member")).status, 503);
  assert.equal((await (await get("member", "/api/stats/year-picture/status")).json()).left, 3, "a failed try is given back");
  assert.equal((await (await get("admin", "/api/ai-cover/status")).json()).year.used, 0);
  // only numbers are accepted, so it can't be used to ask for any other picture
  assert.equal((await pic("member", { year: 2026, finished: "lots", minutes: 1, pages: 1, streak: 1 })).status, 400);
  assert.equal((await pic("member", { year: 1850, finished: 1, minutes: 1, pages: 1, streak: 1 })).status, 400);
  assert.equal((await pic("member", { prompt: "draw anything" })).status, 400);
  // one person's own daily limit
  await db.prepare("INSERT OR REPLACE INTO app_flags (key, value, updated_at) VALUES (?, '3', 1)").bind(`ai.user.year.${USERS.member.id}.${day}`).run();
  const mine = await pic("member");
  assert.equal(mine.status, 429);
  assert.match((await mine.json()).error, /today’s 3 year pictures/);
  assert.equal((await (await get("member", "/api/stats/year-picture/status")).json()).left, 0);
  assert.equal((await pic("premium")).status, 503, "someone else is not affected");
  // the limit for everyone, set by an admin
  assert.equal((await send("admin", "PUT", "/api/ai-cover/limits", { year: 0 })).status, 200);
  const all = await pic("premium");
  assert.equal(all.status, 429);
  assert.match((await all.json()).error, /limit of 0 year pictures/);
  assert.equal((await (await get("premium", "/api/stats/year-picture/status")).json()).left, 0, "the page is told there is nothing left today");
  const charged = await db.prepare("SELECT value FROM app_flags WHERE key = ?").bind(`ai.user.year.${USERS.premium.id}.${day}`).first();
  assert.equal(Number(charged?.value ?? 0), 0, "a person is not charged for the library's limit");
  assert.equal((await send("member", "PUT", "/api/ai-cover/limits", { year: 5 })).status, 403, "only admins set it");
  await db.prepare("DELETE FROM app_flags WHERE key LIKE 'ai.%'").run();
});

test("replace a book's file: details stay, positions stay unless the format changes, old file goes, only the owner or an admin", async () => {
  const body1 = `zxrep-one-${Math.random()}`, body2 = `zxrep-two-${Math.random()}`, body3 = `zxrep-three-${Math.random()}`;
  const reg = await send("uploader", "POST", "/api/books", { sha256: sha(body1), format: "epub", sizeBytes: body1.length, title: "Zxrep Tome", authors: ["R. Placer"], language: "Urdu" });
  const id = (await reg.json()).id;
  await get("uploader", `/api/books/${id}/file`, { method: "PUT", body: body1 });
  await send("uploader", "POST", `/api/books/${id}/commit`, { title: "Zxrep Tome" });
  await send("admin", "POST", "/api/admin/approvals/approve", { bookIds: [id] }); // closed uploads wait for approval
  await db.prepare("INSERT INTO progress (user_id, book_id, locator, percent, updated_at) VALUES (?,?,?,?,1)").bind(USERS.member.id, id, "loc", 0.4).run();
  const row = () => db.prepare("SELECT sha256, format, r2_key, file_v, title, language FROM books WHERE id = ?").bind(id).first();
  const oldKey = (await row()).r2_key;
  const rep = (who, body, format = "epub") => send(who, "POST", `/api/books/${id}/replace`, { sha256: sha(body), format, sizeBytes: body.length });
  const sendFile = (who, body) => get(who, `/api/books/${id}/replace/file`, { method: "PUT", body });

  assert.equal((await rep("member", body2)).status, 403, "not an uploader");
  assert.equal((await send("uploader", "POST", `/api/books/${BOOKS.pub.id}/replace`, { sha256: sha(body2), format: "epub", sizeBytes: body2.length })).status, 404, "someone else's book");
  assert.equal((await rep("uploader", body1)).status, 409, "same file");
  assert.equal((await rep("uploader", "x".repeat(10), "txt")).status, 400, "unsupported format");
  assert.equal((await send("uploader", "POST", `/api/books/${id}/replace/commit`)).status, 404, "nothing waiting");

  // same format: the owner replaces it; details and reading places stay
  assert.equal((await rep("uploader", body2)).status, 200);
  assert.equal((await send("uploader", "POST", `/api/books/${id}/replace/commit`)).status, 400, "file not sent yet");
  assert.equal((await sendFile("uploader", body2)).status, 200);
  const done = await (await send("uploader", "POST", `/api/books/${id}/replace/commit`)).json();
  assert.equal(done.formatChanged, false);
  const r = await row();
  assert.deepEqual([r.sha256, r.format, r.file_v, r.title, r.language], [sha(body2), "epub", 1, "Zxrep Tome", "Urdu"]);
  assert.equal((await mf.getR2Bucket("BUCKET").then((b) => b.head(oldKey))), null, "old file deleted");
  assert.equal((await db.prepare("SELECT percent FROM progress WHERE book_id = ?").bind(id).first()).percent, 0.4, "reading place kept");
  assert.equal((await (await get("member", `/api/books/${id}`)).json()).book.fileV, 1);

  // another format: an admin replaces it, and places that can't carry over are cleared
  assert.equal((await rep("admin", body3, "pdf")).status, 200);
  assert.equal((await sendFile("admin", body3)).status, 200);
  assert.equal((await (await send("admin", "POST", `/api/books/${id}/replace/commit`)).json()).formatChanged, true);
  assert.equal((await row()).format, "pdf");
  assert.equal(await db.prepare("SELECT 1 FROM progress WHERE book_id = ?").bind(id).first(), null, "places cleared on a format change");
  assert.equal((await rep("admin", body1)).status, 200);
  assert.equal((await send("admin", "DELETE", `/api/books/${id}/replace`)).status, 200, "a replacement can be cancelled");
  assert.equal(await db.prepare("SELECT 1 FROM book_replacements WHERE book_id = ?").bind(id).first(), null);
  // the same file can't be used for two books
  assert.equal((await send("admin", "POST", `/api/books/${BOOKS.pub.id}/replace`, { sha256: sha(body3), format: "pdf", sizeBytes: body3.length })).status, 409);
  await send("admin", "DELETE", `/api/books/${id}`);
});

test("sharing your own book: only the uploader, names only, chosen people see it, others don't", async () => {
  await db.prepare(`INSERT INTO books (id, sha256, status, title, sort_title, authors, format, size_bytes, r2_key, uploaded_by, added_at, updated_at, visibility, approved)
    VALUES ('zxsh-1','zxsh-1','ready','Zxsh Mine','zxsh mine','["A"]','epub',5,'books/zxsh-1',?,1,1,'private',1)`).bind(USERS.uploader.id).run();
  await db.prepare("INSERT INTO book_access (book_id, user_id) VALUES ('zxsh-1', ?)").bind(USERS.uploader.id).run();
  const ids = async (who) => (await (await get(who, "/api/books")).json()).books.map((b) => b.id);
  assert.ok((await ids("uploader")).includes("zxsh-1"));
  assert.ok(!(await ids("grantee")).includes("zxsh-1"));
  // not the uploader: not found, even for a member who could otherwise see it
  assert.equal((await get("grantee", "/api/books/zxsh-1/share")).status, 404);
  assert.equal((await send("grantee", "PUT", "/api/books/zxsh-1/share", { visibility: "public" })).status, 404);
  // the picker lists names only, never emails, and never the uploader or disabled people
  const body = await (await get("uploader", "/api/books/zxsh-1/share")).text();
  assert.ok(!body.includes("@") && !body.includes("example.test"), body);
  const list = JSON.parse(body);
  assert.ok(!list.people.some((p) => p.id === USERS.uploader.id || p.id === USERS.disabled.id));
  // share with the grantee
  assert.equal((await send("uploader", "PUT", "/api/books/zxsh-1/share", { visibility: "private", userIds: [USERS.grantee.id, USERS.disabled.id, "nobody"] })).status, 200);
  assert.ok((await ids("grantee")).includes("zxsh-1"), "the chosen person sees it");
  assert.ok(!(await ids("member")).includes("zxsh-1"), "others still don't");
  assert.ok((await ids("uploader")).includes("zxsh-1"), "the owner keeps it");
  assert.deepEqual((await db.prepare("SELECT user_id FROM book_access WHERE book_id = 'zxsh-1' ORDER BY user_id").all()).results.map((r) => r.user_id).sort(), [USERS.grantee.id, USERS.uploader.id].sort(), "disabled and unknown people are not added");
  assert.equal((await send("grantee", "PUT", "/api/books/zxsh-1/share", { visibility: "public" })).status, 404, "a recipient can't re-share it");
  // public, then back to private (nobody chosen)
  assert.equal((await send("uploader", "PUT", "/api/books/zxsh-1/share", { visibility: "public" })).status, 200);
  assert.ok((await ids("member")).includes("zxsh-1"));
  assert.equal((await send("uploader", "PUT", "/api/books/zxsh-1/share", { visibility: "private", userIds: [] })).status, 200);
  assert.ok(!(await ids("member")).includes("zxsh-1"));
  assert.ok((await ids("uploader")).includes("zxsh-1"));
  assert.equal((await send("uploader", "PUT", "/api/books/zxsh-1/share", { visibility: "premium" })).status, 400, "only everyone or private");
  // an admin's premium-only choice, or taking the book away from the uploader, ends their say
  await db.prepare("UPDATE books SET visibility = 'premium' WHERE id = 'zxsh-1'").run();
  assert.equal((await send("uploader", "PUT", "/api/books/zxsh-1/share", { visibility: "public" })).status, 403);
  await db.prepare("UPDATE books SET visibility = 'private' WHERE id = 'zxsh-1'").run();
  await db.prepare("DELETE FROM book_access WHERE book_id = 'zxsh-1'").run();
  assert.equal((await send("uploader", "PUT", "/api/books/zxsh-1/share", { visibility: "public" })).status, 404, "an admin hid it from them");
  await db.prepare("DELETE FROM books WHERE id = 'zxsh-1'").run();
});

test("guest sharing: switch, links, a guest reads one book and nothing else, traceable and removable", async () => {
  const body = `zxguest-${Math.random()}`;
  const mk = async (who) => { // a published private book
    const id = (await (await send(who, "POST", "/api/books", { sha256: sha(body), format: "epub", sizeBytes: body.length, title: "Zxguest Secret", authors: ["G. Host"], visibility: "private" })).json()).id;
    await get(who, `/api/books/${id}/file`, { method: "PUT", body });
    await send(who, "POST", `/api/books/${id}/commit`, { visibility: "private" });
    return id;
  };
  const book = await mk("admin");
  const link = async (who, extra = {}) => { const r = await send(who, "POST", "/api/guest/links", { bookId: book, ...extra }); return { status: r.status, ...(await r.json()) }; };
  const open = (token, cookie) => mf.dispatchFetch("http://localhost/api/guest/open", { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify({ token }) });
  const as = (cookie, path, init = {}) => mf.dispatchFetch(`http://localhost${path}`, { ...init, headers: { cookie, ...(init.body && !(init.headers ?? {})["content-type"] ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) } });
  const cookieOf = (res) => (res.headers.get("set-cookie") ?? "").split(";")[0];

  // off by default: nothing works
  assert.equal((await link("admin")).status, 403);
  assert.equal((await open("x".repeat(43))).status, 404);
  assert.equal((await send("member", "PUT", "/api/guest/admin", { enabled: true })).status, 403, "only admins flip it");
  assert.equal((await send("admin", "PUT", "/api/guest/admin", { enabled: true })).status, 200);

  // who may make links: admins, and the uploader of that book (not other members, not for other books)
  assert.equal((await link("member")).status, 404);
  assert.equal((await link("uploader")).status, 404, "not their book");
  const l = await link("admin", { maxSessions: 2, note: "for Ali" });
  assert.equal(l.status, 201);
  assert.match(l.url, /\/g\/[A-Za-z0-9_-]{40,}$/);
  assert.equal((await db.prepare("SELECT token_hash FROM guest_links WHERE id = ?").bind(l.id).first()).token_hash.includes(l.token), false, "only a hash is kept");

  // a signed-in member opening it keeps their own session
  const mem = await open(l.token, `sid=${token("member")}`);
  assert.deepEqual(await mem.json(), { bookId: book, member: true });
  assert.equal(mem.headers.get("set-cookie"), null);
  assert.equal((await open("y".repeat(43))).status, 404, "a made-up link");

  // a guest opens it
  const o = await open(l.token);
  assert.equal(o.status, 200);
  assert.equal((await o.json()).bookId, book);
  const ck = cookieOf(o);
  assert.match(ck, /^sid=/);
  const me = (await (await as(ck, "/api/auth/me")).json()).user;
  assert.equal(me.canUpload, false);
  assert.equal(me.guest.bookId, book);

  // it reads that one book: details, file, its own progress, bookmarks
  const detail = await (await as(ck, `/api/books/${book}`)).json();
  assert.equal(detail.book.title, "Zxguest Secret");
  assert.equal(detail.book.uploader, null);
  assert.equal(detail.book.canEdit, false);
  assert.equal(await (await as(ck, `/files/${book}`)).text(), body);
  assert.equal((await as(ck, `/api/progress/${book}`, { method: "PUT", body: JSON.stringify({ locator: "loc", percent: 0.3 }) })).status, 200);
  assert.equal((await as(ck, `/api/bookmarks?bookId=${book}`)).status, 200);

  // ...and nothing else, whatever the route (deny by default)
  for (const [m, p] of [["GET", "/api/books"], ["GET", `/api/books/${BOOKS.pub.id}`], ["GET", `/files/${BOOKS.pub.id}`], ["GET", "/api/lists"], ["GET", "/api/authors"], ["GET", "/api/categories"],
    ["GET", "/api/bundles"], ["GET", "/api/requests"], ["GET", "/api/stats"], ["GET", "/api/quota"], ["GET", "/api/admin/users"], ["GET", "/api/guest/links?bookId=" + book],
    ["GET", "/api/notices"], ["GET", `/api/bundles/for-book/${book}`], ["GET", "/api/auth/sessions"], ["GET", "/api/highlights/all"], ["POST", "/api/books"], ["DELETE", `/api/books/${book}`],
    ["GET", "/api/search"], ["GET", "/api/ai-cover/status"], ["GET", `/api/progress`]]) {
    const r = await as(ck, p, { method: m, ...(m === "POST" ? { body: "{}" } : {}) });
    assert.ok([403, 404].includes(r.status), `${m} ${p} -> ${r.status}`);
    assert.notEqual(r.status, 200, `${m} ${p} must not work for a guest`);
  }
  assert.equal((await as(ck, `/api/progress/${BOOKS.pub.id}`, { method: "PUT", body: JSON.stringify({ locator: "x", percent: 0.1 }) })).status, 403, "progress on another book");
  assert.equal((await as(ck, "/api/bookmarks", { method: "POST", body: JSON.stringify({ bookId: BOOKS.pub.id, locator: "x", percent: 0.1, label: "x" }) })).status, 403, "a bookmark on another book");
  assert.equal((await as(ck, "/api/stats/ping", { method: "POST", body: JSON.stringify({ entries: [{ day: "2026-12-19", bookId: BOOKS.pub.id, seconds: 30 }] }) })).status, 403, "reading time for another book");

  // a guest is never a member: not in the user list, not in a sharing picker
  const users = await (await get("admin", "/api/admin/users")).json();
  assert.ok(!users.users.some((u) => u.email.endsWith("@guest.invalid")));
  assert.ok(!(await (await get("uploader", `/api/lists`)).text()).includes("guest.invalid"));

  // the same device reopening doesn't use up another place; a second device does; a third is turned away (limit 2)
  assert.equal((await open(l.token, ck)).status, 200);
  assert.equal((await open(l.token)).status, 200);
  const third = await open(l.token);
  assert.equal(third.status, 429);
  assert.match((await third.json()).error, /2 devices/);

  // trace: the admin sees each session with device, place and how far it got
  const seen = (await (await get("admin", `/api/guest/links?bookId=${book}`)).json()).links[0];
  assert.equal(seen.opens, 2);
  assert.equal(seen.status, "active");
  assert.equal(seen.sessions.length, 2);
  assert.equal(seen.sessions.some((s) => s.percent === 30), true);
  assert.equal((await get("member", `/api/guest/links?bookId=${book}`)).status, 404);
  const logRows = (await db.prepare("SELECT action FROM activity_log WHERE action LIKE 'guest.%'").all()).results.map((r) => r.action);
  assert.ok(logRows.includes("guest.link") && logRows.includes("guest.open"));

  // end one session: that device is out at once and what it saved is gone
  const mine = seen.sessions.find((s) => s.percent === 30);
  assert.equal((await send("member", "DELETE", `/api/guest/sessions/${mine.id}`)).status, 404);
  assert.equal((await send("admin", "DELETE", `/api/guest/sessions/${mine.id}`)).status, 200);
  assert.equal((await as(ck, `/api/books/${book}`)).status, 401);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM progress WHERE book_id = ?").bind(book).first()).n, 0);
  assert.equal((await open(l.token)).status, 200, "a freed place can be used again");

  // an expired link stops working for guests who are already reading
  const o2 = await open(l.token);
  const ck2 = o2.status === 200 ? cookieOf(o2) : null;
  const live = (await (await get("admin", `/api/guest/links?bookId=${book}`)).json()).links[0].sessions[0];
  assert.ok(live);
  await db.prepare("UPDATE guest_links SET expires_at = 1 WHERE id = ?").bind(l.id).run();
  assert.equal((await open(l.token)).status, 404);
  if (ck2) assert.equal((await as(ck2, `/api/books/${book}`)).status, 401);

  // revoking ends every guest from that link, and a new link works again
  const l2 = await link("admin");
  const g2 = cookieOf(await open(l2.token));
  assert.equal((await as(g2, `/api/books/${book}`)).status, 200);
  assert.equal((await send("admin", "DELETE", `/api/guest/links/${l2.id}`)).status, 200);
  assert.equal((await as(g2, `/api/books/${book}`)).status, 401);
  assert.equal((await open(l2.token)).status, 404);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM users WHERE guest_link_id = ?").bind(l2.id).first()).n, 0);

  // leaving removes the guest; switching the whole thing off ends everyone
  const l3 = await link("admin");
  const g3 = cookieOf(await open(l3.token));
  assert.equal((await as(g3, "/api/auth/logout", { method: "POST", body: "{}" })).status, 200);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM users WHERE guest_link_id = ?").bind(l3.id).first()).n, 0);
  const g4 = cookieOf(await open(l3.token));
  assert.equal((await send("admin", "PUT", "/api/guest/admin", { enabled: false })).status, 200);
  assert.equal((await as(g4, `/api/books/${book}`)).status, 401);
  assert.equal((await open(l3.token)).status, 404);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM users WHERE guest_link_id IS NOT NULL").first()).n, 0);

  await send("admin", "DELETE", `/api/books/${book}`);
  await db.prepare("DELETE FROM guest_links").run();
});

test("guest sharing: a link that allows browsing shows the public library but opens only the shared book", async () => {
  const body = `zxbrowse-${Math.random()}`;
  const id = (await (await send("admin", "POST", "/api/books", { sha256: sha(body), format: "epub", sizeBytes: body.length, title: "Zxbrowse Secret", authors: ["B. Rowse"], visibility: "private" })).json()).id;
  await get("admin", `/api/books/${id}/file`, { method: "PUT", body });
  await send("admin", "POST", `/api/books/${id}/commit`, { visibility: "private" });
  await send("admin", "PUT", "/api/guest/admin", { enabled: true });
  const mkLink = async (extra) => (await (await send("admin", "POST", "/api/guest/links", { bookId: id, ...extra })).json());
  const open = async (token) => (await mf.dispatchFetch("http://localhost/api/guest/open", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) })).headers.get("set-cookie").split(";")[0];
  const as = (cookie, path, init = {}) => mf.dispatchFetch(`http://localhost${path}`, { ...init, headers: { cookie, ...(init.headers ?? {}) } });

  const plain = await mkLink({});
  const browse = await mkLink({ browse: true });
  assert.equal((await db.prepare("SELECT browse FROM guest_links WHERE id = ?").bind(plain.id).first()).browse, 0, "off unless asked for");
  assert.equal((await db.prepare("SELECT browse FROM guest_links WHERE id = ?").bind(browse.id).first()).browse, 1);
  assert.equal((await send("admin", "POST", "/api/guest/links", { bookId: id, browse: "yes" })).status, 201);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM guest_links WHERE book_id = ? AND browse = 1").bind(id).first()).n, 1, "only a real true turns it on");
  const listed = (await (await get("admin", `/api/guest/links?bookId=${id}`)).json()).links;
  assert.equal(listed.find((l) => l.id === browse.id).browse, true);

  // a guest without browsing still sees nothing else
  const g0 = await open(plain.token);
  assert.equal((await (await as(g0, "/api/auth/me")).json()).user.guest.browse, false);
  assert.equal((await as(g0, "/api/books")).status, 403);
  assert.equal((await as(g0, `/api/books/${BOOKS.pub.id}`)).status, 403);
  assert.equal((await as(g0, `/covers/${BOOKS.pub.id}`)).status, 403);

  // a browsing guest: the public library and the shared book, nothing restricted
  const g = await open(browse.token);
  assert.equal((await (await as(g, "/api/auth/me")).json()).user.guest.browse, true);
  const list = await as(g, "/api/books");
  assert.equal(list.status, 200);
  const ids = (await list.json()).books.map((b) => b.id);
  assert.ok(ids.includes(BOOKS.pub.id) && ids.includes(id), "public books, and the shared book even though it is private");
  for (const b of [BOOKS.prem, BOOKS.priv, BOOKS.draft]) assert.ok(!ids.includes(b.id), `${b.id} must stay hidden`);
  await assertNoLeak(await as(g, "/api/books?q=Zxpremium"), BOOKS.prem, BOOKS.priv);
  await assertNoLeak(await as(g, "/api/books/languages"), BOOKS.prem, BOOKS.priv);
  await assertNoLeak(await as(g, "/api/categories"), BOOKS.prem, BOOKS.priv);
  assert.equal((await as(g, `/api/books/${BOOKS.pub.id}`)).status, 200, "details of a public book");
  assert.equal((await as(g, `/api/books/${id}`)).status, 200, "details of the shared book");
  for (const b of [BOOKS.prem, BOOKS.priv, BOOKS.draft]) assert.equal((await as(g, `/api/books/${b.id}`)).status, 404, `details of ${b.id}`);
  await db.prepare("UPDATE books SET cover_key = ? WHERE id IN (?,?)").bind(`covers/${BOOKS.pub.id}.webp`, BOOKS.pub.id, BOOKS.prem.id).run(); // earlier tests may have cleared the covers
  await db.prepare("UPDATE books SET cover_key = ? WHERE id = ?").bind(`covers/${BOOKS.prem.id}.webp`, BOOKS.prem.id).run();
  assert.equal((await as(g, `/covers/${BOOKS.pub.id}`)).status, 200, "a public cover");
  assert.equal((await as(g, `/covers/${BOOKS.prem.id}`)).status, 404, "a premium cover stays hidden");
  await db.prepare("UPDATE books SET cover_key = NULL WHERE id IN (?,?)").bind(BOOKS.pub.id, BOOKS.prem.id).run();

  // seeing is not opening: only the shared book's file, whatever the route
  // (refused twice over: the guest allowlist says 403, and the file route itself would say 404)
  for (const init of [{}, { headers: { range: "bytes=0-1" } }]) {
    const f = await as(g, `/files/${BOOKS.pub.id}`, init);
    assert.ok([403, 404].includes(f.status), `a public book can't be opened (${f.status})`);
    assert.notEqual(await f.text(), "hello", "none of its content");
  }
  assert.equal(await (await as(g, `/files/${id}`)).text(), body, "the shared book opens");
  assert.equal((await as(g, `/api/progress/${BOOKS.pub.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ locator: "x", percent: 0.1 }) })).status, 403);

  // still nothing about people or the member's own features
  for (const p of ["/api/lists", "/api/authors", "/api/bundles", "/api/books/new", "/api/books/discover", "/api/stats", "/api/admin/users", `/api/books?uploader=${USERS.uploader.id}`, "/api/books?rating=4", "/api/books?recommended=1", "/api/search"]) {
    const r = await as(g, p);
    assert.ok([403, 404].includes(r.status), `${p} -> ${r.status}`);
  }
  assert.equal((await as(g, "/api/books", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 403);
  assert.equal((await as(g, `/api/books/${BOOKS.pub.id}`, { method: "DELETE" })).status, 403);

  await send("admin", "DELETE", `/api/books/${id}`);
  await db.prepare("DELETE FROM guest_links").run();
  await send("admin", "PUT", "/api/guest/admin", { enabled: false });
});

test("guest sharing: finished links can be removed, cleared together, and tidy themselves after 30 days", async () => {
  await send("admin", "PUT", "/api/guest/admin", { enabled: true });
  const body = `zxgc-${Math.random()}`;
  const id = (await (await send("admin", "POST", "/api/books", { sha256: sha(body), format: "epub", sizeBytes: body.length, title: "Zxgc Book" })).json()).id;
  await get("admin", `/api/books/${id}/file`, { method: "PUT", body });
  await send("admin", "POST", `/api/books/${id}/commit`, {});
  const mk = async () => (await (await send("admin", "POST", "/api/guest/links", { bookId: id })).json());
  const list = async () => (await (await get("admin", "/api/guest/admin")).json()).links.map((l) => l.id);
  const active = await mk(), revoked = await mk(), expired = await mk(), old = await mk();
  await send("admin", "DELETE", `/api/guest/links/${revoked.id}`);
  await db.prepare("UPDATE guest_links SET expires_at = ? WHERE id = ?").bind(Math.floor(Date.now() / 1000) - 10, expired.id).run();
  assert.equal((await send("admin", "DELETE", `/api/guest/links/${active.id}/record`)).status, 409, "an active link can't just be dropped");
  assert.equal((await send("member", "DELETE", `/api/guest/links/${revoked.id}/record`)).status, 404);
  assert.equal((await send("admin", "DELETE", `/api/guest/links/${revoked.id}/record`)).status, 200);
  assert.ok(!(await list()).includes(revoked.id));
  // one ended more than 30 days ago goes by itself the next time the list is read
  await db.prepare("UPDATE guest_links SET revoked_at = ? WHERE id = ?").bind(Math.floor(Date.now() / 1000) - 31 * 86400, old.id).run();
  const ids = await list();
  assert.ok(!ids.includes(old.id), "tidied away after 30 days");
  assert.ok(ids.includes(expired.id) && ids.includes(active.id), "a recent one stays");
  assert.equal((await send("member", "POST", "/api/guest/admin/clear-finished", {})).status, 403);
  assert.equal((await (await send("admin", "POST", "/api/guest/admin/clear-finished", {})).json()).removed, 1);
  const after = await list();
  assert.ok(after.includes(active.id) && !after.includes(expired.id), "only finished ones are cleared");
  assert.ok((await db.prepare("SELECT 1 FROM activity_log WHERE action = 'guest.link'").first()), "the Activity log is untouched");
  await send("admin", "PUT", "/api/guest/admin", { enabled: false });
  await send("admin", "DELETE", `/api/books/${id}`);
  await db.prepare("DELETE FROM guest_links").run();
});

test("search matches words and word starts (any order), in title, author and series, never the middle of a word", async () => {
  const ids = async (q) => (await (await get("admin", `/api/books?q=${encodeURIComponent(q)}`)).json()).books.map((b) => b.id);
  assert.ok((await ids("zxpub")).includes(BOOKS.pub.id), "a word start finds it");
  assert.ok((await ids("tome zxpublic")).includes(BOOKS.pub.id), "several words, any order");
  assert.ok((await ids("author")).includes(BOOKS.pub.id), "authors are searched");
  assert.ok((await ids("zxsag")).includes(BOOKS.pub.id), "series are searched");
  assert.ok(!(await ids("xpublic")).includes(BOOKS.pub.id), "the middle of a word is not a match");
  assert.deepEqual(await ids('"'), [], "punctuation alone finds nothing and does not error");
  assert.equal((await get("admin", "/api/books?q=" + encodeURIComponent('zx* OR "(')) ).status, 200, "search syntax in the text cannot break the query");
});

test("authors list: one count per author, case-insensitive, and only books the viewer may see", async () => {
  await db.prepare("INSERT OR IGNORE INTO authors (id, name, created_at) VALUES ('au-count-1', 'An Author', ?)").bind(T).run();
  const find = async (who) => (await (await get(who, "/api/authors")).json()).authors.find((a) => a.name.toLowerCase() === "an author");
  const ready = Object.values(BOOKS).filter((b) => (b.status ?? "ready") === "ready").length;
  assert.equal((await find("admin")).books, ready, "admin counts every ready book, matched ignoring case");
  const mine = (await find("member"))?.books ?? 0;
  assert.ok(mine > 0 && mine < ready, "a member counts fewer: restricted books are not counted");
  const dup = await (await get("admin", "/api/authors/duplicates/suggest")).json();
  assert.ok(Array.isArray(dup.groups));
});

test("answer cache: a repeat read is served from memory, a change through the API clears it, nobody sees another person's answer", async () => {
  const list = (who) => get(who, "/api/books?sort=added&limit=500");
  await list("admin"); // fills the cache
  const again = await list("admin");
  assert.equal(again.headers.get("x-cache"), "hit", "the second identical read comes from the cache");
  const title = (await again.json()).books.find((b) => b.id === BOOKS.pub.id).title;
  assert.equal((await send("admin", "PATCH", `/api/books/${BOOKS.pub.id}`, { title: title + " Edited" })).status, 200);
  const fresh = await list("admin");
  assert.equal(fresh.headers.get("x-cache"), "miss", "an edit cleared it");
  assert.equal((await fresh.json()).books.find((b) => b.id === BOOKS.pub.id).title, title + " Edited");
  await send("admin", "PATCH", `/api/books/${BOOKS.pub.id}`, { title });
  // the member's answer is their own: it never contains what only the admin may see
  await list("member");
  const m = await list("member");
  assert.equal(m.headers.get("x-cache"), "hit");
  assert.ok(!(await m.json()).books.some((b) => b.id === BOOKS.priv.id), "a cached answer never shows a member a private book");
});

test("series groups are kept for a minute, and a progress change drops them at once", async () => {
  await get("member", "/api/bundles");
  assert.equal((await get("member", "/api/bundles")).headers.get("x-cache"), "hit", "a repeat read comes from the cache");
  assert.equal((await send("member", "POST", "/api/progress/reset", { bookIds: [BOOKS.pub.id] })).status, 200);
  assert.equal((await get("member", "/api/bundles")).headers.get("x-cache"), "miss", "a progress change dropped it, so progress bars never lag");
});

test("shared answer cache: categories, languages and authors leave one stored answer, valid only for the current books version", async () => {
  const mine = USERS.admin.id;
  const stored = async () => (await db.prepare("SELECT key, v FROM answer_cache WHERE key LIKE ?").bind(`${mine}|%`).all()).results;
  const version = async () => (await db.prepare("SELECT value FROM app_flags WHERE key = 'books.v'").first()).value;
  // a change through the API starts a new books version, so the next three reads are made fresh and stored
  assert.equal((await send("admin", "POST", "/api/categories", { name: "Zxshared One" })).status, 201);
  const v = await version();
  for (const path of ["/api/categories", "/api/books/languages", "/api/authors"]) assert.equal((await get("admin", path)).status, 200);
  const now = await stored();
  for (const path of ["/api/categories", "/api/books/languages", "/api/authors"]) {
    const row = now.find((r) => r.key.endsWith(path));
    assert.ok(row, `${path} stored its answer`);
    assert.equal(row.v, v, `${path} stored under the current books version`);
  }
  // another change: the old stored answers are no longer used, and the next read replaces them
  assert.equal((await send("admin", "POST", "/api/categories", { name: "Zxshared Two" })).status, 201);
  const r = await (await get("admin", "/api/categories")).json();
  assert.ok(r.categories.some((c) => c.name === "Zxshared Two"), "the new category shows at once");
  const v2 = await version();
  assert.notEqual(v2, v, "the change started a new version");
  assert.equal((await stored()).find((x) => x.key.endsWith("/api/categories")).v, v2, "the stored categories answer was replaced");
});
