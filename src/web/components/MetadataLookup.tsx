import { useEffect, useState } from "react";
import { api } from "../lib/api";

type Source = "hardcover" | "google" | "openlibrary";
interface Candidate {
  source: Source; key: string | null; title: string; authors: string[]; year: number | null; publisher: string | null; language: string | null;
  isbn: string | null; series: string | null; seriesIndex: number | null; description: string | null;
}
const SOURCE_NAME: Record<Source, string> = { hardcover: "Hardcover", google: "Google Books", openlibrary: "Open Library" };
export interface FoundDetails { title: string; authors: string[]; publisher: string | null; language: string | null; description: string | null; series: string | null; seriesIndex: number | null }

/**
 * "Find details online": search Open Library (through the server) and hand the chosen edition's details back.
 * Nothing is saved here; the caller fills its form and the person still reviews it before saving.
 */
const rowId = (c: Candidate) => `${c.source}:${c.isbn ?? c.title}`;

export default function MetadataLookup({ title, authors, onPick }: { title: string; authors: string; onPick: (d: FoundDetails) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState({ title: "", author: "", isbn: "" });
  const [results, setResults] = useState<Candidate[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [sources, setSources] = useState<{ hardcover: boolean; google: boolean } | null>(null);
  const [failed, setFailed] = useState<Source[]>([]);
  useEffect(() => { if (open && !sources) api<{ hardcover: boolean; google: boolean }>("/api/lookup/sources").then(setSources).catch(() => {}); }, [open, sources]);

  async function search() {
    setBusy("search"); setErr(""); setResults(null); setFailed([]);
    try {
      const p = new URLSearchParams({ title: q.title, author: q.author, isbn: q.isbn });
      const r = await api<{ results: Candidate[]; failed: Source[] }>(`/api/lookup?${p}`);
      setResults(r.results); setFailed(r.failed);
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(null); }
  }

  async function pick(c: Candidate) {
    setBusy(rowId(c)); setErr("");
    let description: string | null = c.description;
    if (!description && c.key) { try { description = (await api<{ description: string | null }>(`/api/lookup/description?key=${encodeURIComponent(c.key)}`)).description; } catch { /* details without a description are still useful */ } }
    onPick({ title: c.title, authors: c.authors, publisher: c.publisher, language: c.language, description, series: c.series, seriesIndex: c.seriesIndex });
    setBusy(null); setOpen(false);
  }

  if (!open) {
    return <button type="button" className="text-sm text-link hover:underline" onClick={() => { setQ({ title, author: authors.split(",")[0]?.trim() ?? "", isbn: "" }); setResults(null); setErr(""); setOpen(true); }}>🔎 Find details online</button>;
  }
  return (
    <div className="rounded-lg border border-line bg-sunken/50 p-3 text-sm">
      <div className="mb-2 flex items-center justify-between">
        <strong>Find details online</strong>
        <button type="button" className="text-muted hover:underline" onClick={() => setOpen(false)}>Close</button>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_8rem_auto]" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(); } }}>
        <input className="input" placeholder="Title" value={q.title} maxLength={200} onChange={(e) => setQ({ ...q, title: e.target.value })} aria-label="Title to look up" />
        <input className="input" placeholder="Author" value={q.author} maxLength={200} onChange={(e) => setQ({ ...q, author: e.target.value })} aria-label="Author to look up" />
        <input className="input" placeholder="or ISBN" inputMode="numeric" value={q.isbn} maxLength={20} onChange={(e) => setQ({ ...q, isbn: e.target.value })} aria-label="ISBN to look up" />
        <button type="button" className="btn !py-1.5" onClick={() => void search()} disabled={busy === "search" || (!q.title.trim() && !q.isbn.trim())}>{busy === "search" ? "Searching…" : "Search"}</button>
      </div>
      <p className="mt-1 text-xs text-muted">Searching {["Hardcover", "Google Books", "Open Library"].filter((n) => n === "Open Library" || (n === "Hardcover" ? sources?.hardcover : sources?.google)).join(", ")}. Only the words above are sent. You can still edit everything before saving.{sources && (!sources.hardcover || !sources.google) ? ` (${[!sources.hardcover && "Hardcover", !sources.google && "Google Books"].filter(Boolean).join(" and ")} not set up.)` : ""}</p>
      {err && <p role="alert" className="mt-2 text-red-700 dark:text-red-400">{err}</p>}
      {failed.length > 0 && results && <p className="mt-2 text-xs text-muted">{failed.map((f) => SOURCE_NAME[f]).join(", ")} didn’t answer; showing the rest.</p>}
      {results && results.length === 0 && <p className="mt-2 text-muted">No matches. Try fewer words, or the ISBN.</p>}
      {results && results.length > 0 && (
        <ul className="mt-2 divide-y divide-line rounded border border-line bg-surface">
          {results.map((c, i) => (
            <li key={i} className="flex items-center gap-3 p-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{c.title}</div>
                <div className="truncate text-xs text-muted">{[c.authors.join(", "), c.series && `${c.series}${c.seriesIndex != null ? ` #${c.seriesIndex}` : ""}`, c.publisher, c.year].filter(Boolean).join(" · ") || "No further details"}</div>
                <div className="text-[11px] text-muted/80">{SOURCE_NAME[c.source]}{c.description ? " · has description" : ""}</div>
              </div>
              <button type="button" className="btn-ghost !px-3 !py-1" disabled={busy !== null} onClick={() => void pick(c)}>{busy === rowId(c) ? "Loading…" : "Use"}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
