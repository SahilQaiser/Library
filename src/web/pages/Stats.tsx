import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { flushReadingTime } from "../lib/readingTime";
import { setPref } from "../lib/prefs";

type Metric = "seconds" | "pages" | "words" | "sentences";
interface Counts { seconds: number; pages: number; words: number; sentences: number }
interface Data {
  days: ({ day: string } & Counts)[]; totalSeconds: number; totals: Omit<Counts, "seconds">; activeDays: number;
  books: ({ id: string; title: string; authors: string[] } & Counts)[];
  finished: { total: number; thisYear: number };
}
const METRICS: { id: Metric; label: string; unit: string }[] = [
  { id: "seconds", label: "Time", unit: "" }, { id: "pages", label: "Pages", unit: "pages" },
  { id: "words", label: "Words", unit: "words" }, { id: "sentences", label: "Sentences", unit: "sentences" },
];
const METRIC_KEY = "stats.metric";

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

const num = (n: number) => Math.round(n).toLocaleString();

export function Ring({ fraction, label, value, sub }: { fraction: number; label: string; value: string; sub: string }) {
  const f = Math.max(0, Math.min(1, fraction)), r = 34, c = 2 * Math.PI * r;
  return (
    <div className="flex items-center gap-4">
      <svg width="84" height="84" viewBox="0 0 84 84" role="img" aria-label={`${label}: ${Math.round(f * 100)}% of the goal`} className="shrink-0">
        <circle cx="42" cy="42" r={r} fill="none" stroke="var(--c-line)" strokeWidth="9" />
        {f > 0 && <circle cx="42" cy="42" r={r} fill="none" stroke={f >= 1 ? "var(--viz-good, #2f9e5b)" : "var(--c-accent)"} strokeWidth="9" strokeLinecap="round"
                strokeDasharray={`${f * c} ${c}`} transform="rotate(-90 42 42)" />}
        <text x="42" y="47" textAnchor="middle" className="fill-current text-[15px] font-semibold">{Math.round(f * 100)}%</text>
      </svg>
      <div className="min-w-0">
        <div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
        <div className="font-serif text-xl font-bold tabular-nums">{value}</div>
        <div className="text-xs text-muted">{sub}</div>
      </div>
    </div>
  );
}

interface Goal { year: number; books: number | null; dailyMinutes: number | null }

/** A reading goal for this year: books to finish and/or minutes a day, with how you're doing. */
function GoalCard({ year, finished, todaySeconds, last7 }: { year: number; finished: number; todaySeconds: number; last7: number[] }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["goal", year], queryFn: () => api<Goal>(`/api/stats/goal?year=${year}`) });
  const [editing, setEditing] = useState(false);
  const [books, setBooks] = useState("");
  const [mins, setMins] = useState("");
  const [err, setErr] = useState("");
  const save = useMutation({
    mutationFn: (v: { books: number | null; dailyMinutes: number | null }) => api<Goal>("/api/stats/goal", { method: "PUT", json: { year, ...v } }),
    onSuccess: (g) => { qc.setQueryData(["goal", year], g); setEditing(false); setErr(""); },
    onError: (e: Error) => setErr(e.message),
  });
  const g = q.data;
  const open = () => { setBooks(g?.books ? String(g.books) : ""); setMins(g?.dailyMinutes ? String(g.dailyMinutes) : ""); setErr(""); setEditing(true); };
  const num = (v: string) => (v.trim() === "" ? null : Number(v));

  const start = new Date(year, 0, 1).getTime(), end = new Date(year + 1, 0, 1).getTime();
  const elapsed = Math.min(1, Math.max(0, (Date.now() - start) / (end - start)));
  let pace = "";
  if (g?.books) {
    const expected = g.books * elapsed, diff = finished - expected;
    pace = finished >= g.books ? "Goal reached 🎉" : Math.abs(diff) < 0.5 ? "Right on track" : diff > 0 ? `${Math.floor(diff)} ahead of pace` : `${Math.ceil(-diff)} behind pace`;
  }
  const dailyGoal = (g?.dailyMinutes ?? 0) * 60;
  const met = dailyGoal ? last7.filter((s) => s >= dailyGoal).length : 0;

  return (
    <section className="card p-4" aria-label="Reading goal">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-serif text-lg font-bold">Your {year} goal</h2>
        {!editing && !q.isLoading && <button className="text-sm text-link hover:underline" onClick={open}>{g?.books || g?.dailyMinutes ? "Change" : "Set a goal"}</button>}
      </div>
      {editing ? (
        <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); const b = num(books), m = num(mins); save.mutate({ books: b, dailyMinutes: m }); }}>
          <label className="block space-y-1 text-sm"><span className="text-muted">Books to finish this year</span>
            <input className="input" type="number" min={1} max={1000} inputMode="numeric" value={books} onChange={(e) => setBooks(e.target.value)} placeholder="e.g. 24" /></label>
          <label className="block space-y-1 text-sm"><span className="text-muted">Minutes to read each day</span>
            <input className="input" type="number" min={1} max={1440} inputMode="numeric" value={mins} onChange={(e) => setMins(e.target.value)} placeholder="e.g. 20" /></label>
          <p className="text-xs text-muted">Fill in either or both. Leave both empty to remove the goal.</p>
          {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
          <div className="flex gap-2"><button className="btn !py-1.5" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save goal"}</button><button type="button" className="btn-ghost !py-1.5" onClick={() => setEditing(false)}>Cancel</button></div>
        </form>
      ) : !g?.books && !g?.dailyMinutes ? (
        <p className="mt-1 text-sm text-muted">Pick a number of books to finish this year, or minutes to read each day, and see how you’re doing.</p>
      ) : (
        <div className="mt-4 grid gap-5 sm:grid-cols-2">
          {!!g.books && <Ring fraction={finished / g.books} label="Books" value={`${finished} of ${g.books}`} sub={`${pace}. Books marked as read by hand don’t count.`} />}
          {!!g.dailyMinutes && <Ring fraction={todaySeconds / dailyGoal} label="Today" value={`${Math.floor(todaySeconds / 60)} of ${g.dailyMinutes} min`} sub={`Goal met on ${met} of the last 7 days`} />}
        </div>
      )}
    </section>
  );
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

const WEEKS = 53;
const LEVELS = ["bg-sunken", "bg-accent/25", "bg-accent/50", "bg-accent/75", "bg-accent"];

/** A year of reading, one square per day, darker for more. Days in your current streak are outlined. */
function StreakCalendar({ days, metric, fmt, unitName, best }: { days: ({ day: string } & Counts)[]; metric: Metric; fmt: (n: number) => string; unitName: string; best: number }) {
  const [sel, setSel] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const data = useMemo(() => {
    const by = new Map(days.map((d) => [d.day, d]));
    const today = new Date();
    // weeks start on Monday; the last column is this week
    const monday = addDays(today, -((today.getDay() + 6) % 7));
    const first = addDays(monday, -(WEEKS - 1) * 7);
    const val = (k: string) => by.get(k)?.[metric] ?? 0;
    const active = (k: string) => (by.get(k)?.seconds ?? 0) >= MIN_ACTIVE;
    const streak = new Set<string>();
    for (let d = active(keyOf(today)) ? today : addDays(today, -1); active(keyOf(d)); d = addDays(d, -1)) streak.add(keyOf(d));
    const nonzero = [...by.values()].map((d) => d[metric]).filter((v) => v > 0).sort((a, b) => a - b);
    const q = (f: number) => nonzero[Math.min(nonzero.length - 1, Math.floor(nonzero.length * f))] ?? 0;
    const cuts = [q(0.25), q(0.5), q(0.75)];
    const level = (v: number) => (v <= 0 ? 0 : v <= cuts[0]! ? 1 : v <= cuts[1]! ? 2 : v <= cuts[2]! ? 3 : 4);
    const cols = Array.from({ length: WEEKS }, (_, w) => Array.from({ length: 7 }, (_, r) => {
      const dt = addDays(first, w * 7 + r), k = keyOf(dt);
      return { dt, k, v: val(k), level: level(val(k)), future: dt > today, streak: streak.has(k) };
    }));
    const activeDays = [...by.values()].filter((d) => d.seconds >= MIN_ACTIVE && d.day >= keyOf(first)).length;
    return { cols, activeDays, today: keyOf(today) };
  }, [days, metric]);
  useEffect(() => { if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth; }, []);
  const picked = sel ? data.cols.flat().find((c) => c.k === sel) : undefined;
  const months = data.cols.map((c, i) => (i === 0 || c[0]!.dt.getMonth() !== data.cols[i - 1]![0]!.dt.getMonth() ? c[0]!.dt.toLocaleDateString(undefined, { month: "short" }) : ""));

  return (
    <section className="card p-4" aria-label="Reading calendar">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="font-serif text-lg font-bold">Reading calendar</h2>
        <p className="text-xs text-muted">{data.activeDays} {data.activeDays === 1 ? "day" : "days"} read in the last year · longest streak {best} {best === 1 ? "day" : "days"}</p>
      </div>
      <div ref={scroller} className="no-scrollbar mt-3 overflow-x-auto pb-1">
        <div className="inline-flex gap-2">
          <div className="grid shrink-0 grid-rows-[1rem_repeat(7,0.75rem)] gap-[3px] pr-1 text-[10px] leading-3 text-muted" aria-hidden>
            <span />{["Mon", "", "Wed", "", "Fri", "", ""].map((l, i) => <span key={i}>{l}</span>)}
          </div>
          <div>
            <div className="flex gap-[3px] text-[10px] leading-4 text-muted" aria-hidden>{months.map((m, i) => <span key={i} className="w-3 shrink-0 overflow-visible whitespace-nowrap">{m}</span>)}</div>
            <div className="mt-0 flex gap-[3px]" role="grid" aria-label="Days you read">
              {data.cols.map((col, w) => (
                <div key={w} className="grid grid-rows-7 gap-[3px]" role="row">
                  {col.map((c) => c.future ? <span key={c.k} className="h-3 w-3" /> : (
                    <button key={c.k} role="gridcell" className={`h-3 w-3 rounded-[3px] ${LEVELS[c.level]} ${c.streak ? "outline outline-1 outline-offset-1 outline-ink" : ""} ${sel === c.k ? "ring-2 ring-ink" : ""}`}
                      title={`${c.dt.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}: ${c.v ? `${fmt(c.v)}${metric !== "seconds" ? ` ${unitName}` : ""}` : "no reading"}`}
                      aria-label={`${c.dt.toDateString()}: ${c.v ? `${fmt(c.v)}${metric !== "seconds" ? ` ${unitName}` : ""}` : "no reading"}`} onClick={() => setSel(sel === c.k ? null : c.k)} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span aria-live="polite">{picked ? <><strong className="text-ink">{picked.dt.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</strong>: {picked.v ? `${fmt(picked.v)}${metric !== "seconds" ? ` ${unitName}` : ""}` : "no reading"}</> : "Tap a day for the details. Outlined days are your current streak."}</span>
        <span className="flex items-center gap-1" aria-hidden>Less {LEVELS.map((l) => <span key={l} className={`h-3 w-3 rounded-[3px] ${l}`} />)} More</span>
      </div>
    </section>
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
  const [metric, setMetricState] = useState<Metric>(() => { const v = localStorage.getItem(METRIC_KEY); return METRICS.some((x) => x.id === v) ? (v as Metric) : "seconds"; });
  const setMetric = (m: Metric) => { setMetricState(m); setPref(METRIC_KEY, m); setHover(null); };
  const fmt = (n: number) => (metric === "seconds" ? dur(n) : num(n));

  const m = useMemo(() => {
    const timeBy = new Map((q.data?.days ?? []).map((d) => [d.day, d.seconds]));
    const by = new Map((q.data?.days ?? []).map((d) => [d.day, d[metric]]));
    const today = new Date();
    const sum = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += by.get(keyOf(addDays(today, -i))) ?? 0; return s; };
    const active = (k: string) => (timeBy.get(k) ?? 0) >= MIN_ACTIVE; // streaks always go by time spent reading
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
    const bars = Array.from({ length: 30 }, (_, i) => { const dt = addDays(today, i - 29); return { date: dt, v: by.get(keyOf(dt)) ?? 0 }; });
    const secondsOn = (n: number) => timeBy.get(keyOf(addDays(today, -n))) ?? 0;
    const todaySeconds = secondsOn(0), last7 = Array.from({ length: 7 }, (_, i) => secondsOn(i));
    return { todaySeconds, last7, today: sum(1), week: sum(7), month: sum(30), cur, best, bars, max: Math.max(metric === "seconds" ? 60 : 10, ...bars.map((b) => b.v)) };
  }, [q.data, metric]);

  if (q.isLoading) return <p className="text-muted">Loading…</p>;
  if (q.isError || !q.data) return <p role="alert" className="text-muted">Couldn’t load your stats. Check your connection and try again.</p>;
  const d = q.data;
  const empty = d.totalSeconds === 0 && d.finished.total === 0;
  const allTime = metric === "seconds" ? d.totalSeconds : d.totals[metric];
  const avg = d.activeDays ? allTime / d.activeDays : 0;
  const unit = METRICS.find((x) => x.id === metric)!;
  const topBooks = [...d.books].filter((b) => b[metric] > 0).sort((a, b) => b[metric] - a[metric]).slice(0, 5);
  const noCounts = metric !== "seconds" && allTime === 0;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Reading stats</h1>
        <p className="mt-1 text-sm text-muted">Time counts while a book is open and you’re turning pages, from now on. It’s private to you.</p>
      </div>
      <div className="inline-flex overflow-hidden rounded-md border border-line text-sm" role="group" aria-label="Measure reading by">
        {METRICS.map((x, i) => (
          <button key={x.id} aria-pressed={metric === x.id} onClick={() => setMetric(x.id)}
            className={`px-3.5 py-2 ${i ? "border-l border-line" : ""} ${metric === x.id ? "bg-sunken font-semibold" : "hover:bg-sunken"}`}>{x.label}</button>
        ))}
      </div>
      {(metric === "words" || metric === "sentences") && (
        <p className="-mt-3 text-xs text-muted">Counted from the text on the pages you turn to, starting from when this was added. Scanned PDFs have no text, so they only count pages.</p>
      )}
      {metric === "pages" && <p className="-mt-3 text-xs text-muted">New pages you reached by turning forward. Jumping around and re-reading the same page in one sitting don’t add to it.</p>}

      <Link to="/year" className="card flex items-center justify-between gap-3 px-4 py-3 hover:bg-sunken"><span><span className="block font-medium">Your {new Date().getFullYear()} in reading</span><span className="block text-xs text-muted">A look back at the year, with a picture you can save.</span></span><span aria-hidden>→</span></Link>
      <GoalCard year={new Date().getFullYear()} finished={d.finished.thisYear} todaySeconds={m.todaySeconds} last7={m.last7} />

      {empty ? (
        <div className="card px-6 py-12 text-center text-muted">Nothing yet. <Link to="/books" className="text-link hover:underline">Open a book</Link> and your reading time will build up here.</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="Today" value={fmt(m.today)} note={unit.unit || undefined} />
            <Tile label="Last 7 days" value={fmt(m.week)} note={unit.unit || undefined} />
            <Tile label="Last 30 days" value={fmt(m.month)} note={unit.unit || undefined} />
            <Tile label="All time" value={fmt(allTime)} note={d.activeDays ? `${unit.unit ? unit.unit + " · " : ""}${d.activeDays} reading day${d.activeDays === 1 ? "" : "s"}` : unit.unit || undefined} />
            <Tile label="Current streak" value={`${m.cur} day${m.cur === 1 ? "" : "s"}`} note={m.cur ? "in a row" : "read for a minute today to start one"} />
            <Tile label="Longest streak" value={`${m.best} day${m.best === 1 ? "" : "s"}`} />
            <Tile label="Finished this year" value={String(d.finished.thisYear)} note={`${d.finished.total} in total`} />
            <Tile label="Average per reading day" value={fmt(avg)} note={unit.unit || undefined} />
          </div>

          <section className="card p-4">
            <h2 className="font-serif text-lg font-bold">Last 30 days</h2>
            <div className="relative mt-4 flex h-40 items-end gap-[3px] border-b border-line" role="img"
              aria-label={`${metric === "seconds" ? "Time read" : `${unit.label} read`} per day over the last 30 days. Most: ${fmt(Math.max(...m.bars.map((b) => b.v)))}.`}>
              {m.bars.map((b, i) => (
                <div key={i} className="relative flex h-full min-w-0 flex-1 items-end" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => setHover(hover === i ? null : i)}>
                  <div className={`w-full rounded-t-[3px] ${hover === i ? "bg-accent-hover" : "bg-accent"}`} style={{ height: `${b.v ? Math.max(3, (b.v / m.max) * 100) : 0}%` }} />
                  {hover === i && (
                    <div className="pointer-events-none absolute bottom-full z-10 mb-1 -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-surface px-2 py-1 text-xs shadow-lg" style={{ left: i < 4 ? "40%" : i > 25 ? "-30%" : "50%" }}>
                      {b.date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}: <strong>{fmt(b.v)}</strong>{metric !== "seconds" ? ` ${unit.unit}` : ""}
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[11px] text-muted"><span>{m.bars[0]!.date.toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span><span>Today</span></div>
            {/* the same numbers as text, for screen readers */}
            <ul className="sr-only">{m.bars.map((b, i) => <li key={i}>{b.date.toDateString()}: {fmt(b.v)}{metric !== "seconds" ? ` ${unit.unit}` : ""}</li>)}</ul>
          </section>

          <StreakCalendar days={d.days} metric={metric} fmt={fmt} unitName={unit.unit} best={m.best} />

          {noCounts && <p className="card px-5 py-6 text-center text-sm text-muted">No {unit.unit} counted yet. Open a book and turn some pages: it builds up from here.</p>}
          {topBooks.length > 0 && (
            <section>
              <h2 className="border-b border-line pb-2 font-serif text-lg font-bold">Most read</h2>
              <ol className="card mt-3 divide-y divide-line overflow-hidden">
                {topBooks.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0"><Link to={`/book/${b.id}`} className="line-clamp-1 font-medium text-link hover:underline">{b.title}</Link><div className="line-clamp-1 text-xs text-muted">{b.authors.join(", ") || "Unknown author"}</div></div>
                    <span className="shrink-0 text-sm tabular-nums text-muted">{fmt(b[metric])}{metric !== "seconds" ? ` ${unit.unit}` : ""}</span>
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
