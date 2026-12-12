import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireReady, requireUploader } from "../auth/middleware";

// Looks up book details so uploaders can fill in or correct metadata. Sources: Hardcover (series, newer books),
// Google Books (descriptions), Open Library (broad, no key). Hardcover and Google Books need a key (see README / secrets).
// The lookups run here, not in the browser: members' devices never contact an outside service, and only the
// title/author/ISBN that was typed is sent (nothing about the person or the library).
export const lookup = new Hono<AppEnv>();
lookup.use("*", requireReady, requireUploader);

type Source = "hardcover" | "google" | "openlibrary";
interface Candidate {
  source: Source; key: string | null; title: string; authors: string[]; year: number | null; publisher: string | null;
  language: string | null; isbn: string | null; series: string | null; seriesIndex: number | null; description: string | null;
}

const UA = { "user-agent": "library-app/1.0 (self-hosted ebook library)", accept: "application/json" };
const clean = (v: unknown, n = 200) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const text = (v: unknown, n: number) => clean(String(v ?? "").replace(/<\/?(?:br|p|div|li|ul|ol|h\d)[^>]*>/gi, " ").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'"), n) || null;
const yearOf = (v: unknown) => { const m = /\b(1[0-9]{3}|20[0-9]{2})\b/.exec(String(v ?? "")); return m ? Number(m[1]) : null; };
const timeout = () => AbortSignal.timeout(7000);

// ---- Open Library (no key) ----
const OL = "https://openlibrary.org";
const LANG3: Record<string, string> = {
  eng: "en", fre: "fr", fra: "fr", ger: "de", deu: "de", spa: "es", ita: "it", por: "pt", rus: "ru", jpn: "ja", chi: "zh", zho: "zh",
  ara: "ar", hin: "hi", dut: "nl", nld: "nl", pol: "pl", tur: "tr", kor: "ko", swe: "sv", dan: "da", nor: "no", fin: "fi", lat: "la",
  gre: "el", ell: "el", heb: "he", cze: "cs", ces: "cs", hun: "hu", ukr: "uk", ind: "id", urd: "ur", ben: "bn", per: "fa", fas: "fa",
};
async function openLibrary(q: { title: string; author: string; isbn: string }): Promise<Candidate[]> {
  const p = new URLSearchParams({ limit: "6", fields: "key,title,subtitle,author_name,first_publish_year,publisher,language,isbn" });
  if (q.isbn) p.set("isbn", q.isbn); else { p.set("title", q.title); if (q.author) p.set("author", q.author); }
  const res = await fetch(`${OL}/search.json?${p}`, { headers: UA, signal: timeout() });
  if (!res.ok) throw new Error(`Open Library ${res.status}`);
  const data: any = await res.json();
  return (data.docs ?? []).slice(0, 6).map((d: any): Candidate => {
    const langs: string[] = (d.language ?? []).map((l: string) => LANG3[l]).filter(Boolean);
    return {
      source: "openlibrary", key: typeof d.key === "string" && /^\/works\/OL\d+W$/.test(d.key) ? d.key : null,
      title: clean([d.title, d.subtitle].filter(Boolean).join(": "), 500), authors: (d.author_name ?? []).slice(0, 10).map((a: string) => clean(a)),
      year: Number.isInteger(d.first_publish_year) ? d.first_publish_year : null, publisher: clean(d.publisher?.[0], 300) || null,
      language: new Set(langs).size === 1 ? langs[0]! : null, // many editions list many languages: only trust an unambiguous one
      isbn: d.isbn?.[0] ? clean(d.isbn[0], 20) : null, series: null, seriesIndex: null, description: null,
    };
  });
}

// ---- Google Books (needs GOOGLE_BOOKS_KEY) ----
async function googleBooks(key: string, q: { title: string; author: string; isbn: string }): Promise<Candidate[]> {
  const query = q.isbn ? `isbn:${q.isbn}` : [`intitle:${q.title}`, q.author && `inauthor:${q.author}`].filter(Boolean).join("+");
  const p = new URLSearchParams({ q: query, maxResults: "6", printType: "books", key,
    fields: "items(volumeInfo(title,subtitle,authors,publisher,publishedDate,description,language,industryIdentifiers))" });
  const res = await fetch(`https://www.googleapis.com/books/v1/volumes?${p}`, { headers: UA, signal: timeout() });
  if (!res.ok) throw new Error(`Google Books ${res.status}`);
  const data: any = await res.json();
  return (data.items ?? []).slice(0, 6).map((it: any): Candidate => {
    const v = it.volumeInfo ?? {};
    const ids: { type: string; identifier: string }[] = v.industryIdentifiers ?? [];
    return {
      source: "google", key: null, title: clean([v.title, v.subtitle].filter(Boolean).join(": "), 500),
      authors: (v.authors ?? []).slice(0, 10).map((a: string) => clean(a)), year: yearOf(v.publishedDate),
      publisher: clean(v.publisher, 300) || null, language: /^[a-z]{2}$/.test(v.language ?? "") ? v.language : null,
      isbn: clean((ids.find((i) => i.type === "ISBN_13") ?? ids[0])?.identifier, 20) || null,
      series: null, seriesIndex: null, description: text(v.description, 5000),
    };
  });
}

// ---- Hardcover (needs HARDCOVER_TOKEN): GraphQL search; knows series and volume numbers ----
async function hardcover(token: string, q: { title: string; author: string; isbn: string }): Promise<Candidate[]> {
  const term = q.isbn || [q.title, q.author].filter(Boolean).join(" ");
  const res = await fetch("https://api.hardcover.app/v1/graphql", {
    method: "POST", signal: timeout(),
    headers: { ...UA, "content-type": "application/json", authorization: /^bearer /i.test(token) ? token : `Bearer ${token}` },
    body: JSON.stringify({ query: "query($q: String!) { search(query: $q, query_type: \"Book\", per_page: 6, page: 1) { results } }", variables: { q: term } }),
  });
  if (!res.ok) throw new Error(`Hardcover ${res.status}`);
  const data: any = await res.json();
  if (data.errors?.length) throw new Error("Hardcover rejected the request");
  let results = data?.data?.search?.results;
  if (typeof results === "string") { try { results = JSON.parse(results); } catch { results = null; } }
  return ((results?.hits ?? []) as any[]).slice(0, 6).map((h): Candidate => {
    const d = h.document ?? {};
    const pos = d.featured_series?.position ?? d.featured_series_position ?? null;
    const idx = pos != null && Number.isFinite(Number(pos)) ? Number(pos) : null;
    return {
      source: "hardcover", key: null, title: clean([d.title, d.subtitle].filter(Boolean).join(": "), 500),
      authors: (d.author_names ?? []).slice(0, 10).map((a: string) => clean(a)), year: Number.isInteger(d.release_year) ? d.release_year : yearOf(d.release_date),
      publisher: null, language: null, isbn: d.isbns?.[0] ? clean(d.isbns[0], 20) : null,
      series: clean(d.featured_series?.series?.name ?? d.series_names?.[0], 300) || null, seriesIndex: idx, description: text(d.description, 5000),
    };
  });
}

/** Which outside sources are set up (so the page can say so). */
lookup.get("/sources", (c) => c.json({ openlibrary: true, google: !!c.env.GOOGLE_BOOKS_KEY, hardcover: !!c.env.HARDCOVER_TOKEN }));

/** GET /api/lookup?title=&author=&isbn= -> candidates from every configured source, best-informed first. */
lookup.get("/", async (c) => {
  const title = clean(c.req.query("title"));
  const author = clean(c.req.query("author"));
  const isbn = clean(c.req.query("isbn"), 20).replace(/[^0-9Xx]/g, "");
  if (!title && !isbn) return c.json({ error: "Enter a title or an ISBN" }, 400);
  const q = { title, author, isbn };
  const jobs: { source: Source; run: Promise<Candidate[]> }[] = [];
  if (c.env.HARDCOVER_TOKEN) jobs.push({ source: "hardcover", run: hardcover(c.env.HARDCOVER_TOKEN, q) });
  if (c.env.GOOGLE_BOOKS_KEY) jobs.push({ source: "google", run: googleBooks(c.env.GOOGLE_BOOKS_KEY, q) });
  jobs.push({ source: "openlibrary", run: openLibrary(q) });
  const settled = await Promise.allSettled(jobs.map((j) => j.run));
  const results: Candidate[] = [];
  const failed: Source[] = [];
  settled.forEach((s, i) => { if (s.status === "fulfilled") results.push(...s.value); else failed.push(jobs[i]!.source); });
  if (!results.length && failed.length === jobs.length) return c.json({ error: "The lookup services aren't answering right now. Please try again in a moment." }, 502);
  return c.json({ results, failed });
});

/** GET /api/lookup/description?key=/works/OL123W -> an Open Library work's description, if it has one. */
lookup.get("/description", async (c) => {
  const key = c.req.query("key") ?? "";
  if (!/^\/works\/OL\d+W$/.test(key)) return c.json({ error: "Invalid key" }, 400);
  try {
    const get = async (k: string) => { const r = await fetch(`${OL}${k}.json`, { headers: UA, signal: timeout() }); if (!r.ok) throw new Error("x"); return r.json() as Promise<any>; };
    let w = await get(key);
    if (w?.type?.key === "/type/redirect" && /^\/works\/OL\d+W$/.test(w.location ?? "")) w = await get(w.location);
    const d = typeof w.description === "string" ? w.description : w.description?.value;
    return c.json({ description: d ? text(d, 5000) : null });
  } catch {
    return c.json({ description: null });
  }
});
