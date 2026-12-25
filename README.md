# Library

A private, self-hosted ebook library that runs on Cloudflare (Workers + D1 + R2). Upload EPUB, MOBI, AZW3 and PDF files, read them in any browser, and pick up where you left off on any device. It installs as an app on a phone and works offline for the books you save. See [PLAN.md](PLAN.md) for the original design.

## What it does

**Library**
- Covers and list views, search (title, author, series), sorting, and 48 books per page with the page kept in the address.
- **Bookshelves:** All books, Currently reading, Read and **Want to read** (the list behind the "Want to Read" button). Categories sit in the left sidebar on a computer and as chips on a phone.
- Your own **lists** (favourites and so on), private, shared with everyone, or premium-only. **Select mode** works on every shelf and list: remove several books from a list, mark them read, or reset their progress in one go.
- **Bundles and series.** Books that share a series name group automatically into one card, ordered by volume number. Admins can also build bundles by hand, with custom labels. A bundle can be downloaded as one **ZIP** file.
- **Categories** (admin-managed) with filters, an "Uncategorized" view, and **bulk assignment**: tick many books, then add or remove a category in one go. A series card shows "3 of 12 volumes" when a filter hides some.
- **Bulk edit** (admins, and uploaders for their own books): in select mode on All books, **Edit details…** changes many books at once: who can see them (admins only), authors (add or replace), series (with automatic volume numbers in the order shown) and language. Only the fields you fill in change.
- **Browse by language:** a Languages section lists each language with a count. "ur", "Urdu" and "ur-PK" count as one.
- **Continue shortcut:** a series you have started shows "Continue · Vol. N", which opens the volume you were reading, or the next unfinished one.
- **Library health** (admins, account menu → Library health): lists books with no cover, author, language or description, an unrecognised language, no category, a series without a volume number, or a title that looks like a file name, plus counts of possible duplicates and unfinished uploads. For authors, language and category you can tick books and fix them all at once.
- **Duplicate finder** (admins, account menu → Duplicates): finds the same book uploaded twice in different files (same title and an overlapping author, never different volumes of a series), and lets you keep one.
- **Book requests:** members ask for a book they can't find; admins mark it added or decline it. A badge on the nav link shows how many are waiting.

**Reading**
- EPUB, MOBI/AZW3 and PDF in one reader with themes, fonts, margins, page-turn animation, a table of contents, page numbers, bookmarks, and a progress bar you can drag.
- **Search inside the book** (ebooks and PDFs).
- **Highlights and notes** in four colours, for ebooks and PDFs, private to each person. The **Notes & highlights** page (account menu) lists every one across all your books, searchable and filterable by colour or "with a note"; tap one to open the book at that spot.
- **Ratings:** give a book 1 to 5 stars and a note to yourself, private unless you tick "Share my rating and note", when other readers see the average and your note under your name (never your email); admins can take a shared note down. Sort the library by your rating or filter to 3, 4 or 5 stars and up. Admins can mark books **Recommended**, shown as a row at the top of everyone's main page.
- **Settings follow you:** dark mode, the reader's display settings (theme, font, size, scan clean-up and so on), grid or list view, grouped volumes, the stats measure, and which scans are shown as single pages are saved to your account and applied on every device you sign in on. The newest change wins. The PIN lock and saved-for-offline books stay on each device.
- Reading progress syncs across devices, and can be reset per book. **Mark as read** records a book you read in print or long ago (and takes it off Want to read).
- **Right-to-left books** (Arabic, Urdu, Kashmiri, Persian, Hebrew and others) turn pages the other way for taps, swipes, arrow keys and the seek bar. The direction comes from the language set on the book, or from the text itself; scanned PDFs follow the language you set.
- **New since your last visit:** a row of books added since you last looked (never your own uploads, never ones you can't see).
- **Your year in reading** (from the stats page): books finished, time, pages, busiest month, top books and a picture you can save.
- **What people read** (admins): most-read books and books nobody has opened, as counts only, never who read what.
- **Reading goal:** set books to finish this year and/or minutes to read each day; the stats page shows progress rings and whether you are ahead of or behind pace.
- **Reading stats and streaks** (account menu → Reading stats): current and longest streak, books finished, a 30-day chart and your most-read books, measured by **time**, **pages**, **words** or **sentences** (a toggle at the top). Time counts only while the page is open and you are active. Pages, words and sentences count what you reach by turning forward onto new ground; jumping around or re-reading in one sitting doesn't add. Scanned PDFs have no text, so they count pages only. Numbers are stored per day and book.

**Offline**
- A service worker lets the app open with no network. Tap **Save for offline** on any book and it can be read in airplane mode.
- Reading progress, highlights and bookmarks made offline are queued and sent when the connection returns.
- Saved books are listed on the **Offline** page. Signing out removes them from the device.

**Uploading**
- **Scan clean-up** (reader menu, PDFs): trim the dark edges around a photographed page, and boost the contrast so small print is darker on whiter paper.
- **Covers:** upload or replace a cover from **Edit details**, or change it while reviewing an upload. The picture is shrunk on your device (at most 480 × 720, WebP) and only the small copy is sent; the original is never stored.
- **Uploads for everyone** (experimental, admin: Settings → Uploads for everyone): while on, every member can upload with no approval, and chooses **Everyone** or **Only me** (admins still see all). Each member has **100 MB** of space (the books they uploaded), which an admin can change per person on the Users page; members can ask for more from the Upload page. Turning it off returns to per-person upload permission with approval.
- **Approval:** a book uploaded by someone who isn't an admin is published only after an admin approves it. Until then only the uploader and admins can see it (it never appears in lists, search, counts, bundles or downloads for anyone else). Admins see a count on the Admin menu and approve or remove uploads on the **Approvals** page. Admin uploads are published at once.
- Details, cover and a hash are read in the browser. The file starts sending while you review and correct the details; nothing is published until you confirm. Duplicates are caught up front.
- **Plain text (.txt, English):** a text file is turned into an EPUB in your browser and then uploaded like any other book. It is split at its own chapter headings if it has them; otherwise into even parts (about 1,500, 3,000 or 6,000 words, your choice) cut between sentences, with long unbroken text broken into paragraphs. Duplicates are caught as usual.
- **Find details online** looks a book up on Open Library (and Google Books if a key is set) and fills in title, authors, publisher, language and description.

**Access and accounts**
- Every book is **public**, **premium-only** or **private** (admins plus people you pick). Restricted books are invisible, not merely locked: they never appear in lists, search, counts, categories, bundles or downloads.
- Admins manage users (add, reset password, change role, disable), premium status and who may upload, and can make **invite links**: a one-time link (valid 1 to 30 days) that lets a person join and choose their own name, email and password. Only a hash of the link is stored. and see storage use against the Cloudflare free-plan limits.
- **Devices & sign-ins** (account menu): see where you are signed in, **rename** each device ("My Android"), sign any of them out, and get an in-app alert when a new device signs in or a wrong password is tried. The place shown is a rough guess (country and city) from the network; IP addresses are never stored.
- **Activity log** (admins, account menu → Activity): who changed what (books, users, categories, bundles, covers, requests) and recent sign-ins, kept for a year.
- **Install as an app:** a banner offers it where the browser supports it, with step-by-step help on iPhone and iPad.
- Optional **PIN lock** per device (account menu → Settings): asks for a PIN when you return to the app. A lock button in the reader locks it at once and returns you to the same page. The PIN is stored only on that device, as a salted hash. It keeps casual snoopers out; the account password is the real protection. Ten wrong PINs sign you out.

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

Builds the app, then runs the real worker in Miniflare with a throwaway database. The tests cover the access rules (who can see, count, download or change which book, through every route), book requests, bulk categories, sign-in alerts and device names, reading stats, the activity log, the duplicate finder, mark as read, cover replacement, the metadata lookup (with stand-ins for the outside services), and the ZIP writer. They are the safety net for the "restricted books never leak" promise, so extend them when adding any route that returns books.

## Deploy to Cloudflare

```bash
npx wrangler login
npx wrangler d1 create library              # copy the database_id into wrangler.jsonc
npx wrangler r2 bucket create library-books
npm run db:migrate:remote
npm run deploy                              # type-check, build, generate the service worker, deploy
npm run create-admin -- --email you@example.com --remote
```

Then open https://books.ofshahjee.qzz.io (the `*.workers.dev` URL redirects there) and sign in. Add users under **Admin → Manage users** (they get a temporary password and must change it at first login).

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
