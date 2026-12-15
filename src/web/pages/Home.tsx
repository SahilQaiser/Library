import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { flushReadingTime } from "../lib/readingTime";
import { HL_COLORS, type Highlight } from "../lib/highlights";

const MIN_ACTIVE = 60; // seconds of reading that make a day count towards a streak
const pad = (n: number) => String(n).padStart(2, "0");
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

interface Stats { days: { day: string; seconds: number }[] }
type Daily = { highlight: (Highlight & { bookTitle: string; bookAuthors: string[] }) | null };

function Streak() {
  const q = useQuery({ queryKey: ["stats-home"], queryFn: async () => { await flushReadingTime(); return api<Stats>("/api/stats?yearStart=0"); } });
  if (q.isLoading) return <div className="card p-5 text-muted">Loading…</div>;
  if (q.isError || !q.data) return <div className="card p-5 text-sm text-muted" role="alert">Couldn’t load your streak. Check your connection.</div>;
  const secs = new Map(q.data.days.map((d) => [d.day, d.seconds]));
  const active = (d: Date) => (secs.get(keyOf(d)) ?? 0) >= MIN_ACTIVE;
  const today = new Date();
  let cur = 0, d = active(today) ? today : addDays(today, -1); // not having read yet today doesn't break the streak
  while (active(d)) { cur++; d = addDays(d, -1); }
  let best = 0, run = 0, prev: Date | null = null;
  for (const k of [...secs.keys()].filter((k) => (secs.get(k) ?? 0) >= MIN_ACTIVE).sort()) {
    const dt = new Date(`${k}T12:00:00`);
    run = prev && Math.round((dt.getTime() - prev.getTime()) / 86400000) === 1 ? run + 1 : 1;
    best = Math.max(best, run); prev = dt;
  }
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const mins = Math.floor((secs.get(keyOf(today)) ?? 0) / 60);
  return (
    <div className="card p-5">
      <h2 className="text-sm font-semibold text-muted">Reading streak</h2>
      <p className="mt-2 font-serif text-4xl font-bold">{cur} <span className="text-lg font-semibold text-muted">day{cur === 1 ? "" : "s"}</span></p>
      <p className="mt-1 text-sm text-muted">
        {cur === 0 ? "Read for a minute today to start one." : active(today) ? "You’ve read today. Nice." : "Read for a minute today to keep it going."}
        {best > cur && <> Best: {best} days.</>}
      </p>
      <div className="mt-4 flex gap-2" role="img" aria-label={`Last 7 days: ${week.filter(active).length} days read`}>
        {week.map((dt) => (
          <div key={keyOf(dt)} className="flex flex-col items-center gap-1">
            <span className={`h-4 w-4 rounded-full ${active(dt) ? "bg-accent" : "bg-sunken"}`} />
            <span className="text-[10px] text-muted">{dt.toLocaleDateString(undefined, { weekday: "narrow" })}</span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted">Today: {mins} min · <Link to="/stats" className="link">Reading stats</Link></p>
    </div>
  );
}

function HighlightOfTheDay() {
  const day = keyOf(new Date());
  const q = useQuery({ queryKey: ["highlight-daily", day], queryFn: () => api<Daily>(`/api/highlights/daily?day=${day}`) });
  const h = q.data?.highlight;
  return (
    <div className="card overflow-hidden">
      <h2 className="px-5 pt-5 text-sm font-semibold text-muted">Highlight of the day</h2>
      {q.isLoading && <p className="p-5 text-muted">Loading…</p>}
      {q.isError && <p role="alert" className="p-5 text-sm text-muted">Couldn’t load a highlight. Check your connection.</p>}
      {q.data && !h && <p className="p-5 text-sm text-muted">Highlights you make while reading will show up here, one a day. Select some text in a book to start.</p>}
      {h && (
        <>
          <Link to={`/read/${h.bookId}?hl=${h.id}`} className="mx-5 mt-3 block border-l-4 py-1 pl-4 hover:bg-sunken" style={{ borderColor: HL_COLORS[h.color] }}>
            <p dir="auto" className="line-clamp-6 font-serif leading-snug">“{h.text}”</p>
            {h.note && <p dir="auto" className="mt-2 whitespace-pre-line text-sm italic text-muted">{h.note}</p>}
          </Link>
          <p className="px-5 pb-5 pt-3 text-xs text-muted">
            <Link to={`/book/${h.bookId}`} dir="auto" className="font-medium hover:underline">{h.bookTitle}</Link>
            {h.bookAuthors.length > 0 && <> · {h.bookAuthors.join(", ")}</>} · <Link to="/notes" className="link">All notes</Link>
          </p>
        </>
      )}
    </div>
  );
}

/** A small home page: your reading streak and one of your highlights for the day. */
export default function Home() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Home</h1>
      <div className="grid gap-5 sm:grid-cols-2">
        <Streak />
        <HighlightOfTheDay />
      </div>
    </div>
  );
}
