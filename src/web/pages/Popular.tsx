import { useState } from "react";
import { RowsSkeleton } from "../components/Skeleton";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";

interface Row { id: string; title: string; authors: string[] }
interface Data {
  members: number; readBooks: number; unopenedAll: number; // people who could read, books read in the period, and all books never opened
  days: number | null; readers: number; seconds: number; pages: number; finished: number;
  popular: (Row & { readers: number; seconds: number })[]; unopened: (Row & { addedAt: number })[];
}
const hours = (s: number) => (s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(s >= 36000 ? 0 : 1)} h`);
const PERIODS = [["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["all", "All time"]] as const;
const PHRASE: Record<string, string> = { "7": "in the last 7 days", "30": "in the last 30 days", "90": "in the last 90 days", all: "of all time" };

/** What the library is reading: counts only, never who read what. */
export default function Popular() {
  const [days, setDays] = useState("30");
  const q = useQuery({ queryKey: ["popular", days], queryFn: () => api<Data>(`/api/admin/popular?days=${days}`), placeholderData: (p) => p });
  const d = q.data;
  const stale = !!q.isPlaceholderData; // the numbers on screen are for the previous period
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
            {tile("Readers", `${d.readers}`, d.members > 0 ? `of ${d.members} ${d.members === 1 ? "member" : "members"}` : undefined)}{tile("Time read", hours(d.seconds))}{tile("Pages turned", d.pages.toLocaleString())}{tile("Books finished", String(d.finished))}
          </div>

          <section aria-labelledby="most-h">
            <h2 id="most-h" className="border-b border-line pb-2 font-serif text-lg font-bold">Most read</h2>
            {d.popular.length === 0 ? <p className="mt-3 text-sm text-muted">Nothing read {PHRASE[days]}.</p> : (
              <>
                {d.readBooks > d.popular.length && <p className="mt-2 text-sm text-muted">The top {d.popular.length} of {d.readBooks.toLocaleString()} books that were read {PHRASE[days]}.</p>}
                <ol className="card mt-3 divide-y divide-line overflow-hidden">
                  {d.popular.map((b, i) => (
                    <li key={b.id} className="flex items-center gap-3 px-4 py-3">
                      <span className="w-6 shrink-0 text-sm tabular-nums text-muted">{i + 1}</span>
                      <div className="min-w-0 flex-1"><Link to={`/book/${b.id}`} dir="auto" className="line-clamp-1 font-medium text-link hover:underline">{b.title}</Link><div dir="auto" className="line-clamp-1 text-xs text-muted">{b.authors.join(", ") || "Unknown author"}</div></div>
                      <div className="shrink-0 text-right text-sm tabular-nums"><div>{b.readers} {b.readers === 1 ? "reader" : "readers"}</div><div className="text-xs text-muted">{hours(b.seconds)}</div></div>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </section>

          <section aria-labelledby="never-h">
            <h2 id="never-h" className="border-b border-line pb-2 font-serif text-lg font-bold">Never opened <span className="text-sm font-normal text-muted">({d.unopenedAll.toLocaleString()})</span></h2>
            <p className="mt-2 text-sm text-muted">Books nobody has ever started reading, oldest first. This doesn’t change with the period above: it looks at all time.</p>
            {d.unopened.length === 0 ? <p className="mt-3 text-sm">Every book has been opened by someone.</p> : (
              <>
                {d.unopenedAll > d.unopened.length && <p className="mt-2 text-sm text-muted">Showing the oldest {d.unopened.length} of {d.unopenedAll.toLocaleString()}.</p>}
                <ul className="card mt-3 divide-y divide-line sm:max-h-96 sm:overflow-y-auto">
                  {d.unopened.map((b) => (
                    <li key={b.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                      <Link to={`/book/${b.id}`} dir="auto" className="min-w-0 flex-1 truncate text-link hover:underline">{b.title}</Link>
                      <span className="shrink-0 text-xs text-muted">added {new Date(b.addedAt * 1000).toLocaleDateString()}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
