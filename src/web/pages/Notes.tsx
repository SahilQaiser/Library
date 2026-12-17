import { useEffect, useState } from "react";
import { RowsSkeleton } from "../components/Skeleton";
import { Link, useSearchParams } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { HL_COLORS, HL_NAMES, type Highlight } from "../lib/highlights";

type Item = Highlight & { bookTitle: string; bookAuthors: string[] };
interface Page { highlights: Item[]; next: string | null }
type Entry = { id: string; bookId: string; body: string; percent: number | null; createdAt: number; updatedAt: number; bookTitle: string; bookAuthors: string[] };
interface JPage { entries: Entry[]; next: string | null }

/** Every highlight and note you've made, across all your books, in one searchable list. */
export default function Notes() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "journal" ? "journal" : "highlights";
  const [q, setQ] = useState("");
  const [term, setTerm] = useState(""); // what has actually been searched (after a short pause)
  const [color, setColor] = useState("");
  const [notesOnly, setNotesOnly] = useState(false);
  useEffect(() => { const h = window.setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(h); }, [q]);

  const list = useInfiniteQuery({
    queryKey: ["notes", term, color, notesOnly], initialPageParam: "",
    queryFn: ({ pageParam }) => api<Page>(`/api/highlights/all?q=${encodeURIComponent(term)}&color=${color}&notes=${notesOnly ? 1 : 0}&before=${encodeURIComponent(pageParam)}`),
    getNextPageParam: (p) => p.next ?? undefined,
  });
  const jlist = useInfiniteQuery({
    queryKey: ["journal-all", term], initialPageParam: "", enabled: tab === "journal",
    queryFn: ({ pageParam }) => api<JPage>(`/api/journal/all?q=${encodeURIComponent(term)}&before=${encodeURIComponent(pageParam)}`),
    getNextPageParam: (p) => p.next ?? undefined,
  });
  const entries = jlist.data?.pages.flatMap((p) => p.entries) ?? [];
  const items = list.data?.pages.flatMap((p) => p.highlights) ?? [];
  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-sm ${on ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Notes &amp; highlights</h1>
        <p className="mt-1 text-sm text-muted">{tab === "journal" ? "Your reading journal entries from every book. Only you can see this. Add them from a book’s page." : "Everything you’ve highlighted or noted, from every book. Only you can see this. Tap a passage to open it in the book."}</p>
        <div className="mt-3 inline-flex overflow-hidden rounded-md border border-line text-sm" role="tablist" aria-label="What to show">
          <button role="tab" aria-selected={tab === "highlights"} className={`px-4 py-1.5 ${tab === "highlights" ? "bg-sunken font-semibold" : "bg-surface hover:bg-sunken"}`} onClick={() => setParams({}, { replace: true })}>Highlights</button>
          <button role="tab" aria-selected={tab === "journal"} className={`border-l border-line px-4 py-1.5 ${tab === "journal" ? "bg-sunken font-semibold" : "bg-surface hover:bg-sunken"}`} onClick={() => setParams({ tab: "journal" }, { replace: true })}>Journal</button>
        </div>
      </div>
      <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tab === "journal" ? "Search your journal and book titles" : "Search your highlights, notes and book titles"} aria-label="Search notes" />
      {tab === "highlights" && (
        <>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter">
        <button className={chip(!color && !notesOnly)} onClick={() => { setColor(""); setNotesOnly(false); }}>All</button>
        <button className={chip(notesOnly)} aria-pressed={notesOnly} onClick={() => setNotesOnly(!notesOnly)}>With a note</button>
        {HL_NAMES.map((c) => (
          <button key={c} className={`${chip(color === c)} inline-flex items-center gap-1.5`} aria-pressed={color === c} onClick={() => setColor(color === c ? "" : c)}>
            <span className="h-3 w-3 rounded-full" style={{ background: HL_COLORS[c] }} aria-hidden />{c}
          </button>
        ))}
      </div>

      {list.isLoading && <RowsSkeleton cover={false} />}
      {list.isError && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load your notes. Check your connection.</p>}
      {!list.isLoading && !list.isError && items.length === 0 && (
        <div className="card px-6 py-12 text-center text-muted">
          {term || color || notesOnly ? "Nothing matches." : <>No highlights yet. Select some text while reading to highlight it or add a note.</>}
        </div>
      )}
      <ul className="space-y-3">
        {items.map((h) => (
          <li key={h.id} className="card overflow-hidden">
            <Link to={`/read/${h.bookId}?hl=${h.id}`} className="block border-l-4 px-4 py-3 hover:bg-sunken" style={{ borderColor: HL_COLORS[h.color] }}>
              {h.text && <p dir="auto" className="line-clamp-4 leading-snug">{h.text}</p>}
              {h.note && <p dir="auto" className="mt-1.5 whitespace-pre-line text-sm italic text-muted">{h.note}</p>}
            </Link>
            <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2 text-xs text-muted">
              <Link to={`/book/${h.bookId}`} dir="auto" className="min-w-0 truncate font-medium hover:underline">{h.bookTitle}</Link>
              <span className="shrink-0">{new Date(h.updatedAt * 1000).toLocaleDateString()}</span>
            </div>
          </li>
        ))}
      </ul>
      {list.hasNextPage && <button className="btn-ghost w-full" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? "Loading…" : "Show more"}</button>}
        </>
      )}
      {tab === "journal" && (
        <>
          {jlist.isLoading && <RowsSkeleton cover={false} />}
          {jlist.isError && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load your journal. Check your connection.</p>}
          {!jlist.isLoading && !jlist.isError && entries.length === 0 && (
            <div className="card px-6 py-12 text-center text-muted">{term ? "Nothing matches." : "No journal entries yet. Open a book and write one under “Reading journal”."}</div>
          )}
          <ul className="space-y-3">
            {entries.map((e) => (
              <li key={e.id} className="card overflow-hidden">
                <Link to={`/book/${e.bookId}`} className="block px-4 py-3 hover:bg-sunken">
                  <p dir="auto" className="line-clamp-6 whitespace-pre-line leading-relaxed">{e.body}</p>
                </Link>
                <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2 text-xs text-muted">
                  <Link to={`/book/${e.bookId}`} dir="auto" className="min-w-0 truncate font-medium hover:underline">{e.bookTitle}</Link>
                  <span className="shrink-0">{e.percent !== null ? `${Math.round(e.percent * 100)}% · ` : ""}{new Date(e.createdAt * 1000).toLocaleDateString()}</span>
                </div>
              </li>
            ))}
          </ul>
          {jlist.hasNextPage && <button className="btn-ghost w-full" disabled={jlist.isFetchingNextPage} onClick={() => void jlist.fetchNextPage()}>{jlist.isFetchingNextPage ? "Loading…" : "Show more"}</button>}
        </>
      )}
    </div>
  );
}
