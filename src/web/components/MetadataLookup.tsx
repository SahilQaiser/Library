import { useState } from "react";
import { api } from "../lib/api";

interface Candidate { key: string | null; title: string; authors: string[]; year: number | null; publisher: string | null; language: string | null; isbn: string | null }
export interface FoundDetails { title: string; authors: string[]; publisher: string | null; language: string | null; description: string | null }

/**
 * "Find details online": search Open Library (through the server) and hand the chosen edition's details back.
 * Nothing is saved here; the caller fills its form and the person still reviews it before saving.
 */
export default function MetadataLookup({ title, authors, onPick }: { title: string; authors: string; onPick: (d: FoundDetails) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState({ title: "", author: "", isbn: "" });
  const [results, setResults] = useState<Candidate[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");

  async function search() {
    setBusy("search"); setErr(""); setResults(null);
    try {
      const p = new URLSearchParams({ title: q.title, author: q.author, isbn: q.isbn });
      setResults((await api<{ results: Candidate[] }>(`/api/lookup?${p}`)).results);
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(null); }
  }

  async function pick(c: Candidate) {
    setBusy(c.isbn ?? c.title); setErr("");
    let description: string | null = null;
    if (c.key) { try { description = (await api<{ description: string | null }>(`/api/lookup/description?key=${encodeURIComponent(c.key)}`)).description; } catch { /* details without a description are still useful */ } }
    onPick({ title: c.title, authors: c.authors, publisher: c.publisher, language: c.language, description });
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
      <p className="mt-1 text-xs text-muted">Searches Open Library. Only the words above are sent. You can still edit everything before saving.</p>
      {err && <p role="alert" className="mt-2 text-red-700 dark:text-red-400">{err}</p>}
      {results && results.length === 0 && <p className="mt-2 text-muted">No matches. Try fewer words, or the ISBN.</p>}
      {results && results.length > 0 && (
        <ul className="mt-2 divide-y divide-line rounded border border-line bg-surface">
          {results.map((c, i) => (
            <li key={i} className="flex items-center gap-3 p-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{c.title}</div>
                <div className="truncate text-xs text-muted">{[c.authors.join(", "), c.publisher, c.year].filter(Boolean).join(" · ") || "No further details"}</div>
              </div>
              <button type="button" className="btn-ghost !px-3 !py-1" disabled={busy !== null} onClick={() => void pick(c)}>{busy === (c.isbn ?? c.title) ? "Loading…" : "Use"}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
