# Next steps (ideas, not yet chosen)

Nothing here is built. The user picks which to build, then asks for commit and PR, and after merging, "deploy" (add "migrate" when there is a migration).

Updated 2026-12-19. Built and no longer on this list: open uploads with storage limits, AI covers and descriptions (daily limits, "written with AI" note), replacing a book's file, the tabbed Manage section, sharing your own book with chosen people, and guest sharing (one-book links, optional browsing of the public library, tracing and ending guests, clearing finished links).

## Uploads and sharing
1. **My uploads page**: one list of the books a member uploaded with size, visibility and a delete button, next to the "N MB of 100 MB" bar.
2. **Tell people about space requests**: a notice to the member when an admin raises their limit or declines (the notices table already exists).
3. **Upload a ZIP of books**: add many at once; each file goes through the normal upload flow and counts against the person's space.
4. **Keep the previous file for 30 days after Replace file**: lets an admin undo a bad replacement. Costs storage, so make it admin-only and optional.

## Guest sharing follow-ups
5. **A friendly "this link is no longer active" screen** for a guest whose session is ended while they are reading. Today they land on the sign-in page.
6. **Tell the sharer when a guest opens their link** (a notice), so they know it was used.
7. **Guest links for a whole bundle or series**: one link, several books, same limits and tracing.

## AI (admin tools, covered by the daily limits)
8. **Write missing descriptions in bulk**: from Library health, tick books with no description, get drafts, accept or skip each. Uses the same daily cap and "written with AI" mark.
9. **Fill missing covers in bulk**: suggest a cover from Open Library first, and AI as a fallback; the admin accepts or skips each.
10. **AI use this month**: how many covers and descriptions were made and about what it cost, from our own count (Google has no balance API).

## Library care
11. **Trash for deleted books**: deleted books stay hidden for 30 days so an admin can restore them. The user declined backups, so keep this small.
12. **Per-book reading direction**: a switch to force left-to-right or right-to-left for files whose language is wrong or missing.
13. **Page jump with thumbnails** for scanned PDFs: a strip of small pages to jump quickly.

## Reading
14. **Read aloud** (text books only): speech playback, and an estimate of time left in the book.
15. **OCR search for scans** (experimental): make scanned PDFs searchable in the browser.
16. **Reading sessions timeline**: a day-by-day view in Year in reading showing which books and for how long.

## Check before building
- **Toolkit AI reads lose their result on phones** (bug, paused 2026-12-28). `POST /api/toolkit/ocr` and `/pdf` (`src/worker/routes/toolkit.ts`) hold one silent request open while Gemini works (timeouts: OCR 150 s, PDF layout 180 s). The client (`src/web/lib/api.ts`, called from `BookMaker.tsx` and `PdfMaker.tsx`) has no timeout, retry or keepalive. When Gemini is slow, a phone locks its screen, switches apps or changes network, and the response is lost. AI Studio still shows the call, the daily cap is spent, and the text never reaches the phone. Not reproduced on a phone; this is the reading of the code.
  - **Planned fix**: job and polling. `POST` returns a job id at once; the phone polls `GET /ocr/:id` (and `/pdf/:id`).
  - **KV alone cannot do it**: `waitUntil` work is cut off about 30 s after the reply (from memory, untested), and Gemini can take longer. Choose one:
    1. **Durable Object (SQLite, works on the free plan)** runs the Gemini call and holds the result. Needs a binding and migration in `wrangler.jsonc`. Recommended.
    2. **Cloudflare Queue + KV**: consumer runs up to 15 min, KV holds the result. Needs the Workers paid plan.
    3. `waitUntil` + KV only: smallest, but does not fix the slow calls.
  - Refund the daily cap when a job fails (`limited` in `src/worker/ai.ts` refunds on status 400 and above). Fix both routes together.
  - Quick patch if wanted sooner: screen wake lock while reading, retry on network error, clearer "connection lost" message. A retry pays Gemini again.
- A **Resume button** on the home page and the app icon menu (the reader already remembers the place).
- A **screen dimmer** below what the theme allows (the reader has some brightness setting; confirm what is missing).

## Notes
- The next migration is **0044**. Anything that adds a table or column needs one.
- The Dev Factory guard refuses pushes to `main`: work goes on a branch with a pull request. After the user merges it, run the remote migration (if any) and `npm run deploy`.
- Experimental switches live in Settings (admin): Uploads for everyone, Guest sharing, Research. All are off by default.
- Gemini: the key is the `GEMINI_API_KEY` secret; models can be changed with `GEMINI_IMAGE_MODEL` and `GEMINI_TEXT_MODEL`. Daily limits are set in Settings.
- Guest sessions are deny-by-default (`src/worker/auth/guest.ts` holds the allowlist). A new reader feature that calls a new API route needs a decision on whether guests may use it.
- Keep features small. The user has dropped ideas that were "too much work for now".
