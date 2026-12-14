import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { flushReadingTime } from "../lib/readingTime";

interface Data {
  days: { day: string; seconds: number }[]; totalSeconds: number; activeDays: number;
  top: { id: string; title: string; authors: string[]; seconds: number }[];
  finished: { total: number; thisYear: number };
}

const MIN_ACTIVE = 60; // seconds of reading that make a day count towards a streak
const pad = (n: number) => String(n).padStart(2, "0");
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

function dur(sec: number) {
  const m = Math.round(sec / 60);
  if (m < 1) return sec > 0 ? "<1 min" : "0 min";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-1 font-serif text-2xl font-bold tabular-nums">{value}</div>
      {note && <div className="mt-0.5 text-xs text-muted">{note}</div>}
    </div>
  );
}

export default function Stats() {
  const qc = useQueryClient();
  const yearStart = Math.floor(new Date(new Date().getFullYear(), 0, 1).getTime() / 1000);
  const q = useQuery({
    queryKey: ["stats", yearStart],
    queryFn: async () => { await flushReadingTime(); return api<Data>(`/api/stats?yearStart=${yearStart}`); },
  });
  const clear = useMutation({
    mutationFn: () => api("/api/stats", { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["stats"] }),
  });
  const [hover, setHover] = useState<number | null>(null);

  const m = useMemo(() => {
    const by = new Map((q.data?.days ?? []).map((d) => [d.day, d.seconds]));
    const today = new Date();
    const sum = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += by.get(keyOf(addDays(today, -i))) ?? 0; return s; };
    const active = (k: string) => (by.get(k) ?? 0) >= MIN_ACTIVE;
    // current streak: back from today (or yesterday, if you haven't read yet today)
    let cur = 0; let d = active(keyOf(today)) ? today : addDays(today, -1);
    while (active(keyOf(d))) { cur++; d = addDays(d, -1); }
    // longest streak over the days we have
    const keys = [...by.keys()].filter(active).sort();
    let best = 0, run = 0, prev: Date | null = null;
    for (const k of keys) {
      const dt = new Date(`${k}T12:00:00`);
      run = prev && Math.round((dt.getTime() - prev.getTime()) / 86400000) === 1 ? run + 1 : 1;
      best = Math.max(best, run); prev = dt;
    }
    const bars = Array.from({ length: 30 }, (_, i) => { const dt = addDays(today, i - 29); return { date: dt, seconds: by.get(keyOf(dt)) ?? 0 }; });
    return { todaySec: sum(1), weekSec: sum(7), monthSec: sum(30), cur, best, bars, max: Math.max(60, ...bars.map((b) => b.seconds)) };
  }, [q.data]);

  if (q.isLoading) return <p className="text-muted">Loading…</p>;
  if (q.isError || !q.data) return <p role="alert" className="text-muted">Couldn’t load your stats. Check your connection and try again.</p>;
  const d = q.data;
  const empty = d.totalSeconds === 0 && d.finished.total === 0;
  const avg = d.activeDays ? d.totalSeconds / d.activeDays : 0;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Reading stats</h1>
        <p className="mt-1 text-sm text-muted">Time counts while a book is open and you’re turning pages, from now on. It’s private to you.</p>
      </div>

      {empty ? (
        <div className="card px-6 py-12 text-center text-muted">Nothing yet. <Link to="/" className="text-link hover:underline">Open a book</Link> and your reading time will build up here.</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="Today" value={dur(m.todaySec)} />
            <Tile label="Last 7 days" value={dur(m.weekSec)} />
            <Tile label="Last 30 days" value={dur(m.monthSec)} />
            <Tile label="All time" value={dur(d.totalSeconds)} note={d.activeDays ? `${d.activeDays} reading day${d.activeDays === 1 ? "" : "s"}` : undefined} />
            <Tile label="Current streak" value={`${m.cur} day${m.cur === 1 ? "" : "s"}`} note={m.cur ? "in a row" : "read for a minute today to start one"} />
            <Tile label="Longest streak" value={`${m.best} day${m.best === 1 ? "" : "s"}`} />
            <Tile label="Finished this year" value={String(d.finished.thisYear)} note={`${d.finished.total} in total`} />
            <Tile label="Average per reading day" value={dur(avg)} />
          </div>

          <section className="card p-4">
            <h2 className="font-serif text-lg font-bold">Last 30 days</h2>
            <div className="relative mt-4 flex h-40 items-end gap-[3px] border-b border-line" role="img"
              aria-label={`Minutes read per day over the last 30 days. Most: ${dur(Math.max(...m.bars.map((b) => b.seconds)))}.`}>
              {m.bars.map((b, i) => (
                <div key={i} className="relative flex h-full min-w-0 flex-1 items-end" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => setHover(hover === i ? null : i)}>
                  <div className={`w-full rounded-t-[3px] ${hover === i ? "bg-accent-hover" : "bg-accent"}`} style={{ height: `${b.seconds ? Math.max(3, (b.seconds / m.max) * 100) : 0}%` }} />
                  {hover === i && (
                    <div className="pointer-events-none absolute bottom-full z-10 mb-1 -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-surface px-2 py-1 text-xs shadow-lg" style={{ left: i < 4 ? "40%" : i > 25 ? "-30%" : "50%" }}>
                      {b.date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}: <strong>{dur(b.seconds)}</strong>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[11px] text-muted"><span>{m.bars[0]!.date.toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span><span>Today</span></div>
            {/* the same numbers as text, for screen readers */}
            <ul className="sr-only">{m.bars.map((b, i) => <li key={i}>{b.date.toDateString()}: {dur(b.seconds)}</li>)}</ul>
          </section>

          {d.top.length > 0 && (
            <section>
              <h2 className="border-b border-line pb-2 font-serif text-lg font-bold">Most read</h2>
              <ol className="card mt-3 divide-y divide-line overflow-hidden">
                {d.top.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0"><Link to={`/book/${b.id}`} className="line-clamp-1 font-medium text-link hover:underline">{b.title}</Link><div className="line-clamp-1 text-xs text-muted">{b.authors.join(", ") || "Unknown author"}</div></div>
                    <span className="shrink-0 text-sm tabular-nums text-muted">{dur(b.seconds)}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}

          <button className="text-sm text-red-700 hover:underline dark:text-red-400" disabled={clear.isPending}
            onClick={() => confirm("Delete your reading time history? Your books and progress are kept.") && clear.mutate()}>Clear my reading stats</button>
        </>
      )}
    </div>
  );
}
