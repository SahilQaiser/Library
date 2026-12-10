# Library — Self-hosted eBook Library on Cloudflare

Upload PDF / EPUB / MOBI / AZW3, read in the browser on phones, tablets and laptops, with reading progress synced across devices.

## Decisions

| Topic | Decision |
|---|---|
| Users | Invite-only. Admins create users; no public signup. |
| Auth | Email + password, implemented in the Worker (no Cloudflare Access). |
| Library model | One shared library. Admins upload/edit/delete books; all users read. Progress, shelves, bookmarks are per user. |
| Devices | Browsers only (phone/tablet/laptop) via installable PWA. No e-ink / OPDS for now. |
| Hosting | Single Cloudflare Worker with Static Assets (UI + API in one deploy). |
| Frontend | React + TypeScript + Vite (`@cloudflare/vite-plugin`), Tailwind CSS, React Router, TanStack Query. |
| Backend | Hono on Workers, Drizzle ORM + D1 migrations, `aws4fetch` for R2 presigned URLs. |
| Storage | R2 for book files and covers; D1 for metadata, users, sessions, progress. |
| Readers | foliate-js (EPUB, MOBI, AZW3, also FB2/CBZ), pdf.js (PDF). |

## Architecture

```
 Phone / Tablet / Laptop  (React PWA)
        │  HTTPS, session cookie
        ▼
 ┌───────────────────── Worker ─────────────────────┐
 │ Static assets  → SPA (library, reader, admin)     │
 │ /api/auth/*    → login, logout, me, change pwd    │
 │ /api/admin/*   → user management (admin only)     │
 │ /api/books/*   → list/search/edit/delete          │
 │ /api/uploads   → presigned R2 URLs (admin only)   │
 │ /api/progress  → per-user reading position        │
 │ /files/:id     → stream book from R2 (Range)      │
 │ /covers/:id    → cover image (cached)             │
 └──────────┬───────────────────────────┬────────────┘
            ▼                           ▼
       D1 (SQLite)                 R2 bucket
                                   books/<sha256>.<ext>
                                   covers/<sha256>.webp
```

## Free-tier constraints → design rules

| Service | Free limit (verify current) | Consequence |
|---|---|---|
| Workers | 100k req/day, ~10 ms CPU/request, 100 MB body | No server-side book parsing; uploads bypass the Worker. |
| R2 | 10 GB, 1M class-A / 10M class-B ops per month, free egress | Fine for a few thousand books. |
| D1 | 5 GB, 5M rows read / 100k rows written per day | Debounce progress writes. |

- **Client does the heavy work:** hashing, metadata extraction, cover rendering happen in the browser.
- **Direct-to-R2 uploads:** Worker issues presigned PUT URLs (multipart for files > 100 MB).
- **Worker streams, never parses:** `/files/:id` passes R2 bodies through with Range/ETag support.

## Authentication design

- **Password hashing:** PBKDF2-SHA256 via WebCrypto, 100,000 iterations (workerd's max), 16-byte random salt. Stored as `pbkdf2$100000$<salt_b64>$<hash_b64>` so iterations can change later. Login is rare, so the CPU cost is acceptable; monitor for CPU-limit errors.
- **Sessions:** 32-byte random token in an `HttpOnly; Secure; SameSite=Lax` cookie. D1 stores only `SHA-256(token)`. 30-day sliding expiry; logout and "log out all devices" delete rows.
- **CSRF:** SameSite=Lax cookie + Origin check on all non-GET requests.
- **Brute force:** `login_attempts` table; lock email+IP for 15 min after 5 failures. Constant-time compare; same error for unknown email and wrong password.
- **First admin:** `npm run create-admin -- --email you@example.com` hashes the password locally and inserts via `wrangler d1 execute`. No setup endpoint exposed.
- **Admin-created users:** admin sets a temporary password → user has `must_change_password = 1` and is forced to change it at first login. Admin can reset passwords, disable users, change role.
- Roles: `admin`, `member`.

## Upload flow (admin)

1. Drop files (multi-select / drag-and-drop) in the browser.
2. Web Worker computes SHA-256 → duplicate check via `HEAD /api/books/by-hash/:sha`.
3. Parse metadata in browser (foliate-js / pdf.js): title, authors, series, language, description, publisher, page count.
4. Render cover → WebP ~400 px wide.
5. `POST /api/uploads` → presigned PUT URLs for book and cover (+ pending book id).
6. Browser PUTs directly to R2 with progress bar.
7. `POST /api/books/:id/commit` → Worker verifies object exists in R2 (HEAD), writes D1 row.
8. Admin can edit metadata afterwards.

## Reading

| Format | Engine | Locator stored |
|---|---|---|
| EPUB, MOBI, AZW3 | foliate-js | EPUB CFI + percent |
| PDF | pdf.js (Range requests, lazy pages) | page number + percent |

Reader features: themes (light/sepia/dark), font size & family, margins, TOC, bookmarks, fullscreen, tap/swipe page turn, keyboard arrows.

**Progress sync:** debounced `PUT /api/progress/:bookId` every ~10 s while reading and on `visibilitychange`. Last-write-wins by `updated_at`. On open, if another device is further ahead: "Continue from 63% (iPhone)?".

**Offline (PWA):** Service Worker caches app shell; "Download for offline" stores book files in Cache Storage; progress queued locally and flushed when back online.

## D1 schema (draft)

```sql
users(id TEXT PK, email TEXT UNIQUE NOT NULL, name TEXT,
      password_hash TEXT NOT NULL, role TEXT CHECK(role IN ('admin','member')),
      must_change_password INT DEFAULT 0, disabled INT DEFAULT 0,
      created_at INT, updated_at INT)

sessions(token_hash TEXT PK, user_id TEXT REFERENCES users ON DELETE CASCADE,
         user_agent TEXT, created_at INT, last_seen_at INT, expires_at INT)

login_attempts(key TEXT PK, failures INT, locked_until INT, updated_at INT)

books(id TEXT PK, sha256 TEXT UNIQUE, status TEXT CHECK(status IN ('pending','ready')),
      title TEXT, sort_title TEXT, authors TEXT /*JSON*/, series TEXT, series_index REAL,
      description TEXT, language TEXT, publisher TEXT, published TEXT,
      format TEXT CHECK(format IN ('epub','mobi','azw3','pdf')),
      size_bytes INT, page_count INT, r2_key TEXT, cover_key TEXT,
      uploaded_by TEXT REFERENCES users, added_at INT, updated_at INT)

books_fts  -- FTS5(title, authors, series, description), kept in sync by triggers

tags(id INTEGER PK, name TEXT UNIQUE)
book_tags(book_id, tag_id, PRIMARY KEY(book_id, tag_id))

shelves(id TEXT PK, user_id TEXT, name TEXT, created_at INT)
shelf_books(shelf_id, book_id, position INT, PRIMARY KEY(shelf_id, book_id))

progress(user_id, book_id, locator TEXT, percent REAL, device TEXT,
         updated_at INT, finished INT DEFAULT 0, PRIMARY KEY(user_id, book_id))

annotations(id TEXT PK, user_id, book_id, type TEXT CHECK(type IN ('bookmark','highlight','note')),
            locator TEXT, text TEXT, note TEXT, color TEXT, created_at INT)
```

## API (v1)

```
POST   /api/auth/login            {email, password}
POST   /api/auth/logout
POST   /api/auth/logout-all
GET    /api/auth/me
POST   /api/auth/change-password  {current, next}

GET    /api/admin/users                      (admin)
POST   /api/admin/users           {email, name, role, tempPassword}
PATCH  /api/admin/users/:id       {role?, disabled?, name?}
POST   /api/admin/users/:id/reset-password

GET    /api/books?q=&tag=&author=&series=&shelf=&sort=&cursor=
GET    /api/books/:id
HEAD   /api/books/by-hash/:sha256            (admin)
PATCH  /api/books/:id                        (admin)
DELETE /api/books/:id                        (admin; deletes R2 objects too)
POST   /api/uploads                          (admin)
POST   /api/books/:id/commit                 (admin)

GET    /files/:id                 R2 stream, Range + ETag
GET    /covers/:id                Cache-Control: immutable

GET/PUT /api/progress/:bookId
GET    /api/progress?recent=1     "Continue reading" row
CRUD   /api/shelves, /api/shelves/:id/books
CRUD   /api/annotations?bookId=
```

## Frontend screens

- **Login** / **Change password** (forced on first login)
- **Library:** cover grid/list, search, filter by author/series/tag/format, sort; "Continue reading" row
- **Book detail:** metadata, progress, Read / Download / Save offline, edit (admin)
- **Reader:** full-screen, minimal chrome, settings drawer, TOC, bookmarks
- **Shelves**
- **Admin:** Upload (bulk, progress), Users (create, reset, disable, role)
- **Settings:** sessions/devices, theme

## Repo layout

```
library/
├─ wrangler.jsonc          # Worker, assets, D1 + R2 bindings
├─ vite.config.ts          # @cloudflare/vite-plugin + React
├─ migrations/             # D1 SQL migrations (drizzle-kit generated)
├─ scripts/create-admin.ts
├─ src/
│  ├─ worker/              # Hono app
│  │  ├─ index.ts
│  │  ├─ auth/  (password.ts, session.ts, middleware.ts)
│  │  ├─ routes/ (auth, admin, books, uploads, files, progress, shelves)
│  │  └─ db/schema.ts
│  ├─ web/                 # React SPA
│  │  ├─ pages/ components/ reader/ (foliate, pdf) lib/api.ts
│  │  └─ sw.ts             # service worker
│  └─ shared/              # zod schemas + types shared by both sides
└─ tests/                  # vitest + @cloudflare/vitest-pool-workers
```

## Secrets / config

- `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ACCOUNT_ID`, `R2_BUCKET` — R2 API token scoped to this bucket only (for presigning).
- R2 bucket CORS: allow `PUT` from the app origin only.
- Optional: custom domain on the Worker.

## Phases

| Phase | Scope |
|---|---|
| **1 – MVP** | Auth (login, sessions, create-admin script, forced password change), admin user management, upload EPUB/PDF, library grid, EPUB + PDF reader, progress sync |
| **2** | MOBI/AZW3, FTS search + filters, tags, shelves, metadata editing, bulk upload |
| **3** | PWA install + offline downloads, reader themes/fonts, bookmarks & highlights, "log out all devices" |
| **4 (optional)** | Metadata lookup (Open Library), OPDS feed, stats (time read, books finished) |

## Risks

- **PBKDF2 CPU cost** may brush the free-tier CPU limit on login → acceptable (rare); fallback is fewer iterations or Workers Paid ($5/mo).
- **DRM-protected / malformed MOBI** can't be read → show a clear error on upload.
- **Scanned PDFs** render but aren't searchable.
- **Free-tier limits** change over time → re-check before launch.
