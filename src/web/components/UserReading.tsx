import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { ago } from "../lib/device";
import Cover from "./Cover";

interface B { id: string; title: string; authors: string[]; hasCover: boolean; coverV: number; percent: number; at: number; format: string; page: number | null; pageTotal: number | null; chapter: string | null; device: string | null }
interface Data { user: { id: string; email: string; name: string | null }; stats: { totalSeconds: number; last30Seconds: number; readingDays: number }; reading: B[]; finished: B[] }

const hours = (s: number) => (s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(s >= 36000 ? 0 : 1)} h`);
const day = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** "Page 112 of 340", or "about page 112 of 340" for books that reflow (the page count there is the reader's own estimate). */
const where = (b: B) => b.page ? `${b.format === "pdf" ? "Page" : "About page"} ${b.page}${b.pageTotal ? ` of ${b.pageTotal}` : ""}` : `About ${Math.round(b.percent * 100)}% through`;
const RIGHT_NOW = 10 * 60; // seconds
const isNow = (b: B) => Date.now() / 1000 - b.at < RIGHT_NOW;

function List({ title, books, finished, more, setMore }: { title: string; books: B[]; finished?: boolean; more: boolean; setMore: (v: boolean) => void }) {
  const LIMIT = 6;
  const shown = more ? books : books.slice(0, LIMIT);
  return (
    <section aria-label={title}>
      <h3 className="text-sm font-bold">{title} <span className="font-normal text-muted">({books.length})</span></h3>
      {books.length === 0 ? <p className="mt-1 text-sm text-muted">{finished ? "No finished books yet." : "Nothing in progress."}</p> : (
        <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface">
          {shown.map((b) => (
            <li key={b.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <Link to={`/book/${b.id}`} className="w-8 shrink-0" tabIndex={-1} aria-hidden><Cover book={b} /></Link>
              <div className="min-w-0 flex-1">
                <Link to={`/book/${b.id}`} dir="auto" className="line-clamp-1 font-medium text-link hover:underline">{b.title}</Link>
                <div dir="auto" className="line-clamp-1 text-xs text-muted">{b.authors.join(", ") || "Unknown author"}</div>
                {!finished && <div dir="auto" className="text-xs">
                  {isNow(b) && <span className="mr-1.5 inline-flex items-center gap-1 font-medium text-green-700 dark:text-green-400"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-green-500" />Reading right now.</span>}
                  <span className="text-ink">{where(b)}</span>{b.chapter ? <span className="text-muted"> · {b.chapter}</span> : null}{b.device ? <span className="text-muted"> · on {b.device}</span> : null}
                </div>}
              </div>
              {finished ? <span className="shrink-0 text-xs text-muted">Finished {day(b.at)}</span> : (
                <span className="flex w-32 shrink-0 flex-col items-end gap-1 text-xs text-muted">
                  <span className="flex w-full items-center gap-2"><span className="h-1 flex-1 overflow-hidden rounded bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(b.percent * 100)} aria-label={`${b.title}: ${Math.round(b.percent * 100)}% read`}><span className="block h-1 bg-accent" style={{ width: `${b.percent * 100}%` }} /></span><span className="tabular-nums">{Math.round(b.percent * 100)}%</span></span>
                  <span>read {ago(b.at)}</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {books.length > LIMIT && <button className="tap mt-1 rounded px-1 text-sm text-link hover:underline" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Show fewer" : `Show all ${books.length}`}</button>}
    </section>
  );
}

/** What one person is reading and has finished, for admins. Titles, progress and reading time only. */
export default function UserReading({ id, label }: { id: string; label: string }) {
  const q = useQuery({ queryKey: ["user-reading", id], queryFn: () => api<Data>(`/api/admin/users/${id}/reading`), staleTime: 30_000 });
  const [moreR, setMoreR] = useState(false);
  const [moreF, setMoreF] = useState(false);
  if (q.isLoading) return <p className="text-sm text-muted">Loading what {label} reads…</p>;
  if (q.isError || !q.data) return <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load this. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>;
  const d = q.data;
  return (
    <div className="space-y-4" role="group" aria-label={`Reading by ${label}`}>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <span><strong className="tabular-nums">{hours(d.stats.last30Seconds)}</strong> <span className="text-muted">in the last 30 days</span></span>
        <span><strong className="tabular-nums">{hours(d.stats.totalSeconds)}</strong> <span className="text-muted">in total</span></span>
        <span><strong className="tabular-nums">{d.stats.readingDays}</strong> <span className="text-muted">reading day{d.stats.readingDays === 1 ? "" : "s"}</span></span>
      </div>
      <List title="Reading now" books={d.reading} more={moreR} setMore={setMoreR} />
      <List title="Finished" books={d.finished} finished more={moreF} setMore={setMoreF} />
      <p className="text-xs text-muted">Only titles, progress and reading time are shown. Highlights, notes and journal entries stay private to {label}.</p>
    </div>
  );
}
