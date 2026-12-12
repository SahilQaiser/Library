import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireReady, requireUploader } from "../auth/middleware";

// Looks up book details on Open Library so uploaders can fill in or correct metadata.
// The lookup runs here, not in the browser: members' devices never contact the outside service,
// and only the title/author/ISBN that was typed is sent (nothing about the person or the library).
export const lookup = new Hono<AppEnv>();
lookup.use("*", requireReady, requireUploader);

const OL = "https://openlibrary.org";
const HEADERS = { "user-agent": "library-app/1.0 (self-hosted ebook library)", accept: "application/json" };
const clean = (v: string | undefined, n = 200) => (v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// Open Library uses 3-letter language codes; the library stores 2-letter ones.
const LANG: Record<string, string> = {
  eng: "en", fre: "fr", fra: "fr", ger: "de", deu: "de", spa: "es", ita: "it", por: "pt", rus: "ru", jpn: "ja", chi: "zh", zho: "zh",
  ara: "ar", hin: "hi", dut: "nl", nld: "nl", pol: "pl", tur: "tr", kor: "ko", swe: "sv", dan: "da", nor: "no", fin: "fi", lat: "la",
  gre: "el", ell: "el", heb: "he", cze: "cs", ces: "cs", hun: "hu", ukr: "uk", ind: "id", urd: "ur", ben: "bn", per: "fa", fas: "fa",
};

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(7000), cf: { cacheTtl: 86400, cacheEverything: true } } as RequestInit);
  if (!res.ok) throw new Error(`lookup failed (${res.status})`);
  return res.json();
}

/** GET /api/lookup?title=&author=&isbn= -> up to 8 candidate editions. */
lookup.get("/", async (c) => {
  const title = clean(c.req.query("title"));
  const author = clean(c.req.query("author"));
  const isbn = clean(c.req.query("isbn"), 20).replace(/[^0-9Xx]/g, "");
  if (!title && !isbn) return c.json({ error: "Enter a title or an ISBN" }, 400);
  const p = new URLSearchParams({ limit: "8", fields: "key,title,subtitle,author_name,first_publish_year,publisher,language,isbn,cover_i" });
  if (isbn) p.set("isbn", isbn);
  else { p.set("title", title); if (author) p.set("author", author); }
  try {
    const data = await getJson(`${OL}/search.json?${p}`);
    const results = (data.docs ?? []).slice(0, 8).map((d: any) => {
      const langs: string[] = (d.language ?? []).map((l: string) => LANG[l]).filter(Boolean);
      return {
        key: typeof d.key === "string" && /^\/works\/OL\d+W$/.test(d.key) ? d.key : null,
        title: clean([d.title, d.subtitle].filter(Boolean).join(": "), 500),
        authors: (d.author_name ?? []).slice(0, 10).map((a: string) => clean(a)),
        year: Number.isInteger(d.first_publish_year) ? d.first_publish_year : null,
        publisher: clean(d.publisher?.[0], 300) || null,
        language: new Set(langs).size === 1 ? langs[0] : null, // many editions list many languages: only trust an unambiguous one
        isbn: d.isbn?.[0] ? clean(String(d.isbn[0]), 20) : null,
        hasCover: !!d.cover_i,
      };
    });
    return c.json({ results });
  } catch {
    return c.json({ error: "The lookup service isn't answering right now. Please try again in a moment." }, 502);
  }
});

/** GET /api/lookup/description?key=/works/OL123W -> the work's description, if it has one. */
lookup.get("/description", async (c) => {
  const key = c.req.query("key") ?? "";
  if (!/^\/works\/OL\d+W$/.test(key)) return c.json({ error: "Invalid key" }, 400);
  try {
    let w = await getJson(`${OL}${key}.json`);
    if (w?.type?.key === "/type/redirect" && /^\/works\/OL\d+W$/.test(w.location ?? "")) w = await getJson(`${OL}${w.location}.json`);
    const d = typeof w.description === "string" ? w.description : w.description?.value;
    return c.json({ description: d ? clean(String(d), 5000) : null });
  } catch {
    return c.json({ description: null });
  }
});
