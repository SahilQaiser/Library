import { useState } from "react";
import { confirmThen } from "../lib/dialog";
import { RowsSkeleton } from "../components/Skeleton";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { fmtBytes } from "./Storage";
import Cover from "../components/Cover";

interface Row { id: string; title: string; authors: string[]; hasCover: boolean; coverV: number }
interface Data {
  members: number; readBooks: number; unopenedAll: number; unopenedMatch: number; // people who could read, books read in the period, and all books never opened
  prev: { readers: number; seconds: number; pages: number; finished: number } | null; // the period just before this one
  dropped: (Row & { started: number; finished: number; avgPercent: number })[];
  days: number | null; readers: number; seconds: number; pages: number; finished: number;
  popular: (Row & { readers: number; seconds: number; finished: number })[]; unopened: (Row & { addedAt: number; format: string; sizeBytes: number; uploader: string | null })[];
}
const hours = (s: number) => (s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(s >= 36000 ? 0 : 1)} h`);
const PERIODS = [["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["all", "All time"]] as const;
const RANKS = [["readers", "Most readers"], ["time", "Most time"], ["finished", "Most finished"]] as const;
const AGES = [["0", "Any time"], ["30", "Over 1 month ago"], ["90", "Over 3 months ago"], ["180", "Over 6 months ago"]] as const;
const FRESH = 7 * 86400; // books added this recently are never picked by "Select all"
const ago = (t: number) => {
  const d = Math.floor((Date.now() / 1000 - t) / 86400);
  return d < 1 ? "added today" : d < 31 ? `added ${d} ${d === 1 ? "day" : "days"} ago` : d < 365 ? `added ${Math.round(d / 30)} months ago` : `added ${(d / 365).toFixed(1).replace(".0", "")} years ago`;
};
const PHRASE: Record<string, string> = { "7": "in the last 7 days", "30": "in the last 30 days", "90": "in the last 90 days", all: "of all time" };

/** What the library is reading: counts only, never who read what. */
export default function Popular() {
  const [days, setDays] = useState("30");
  const [by, setBy] = useState<"readers" | "time" | "finished">("readers");
  const [age, setAge] = useState("0");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["popular", days, by, age], queryFn: () => api<Data>(`/api/admin/popular?days=${days}&by=${by}&age=${age}`), placeholderData: (p) => p });
  const shown = new Set((q.data?.unopened ?? []).map((b) => b.id));
  const chosen = [...picked].filter((id) => shown.has(id)); // only what is on screen
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const remove = useMutation({
    mutationFn: async (books: { id: string; title: string; sizeBytes: number }[]) => {
      const gone: typeof books = []; let bad = 0; let why = "";
      for (const b of books) {
        try { await api(`/api/books/${b.id}`, { method: "DELETE" }); gone.push(b); }
        catch (e: any) { bad++; why = e?.message ?? ""; }
      }
      return { gone, bad, why };
    },
    onSettled: () => { for (const k of ["popular", "books", "storage", "health", "duplicates", "bundles"]) qc.invalidateQueries({ queryKey: [k] }); },
    onSuccess: ({ gone, bad, why }) => {
      setPicked(new Set());
      const freed = gone.reduce((n, b) => n + b.sizeBytes, 0);
      setNote([gone.length ? `Removed ${gone.length} ${gone.length === 1 ? "book" : "books"}, freeing ${fmtBytes(freed)}.` : "", bad ? `${bad} couldn’t be removed${why ? ` (${why})` : ""}. Try again.` : ""].filter(Boolean).join(" "));
    },
  });
  const d = q.data;
  const stale = !!q.isPlaceholderData; // the numbers on screen are for the previous period
  /** "up from 41 h in the 30 days before". Nothing when there is no earlier period (all time) or nothing to compare with. */
  const vs = (cur: number, before: number | undefined, show: (n: number) => string) =>
    d && !stale && d.prev && days !== "all" && before ? `${cur > before ? "up from" : cur < before ? "down from" : "same as"} ${show(before)} the ${days} days before` : undefined;
  const tile = (label: string, value: string, note?: string) => <div className="card p-4"><div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div><div className="mt-1 font-serif text-2xl font-bold tabular-nums">{value}</div>{note && <div className="mt-0.5 text-xs text-muted">{note}</div>}</div>;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">What people read</h1>
        <p className="mt-1 text-sm text-muted">Counts for the whole library, to help you decide what to add or retire. This page never shows who read what. To see one person’s reading, open their Reading panel on the <Link to="/admin/users" className="text-link hover:underline">Users page</Link>.</p>
      </div>
      <div className="inline-flex overflow-hidden rounded-md border border-line text-sm" role="group" aria-label="Period">
        {PERIODS.map(([v, label], i) => (
          <button key={v} aria-pressed={days === v} onClick={() => setDays(v)} className={`tap px-3.5 py-2 ${i ? "border-l border-line" : ""} ${days === v ? "bg-sunken font-semibold" : "hover:bg-sunken"}`}>{label}</button>
        ))}
      </div>
      <p role="status" className="sr-only">{d && !stale ? `Showing ${PHRASE[days]}.` : stale ? "Loading…" : ""}</p>
      {q.isLoading && <RowsSkeleton cover={false} />}
      {q.isError && !d && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load this: {(q.error as Error)?.message || "check your connection"}. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>}
      {d && (
        <div className={`space-y-6 transition-opacity ${stale ? "opacity-60" : ""}`} aria-busy={stale}>
          <p className="text-sm font-medium text-muted">{days === "all" ? "All time" : `In the last ${days} days`}</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {tile("Readers", `${d.readers}`, [d.members > 0 ? `of ${d.members} ${d.members === 1 ? "member" : "members"}` : "", vs(d.readers, d.prev?.readers, String)].filter(Boolean).join(" · "))}
            {tile("Time read", hours(d.seconds), vs(d.seconds, d.prev?.seconds, hours))}
            {tile("Pages turned", d.pages.toLocaleString(), vs(d.pages, d.prev?.pages, (n) => n.toLocaleString()))}
            {tile("Books finished", String(d.finished), vs(d.finished, d.prev?.finished, String))}
          </div>

          <section aria-labelledby="most-h">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
              <h2 id="most-h" className="font-serif text-lg font-bold">Most read</h2>
              <div className="flex flex-wrap gap-1.5 text-sm" role="group" aria-label="Rank by">
                {RANKS.map(([v, text]) => <button key={v} aria-pressed={by === v} onClick={() => setBy(v)} className={`tap rounded-full border px-3 py-1 ${by === v ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>{text}</button>)}
              </div>
            </div>
            {d.popular.length === 0 ? <p className="mt-3 text-sm text-muted">Nothing read {PHRASE[days]}.</p> : (
              <>
                {d.readBooks > d.popular.length && <p className="mt-2 text-sm text-muted">The top {d.popular.length} of {d.readBooks.toLocaleString()} books that were read {PHRASE[days]}.</p>}
                <ol className="card mt-3 divide-y divide-line overflow-hidden">
                  {d.popular.map((b, i) => (
                    <li key={b.id} className="flex items-center gap-3 px-4 py-3">
                      <span className="w-6 shrink-0 text-sm tabular-nums text-muted">{i + 1}</span>
                      <Cover book={b} className="w-9 shrink-0" />
                      <div className="min-w-0 flex-1"><Link to={`/book/${b.id}`} dir="auto" className="line-clamp-1 font-medium text-link hover:underline">{b.title}</Link><div dir="auto" className="line-clamp-1 text-xs text-muted">{b.authors.join(", ") || "Unknown author"}</div></div>
                      <div className="shrink-0 text-right text-sm tabular-nums"><div>{b.readers} {b.readers === 1 ? "reader" : "readers"}</div><div className="text-xs text-muted">{hours(b.seconds)} · {b.finished === 0 ? "none finished" : `${b.finished} finished`}</div></div>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </section>

          <section aria-labelledby="drop-h">
              <h2 id="drop-h" className="border-b border-line pb-2 font-serif text-lg font-bold">Started, rarely finished</h2>
              <p className="mt-2 text-sm text-muted">Books that at least two people began and almost nobody finished, over all time. Worth a look before you add more like them.</p>
              {d.dropped.length === 0 ? <p className="card mt-3 px-4 py-5 text-sm text-muted">Nothing yet. A book shows up here once two people have started it and most of them haven’t finished it. With a small group that can take a while.</p> : (
              <ul className="card mt-3 divide-y divide-line overflow-hidden">
                {d.dropped.map((b) => (
                  <li key={b.id} className="flex items-center gap-3 px-4 py-3">
                    <Cover book={b} className="w-9 shrink-0" />
                    <div className="min-w-0 flex-1"><Link to={`/book/${b.id}`} dir="auto" className="line-clamp-1 font-medium text-link hover:underline">{b.title}</Link><div dir="auto" className="line-clamp-1 text-xs text-muted">{b.authors.join(", ") || "Unknown author"}</div></div>
                    <div className="shrink-0 text-right text-sm tabular-nums"><div>{b.started} started</div><div className="text-xs text-muted">{b.finished === 0 ? "none finished" : `${b.finished} finished`} · about {Math.round(b.avgPercent * 100)}% on average</div></div>
                  </li>
                ))}
              </ul>
              )}
            </section>

          <section aria-labelledby="never-h">
            <h2 id="never-h" className="border-b border-line pb-2 font-serif text-lg font-bold">Never opened <span className="text-sm font-normal text-muted">({d.unopenedAll.toLocaleString()})</span></h2>
            <p className="mt-2 text-sm text-muted">Books nobody has ever started reading, oldest first. This doesn’t change with the period above: it looks at all time. To see which files take the most space, open <Link to="/admin/storage" className="text-link hover:underline">Storage</Link>.</p>
            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-sm" role="group" aria-label="Added">
              <span className="mr-1 text-muted">Added</span>
              {AGES.map(([v, text]) => <button key={v} aria-pressed={age === v} onClick={() => { setAge(v); setPicked(new Set()); setNote(""); }} className={`tap rounded-full border px-3 py-1 ${age === v ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>{text}</button>)}
            </div>
            <p role="status" className="mt-2 text-sm text-muted empty:hidden">{note}</p>
            {d.unopened.length === 0 ? <p className="mt-3 text-sm">{age === "0" ? "Every book has been opened by someone." : "No unopened books were added that long ago."}</p> : (
              <>
                {age !== "0" && <p className="mt-2 text-sm text-muted">{d.unopenedMatch.toLocaleString()} of {d.unopenedAll.toLocaleString()} unopened books were added that long ago.</p>}
                {d.unopenedMatch > d.unopened.length && <p className="mt-2 text-sm text-muted">Showing the oldest {d.unopened.length}.</p>}
                <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                  <button className="tap btn-ghost" onClick={() => setPicked(chosen.length ? new Set() : new Set(d.unopened.filter((b) => Date.now() / 1000 - b.addedAt > FRESH).map((b) => b.id)))}>{chosen.length ? "Clear selection" : "Select all shown"}</button>
                  {!chosen.length && <span className="text-xs text-muted">Books added in the last 7 days are left out; tick them yourself if you really mean to.</span>}
                  {chosen.length > 0 && <>
                    <span aria-live="polite">{chosen.length} selected</span>
                    <button disabled={remove.isPending} className="tap btn bg-red-700 text-white hover:bg-red-800" onClick={() => {
                      const books = d.unopened.filter((b) => picked.has(b.id)).map((b) => ({ id: b.id, title: b.title, sizeBytes: b.sizeBytes }));
                      const list = books.slice(0, 8).map((b) => `• ${b.title}`).join("\n") + (books.length > 8 ? `\n…and ${books.length - 8} more` : "");
                      confirmThen(`Remove ${books.length} ${books.length === 1 ? "book" : "books"} from the library?\n\n${list}\n\nNobody has opened ${books.length === 1 ? "it" : "them"}. This deletes the file${books.length === 1 ? "" : "s"}, cover${books.length === 1 ? "" : "s"} and anything attached, and can’t be undone.`, () => remove.mutate(books), { confirmLabel: `Remove ${books.length === 1 ? "this book" : `${books.length} books`}`, danger: true });
                    }}>{remove.isPending ? "Removing…" : `Remove ${chosen.length}`}</button>
                  </>}
                </div>
                <ul className="card mt-3 divide-y divide-line sm:max-h-96 sm:overflow-y-auto">
                  {d.unopened.map((b) => (
                    <li key={b.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                      <input type="checkbox" className="h-4 w-4 shrink-0" checked={picked.has(b.id)} onChange={() => toggle(b.id)} aria-label={`Select ${b.title}`} />
                      <Cover book={b} className="w-7 shrink-0" />
                      <span className="min-w-0 flex-1">
                        <Link to={`/book/${b.id}`} dir="auto" className="block truncate text-link hover:underline">{b.title}</Link>
                        <span dir="auto" className="block truncate text-xs text-muted">{b.authors.join(", ") || "Unknown author"} · {b.format.toUpperCase()} · {fmtBytes(b.sizeBytes)}{b.uploader ? ` · added by ${b.uploader}` : ""}</span>
                      </span>
                      <span className="shrink-0 text-xs text-muted" title={new Date(b.addedAt * 1000).toLocaleDateString()}>{ago(b.addedAt)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
          <p className="text-sm text-muted">What people are asking for matters as much as what they read. <Link to="/requests" className="text-link hover:underline">See book requests</Link>.</p>
        </div>
      )}
    </div>
  );
}
