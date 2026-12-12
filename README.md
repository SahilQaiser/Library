# Library

Self-hosted eBook library on Cloudflare (Workers + D1 + R2). Upload EPUB / MOBI / AZW3 / PDF, read in any browser, progress syncs across devices. See [PLAN.md](PLAN.md) for the design.

## Local development

```bash
npm install
npm run db:migrate:local
npm run create-admin -- --email you@example.com --name "You"   # prompts for password
npm run dev                                                      # http://localhost:5173
```

Local D1/R2 are simulated in `.wrangler/state` (delete that folder to reset).

## Deploy to Cloudflare

```bash
npx wrangler login
npx wrangler d1 create library              # copy the database_id into wrangler.jsonc
npx wrangler r2 bucket create library-books
npm run db:migrate:remote
npm run deploy
npm run create-admin -- --email you@example.com --remote
```

Then open the `*.workers.dev` URL and sign in. Add users under **Users** (they get a temporary password and must change it at first login).

## Optional: richer metadata lookup

"Find details online" always searches Open Library. Two more sources switch on when their keys are set as secrets:

- **Hardcover** (series names and volume numbers): create a free account, copy your API token from the account's API page, then `npx wrangler secret put HARDCOVER_TOKEN`.
- **Google Books** (descriptions): create an API key for the Books API in Google Cloud, then `npx wrangler secret put GOOGLE_BOOKS_KEY`. Google gives no free quota without a key.

For local development put the same names in `.dev.vars` (`HARDCOVER_TOKEN=...`). Nothing breaks if a key is missing.

## Notes

- Uploads go through the Worker (streamed straight into R2, no buffering) and are limited to **100 MB** per file on the free plan.
- Metadata, covers and hashes are computed in the browser, so the Worker stays within the free CPU limit.
- `vendor/foliate-js` is a vendored copy of [foliate-js](https://github.com/johnfactotum/foliate-js) (MIT) which renders EPUB, MOBI/AZW3 and PDF.
- `@cloudflare/vite-plugin` is pinned to 1.x because 2.x requires a different config format.
