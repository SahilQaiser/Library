# Library

A private, self-hosted ebook library that runs on Cloudflare (Workers + D1 + R2). Upload EPUB, MOBI, AZW3 and PDF files, read them in any browser, and pick up where you left off on any device. It installs as an app on a phone and works offline for the books you save. See [PLAN.md](PLAN.md) for the original design.

## What it does

**Library**
- Covers and list views, search (title, author, series), sorting, and your own lists ("Want to Read", favourites, and so on). Lists can be private, shared with everyone, or premium-only.
- **Bundles and series.** Books that share a series name group automatically into one card, ordered by volume number. Admins can also build bundles by hand, with custom labels. A bundle can be downloaded as one **ZIP** file.
- **Categories** (admin-managed) with filters, an "Uncategorized" view, and **bulk assignment**: tick many books, then add or remove a category in one go.
- **Book requests:** members ask for a book they can't find; admins mark it added or decline it. A badge on the nav link shows how many are waiting.

**Reading**
- EPUB, MOBI/AZW3 and PDF in one reader with themes, fonts, margins, page-turn animation, a table of contents, page numbers, bookmarks, and a progress bar you can drag.
- **Search inside the book** (ebooks and PDFs).
- **Highlights and notes** in four colours, for ebooks and PDFs, private to each person.
- Reading progress syncs across devices, and can be reset per book.

**Offline**
- A service worker lets the app open with no network. Tap **Save for offline** on any book and it can be read in airplane mode.
- Reading progress, highlights and bookmarks made offline are queued and sent when the connection returns.
- Saved books are listed on the **Offline** page. Signing out removes them from the device.

**Uploading**
- Details, cover and a hash are read in the browser. The file starts sending while you review and correct the details; nothing is published until you confirm. Duplicates are caught up front.
- **Find details online** looks a book up on Open Library (and Google Books if a key is set) and fills in title, authors, publisher, language and description.

**Access and accounts**
- Every book is **public**, **premium-only** or **private** (admins plus people you pick). Restricted books are invisible, not merely locked: they never appear in lists, search, counts, categories, bundles or downloads.
- Admins manage users, premium status and who may upload, and see storage use against the Cloudflare free-plan limits.
- Optional **PIN lock** per device (account menu → Settings): asks for a PIN when you return to the app. The PIN is stored only on that device, as a salted hash. It keeps casual snoopers out; the account password is the real protection. Ten wrong PINs sign you out.

## Local development

```bash
npm install
npm run db:migrate:local
npm run create-admin -- --email you@example.com --name "You"   # prompts for a password
npm run dev                                                      # http://localhost:5173
```

Local D1 and R2 are simulated in `.wrangler/state` (delete that folder to reset). The service worker is only built for production, so offline behaviour is tested with `npm run build` and `npm run preview`.

## Tests

```bash
npm test
```

Builds the app, then runs the real worker in Miniflare with a throwaway database. The tests cover the access rules (who can see, count, download or change which book, through every route), book requests, bulk categories, the metadata lookup (with stand-ins for the outside services), and the ZIP writer. They are the safety net for the "restricted books never leak" promise, so extend them when adding any route that returns books.

## Deploy to Cloudflare

```bash
npx wrangler login
npx wrangler d1 create library              # copy the database_id into wrangler.jsonc
npx wrangler r2 bucket create library-books
npm run db:migrate:remote
npm run deploy                              # type-check, build, generate the service worker, deploy
npm run create-admin -- --email you@example.com --remote
```

Then open the `*.workers.dev` URL and sign in. Add users under **Admin → Manage users** (they get a temporary password and must change it at first login).

**Updating:** run `npm run db:migrate:remote` first if the new version added a file under `migrations/`, then `npm run deploy`. Open the site twice after a deploy so the new version of the app takes over from the cached one.

## Optional: richer metadata lookup

"Find details online" always searches Open Library. Google Books (better descriptions) switches on when a key is set:

- Create an API key for the Books API in Google Cloud, then `npx wrangler secret put GOOGLE_BOOKS_KEY`. Google gives no free quota without a key.

For local development put `GOOGLE_BOOKS_KEY=...` in `.dev.vars`. Nothing breaks if the key is missing. Lookups run on the server, so readers' devices never contact the outside services, and only the title, author or ISBN that was typed is sent.

## How it is put together

| Part | Where |
| --- | --- |
| API (Hono) and access rules | `src/worker/` (`access.ts` holds the visibility rules every query goes through) |
| App (React, React Router, TanStack Query, Tailwind) | `src/web/` |
| Reader engine (EPUB, MOBI/AZW3, PDF) | `vendor/foliate-js/` (vendored, MIT) |
| Database migrations | `migrations/` (numbered, applied in order) |
| Service worker template and generator | `scripts/sw.template.js`, `scripts/gen-sw.mjs` |
| Security headers and CSP | `public/_headers` |
| Tests | `tests/` |

## Notes

- Uploads go through the Worker (streamed straight into R2, no buffering) and are limited to **100 MB** per file on the free plan.
- Metadata, covers and hashes are computed in the browser, so the Worker stays within the free CPU limit. The same goes for ZIP downloads, which are assembled in the browser.
- Offline and PIN-lock state live in the browser (`localStorage` and Cache Storage). On iOS, Safari may clear a site's stored data after about a week of not using it, unless the site is added to the home screen.
- A series name can contain any characters; series pages are addressed by an encoded form of the name so that "/" and "?" survive a reload.
- `vendor/foliate-js` is a vendored copy of [foliate-js](https://github.com/johnfactotum/foliate-js) (MIT), with a small addition in `pdf.js` that exposes each page's text for in-book search.
- `@cloudflare/vite-plugin` is pinned to 1.x because 2.x requires a different config format.
