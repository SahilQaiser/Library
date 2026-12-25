# Project memories (for future agents)

Self-hosted ebook library ("Library"). Cloudflare Workers + D1 + R2. Live at https://books.ofshahjee.qzz.io (the old library.lakutmakut1.workers.dev redirects there). GitHub: SahilQaiser/Library. See README.md for the feature list.

## Stack
- Worker: Hono 5 (`src/worker/`, routes in `src/worker/routes/`), D1 with numbered migrations (`migrations/0001`–`0023`), R2 bucket `library-books`.
- Web: React 19, react-router 7, TanStack Query 5, Tailwind 4 (`src/web/`). Reader uses vendored foliate-js (`vendor/foliate-js/`); `pdf.js` there is modified (search text, split halves, trim/contrast, `looksLikeSpreads`).
- Service worker generated from `scripts/sw.template.js` by `scripts/gen-sw.mjs`. It skips `/api/admin`, `/api/invite`, `/api/lookup`, `/api/auth/*` (except `/api/auth/me`); navigations are network-first (4 s timeout).
- `wrangler.jsonc` uses `not_found_handling: single-page-application`, so a missing asset returns index.html.

## Commands
- `npm run build` = `tsc --noEmit && vite build && node scripts/gen-sw.mjs`
- `npm test` = build + `node --test "tests/*.test.mjs"` (Miniflare; 59 tests passing at last run)
- `npm run deploy` = build + `wrangler deploy`
- Remote migrations: `npx wrangler d1 migrations apply library --remote`
- Local: `npx wrangler d1 migrations apply library --local` after adding a migration, otherwise the local API returns 500.

## Working agreement with the user
- Ideas are proposed first; the user picks. Build only what they choose ("go ahead and build it").
- Commit, push and deploy ONLY when asked ("commit, push and deploy"; add "migrate" when there's a migration).
- The user then reports "tested on live, working fine".
- Keep scope small. Declined ideas: backups/exports, highlight export, Urdu font, contents editor for scans, and the stale-build auto-reload fix (the error fixed itself; code was discarded).
- Unbuilt ideas: ZIP upload of books, per-book reading-direction switch, screen dimmer, fill missing covers/details from Open Library, OCR search for scans, read aloud / time-left (text books only).

## Key design facts
- Access model in `src/worker/access.ts`: `canSeeSql` for non-admins also requires `(approved = 1 OR uploaded_by = user)`. Non-admin uploads wait for admin approval.
- Settings sync: `src/web/lib/prefs.ts` + `/api/prefs` + `user_prefs` table. Allowed keys are a fixed set (theme, reader.settings, library.view, library.group, upload.txtLength, stats.metric, library.sidebar) plus `reader.split.<bookId>`. Newest timestamp wins per key. Hooks must skip writing defaults on first mount or they override synced values.
- Right-to-left reading: library language (name or code, e.g. "Urdu"/"ur") overrides file direction; scanned PDFs follow the library language. Most Urdu/Kashmiri/Arabic books here are scans, not text.
- Split two-page scans: per device setting, auto-suggested, plus per-book `two_page` mark (migration 0018). The pdf.js iframe needs `width/height` passed with `region`, and `clip-path: inset(0)` instead of `overflow:hidden` (clipped on 3x phones).
- .txt upload is converted to EPUB in the browser, English only (`txt.ts`, `txtCore.ts`). `txtCore.ts` has no imports because Node tests import `.ts` directly (no extensionless imports in test-imported files).
- Language names: `src/worker/lang.ts` has a built-in table because workerd's `Intl.DisplayNames` lacks e.g. Kashmiri.
- Stats can toggle time/pages/words/sentences. Duplicate stats on page unload are avoided by optimistic settle when `keepalive`.
- Header uses `z-40` so bundle-card overlays don't appear over the phone menu.
- PDFs with built-in bookmarks already show in the Contents list.
- Features built so far: duplicate finder, device rename, mark read / "Want to read" shelf, pagination (48/page), browse by language, bulk edit, phone Filters/Lists sheets, cover upload, ratings, reading goal, notes & highlights page, scan clean-up, library health page, new-since-last-visit, invite links, "What people read", year in reading, shared reviews (opt-in), collapsible sidebar sections.

## Testing notes (Windows, Git Bash)
- Production build + `npx vite preview --port 5200`, Playwright (Python) scripts in a temp folder. Use `service_workers="block"` so `page.route` sees asset requests.
- Tests insert users/sessions directly into D1. Use unique id prefixes for fixtures (e.g. 'be-', 'hl-', 'nw-', 'lg-'); never `DELETE ... LIKE 'bk-%'`.
- Create a local test-only admin for browser checks and delete test data afterwards.
- Stop only processes you started (find the PID by port with netstat, `taskkill //PID`); never kill all node. Bash `UID` is readonly; use another variable name.
- A tab open across a deploy can show "Failed to load module script ... text/html" (old hashed chunk). A plain reload fixes it; no code change is wanted.

## Privacy
- Treat user personal details as private; never send them to external services.
- The user enters their own API secrets via `wrangler secret put`. Never store passwords, tokens or keys in files.
