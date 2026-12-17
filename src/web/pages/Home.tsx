import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { BlockSkeleton, RowsSkeleton, CoverGridSkeleton } from "../components/Skeleton";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { flushReadingTime } from "../lib/readingTime";
import { MIN_ACTIVE, addDays, bestStreak, currentStreak, keyOf, useStats, type Stats } from "../lib/useStats";
import { achievements, earnedTiers, totalTiers } from "../lib/achievements";
import { challengeFor, useChallengeMonths } from "../lib/challenges";
import ReadingDna from "../components/ReadingDna";
import StreakCalendar from "../components/StreakCalendar";
import { HL_COLORS, type Highlight } from "../lib/highlights";
import { Ring } from "./Stats";
import BookCard from "../components/BookCard";
import BookStrip from "../components/BookStrip";
import ScrollRow from "../components/ScrollRow";
import Cover from "../components/Cover";
import type { Book } from "../lib/api";

interface Goal { year: number; books: number | null; dailyMinutes: number | null }
type Daily = { highlight: (Highlight & { bookTitle: string; bookAuthors: string[] }) | null };

function Streak() {
  const q = useStats();
  if (q.isLoading) return <BlockSkeleton />;
  if (q.isError || !q.data) return <div className="card p-5 text-sm text-muted" role="alert">Couldn’t load your streak. Check your connection.</div>;
  const secs = new Map(q.data.days.map((d) => [d.day, d.seconds]));
  const active = (d: Date) => (secs.get(keyOf(d)) ?? 0) >= MIN_ACTIVE;
  const today = new Date();
  const { streak: cur } = currentStreak(q.data.days); // not having read yet today doesn't break the streak
  const best = bestStreak(q.data.days);
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const mins = Math.floor((secs.get(keyOf(today)) ?? 0) / 60);
  return (
    <div className="card p-5">
      <h2 className="text-sm font-bold text-ink">Reading streak</h2>
      <p className="mt-2 font-serif text-4xl font-bold">{cur} <span className="text-lg font-semibold text-muted">day{cur === 1 ? "" : "s"}</span></p>
      <p className="mt-1 text-sm text-muted">
        {cur === 0 ? "Read for a minute today to start one." : active(today) ? "You’ve read today. Nice." : "Read for a minute today to keep it going."}
        {best > cur && <> Best: {best} days.</>}
      </p>
      <div className="mt-4 flex gap-2" role="img" aria-label={`Last 7 days: ${week.filter(active).length} days read`}>
        {week.map((dt) => (
          <div key={keyOf(dt)} className="flex flex-col items-center gap-1">
            <span className={`h-4 w-4 rounded-full ${active(dt) ? "bg-accent" : "border-2 border-muted/50 bg-transparent"}`} />
            <span className="text-xs text-muted">{dt.toLocaleDateString(undefined, { weekday: "narrow" })}</span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted">Today: {mins} min · <Link to="/stats" className="link">Reading stats</Link></p>
    </div>
  );
}

function GoalRing() {
  const year = new Date().getFullYear();
  const stats = useStats();
  const goal = useQuery({ queryKey: ["goal", year], queryFn: () => api<Goal>(`/api/stats/goal?year=${year}`) });
  const g = goal.data;
  const secs = new Map((stats.data?.days ?? []).map((d) => [d.day, d.seconds]));
  const todaySeconds = secs.get(keyOf(new Date())) ?? 0;
  const finished = stats.data?.finished.thisYear ?? 0;
  const dailyGoal = (g?.dailyMinutes ?? 0) * 60;
  const elapsed = Math.min(1, Math.max(0, (Date.now() - new Date(year, 0, 1).getTime()) / (new Date(year + 1, 0, 1).getTime() - new Date(year, 0, 1).getTime())));
  let pace = "";
  if (g?.books) {
    const diff = finished - g.books * elapsed;
    pace = finished >= g.books ? "Goal reached 🎉" : Math.abs(diff) < 0.5 ? "Right on track" : diff > 0 ? `${Math.floor(diff)} ahead of pace` : `${Math.ceil(-diff)} behind pace`;
  }
  return (
    <div className="card p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-ink">Your {year} goal</h2>
        {!goal.isLoading && <Link to="/stats?goal=1" className="text-sm text-link hover:underline">{g?.books || g?.dailyMinutes ? "Change" : "Set a goal"}</Link>}
      </div>
      {(goal.isLoading || stats.isLoading) && <div className="mt-3"><BlockSkeleton className="h-16 !border-0" /></div>}
      {(goal.isError || stats.isError) && <p role="alert" className="mt-3 text-sm text-muted">Couldn’t load your goal. Check your connection.</p>}
      {g && stats.data && !g.books && !g.dailyMinutes && <p className="mt-3 text-sm text-muted">Pick a number of books to finish this year, or minutes to read each day, and see how you’re doing.</p>}
      {g && stats.data && (!!g.books || !!g.dailyMinutes) && (
        <div className="mt-4 space-y-4">
          {!!g.books && <Ring fraction={finished / g.books} label="Books" value={`${finished} of ${g.books}`} sub={pace} />}
          {!!g.dailyMinutes && <Ring fraction={todaySeconds / dailyGoal} label="Today" value={`${Math.floor(todaySeconds / 60)} of ${g.dailyMinutes} min`} sub="Minutes read today" />}
        </div>
      )}
    </div>
  );
}

const durText = (sec: number) => {
  const m = Math.round(sec / 60);
  if (m < 1) return sec > 0 ? "<1 min" : "0 min";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
};

/** A year of reading, one square per day (the same calendar as on the stats page, by time read). */
function HomeCalendar() {
  const q = useStats();
  if (!q.data) return null; // the streak card next to it already reports loading and errors
  return <StreakCalendar className="sm:col-span-2" days={q.data.days} metric="seconds" fmt={durText} unitName="" best={bestStreak(q.data.days)} />;
}

function HighlightOfTheDay() {
  const day = keyOf(new Date());
  const q = useQuery({ queryKey: ["highlight-daily", day], queryFn: () => api<Daily>(`/api/highlights/daily?day=${day}`) });
  const h = q.data?.highlight;
  return (
    <div className="card overflow-hidden">
      <h2 className="px-5 pt-5 text-sm font-semibold text-muted">Highlight of the day</h2>
      {q.isLoading && <div className="p-4"><RowsSkeleton rows={3} card={false} /></div>}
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


/** This month's challenge: one of a few, picked by the month (nothing is stored; progress comes from your reading). */
function MonthlyChallenge() {
  const now = new Date();
  const c = challengeFor(now.getFullYear(), now.getMonth());
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const stats = useStats();
  const finishedQ = useQuery({
    queryKey: ["stats", Math.floor(monthStart.getTime() / 1000)], enabled: c.id === "book",
    queryFn: async () => { await flushReadingTime(); return api<Stats>(`/api/stats?yearStart=${Math.floor(monthStart.getTime() / 1000)}`); },
  });
  const from = keyOf(monthStart);
  const monthDays = (stats.data?.days ?? []).filter((d) => d.day >= from);
  const value = c.id === "days" ? monthDays.filter((d) => d.seconds >= MIN_ACTIVE).length
    : c.id === "hours" ? monthDays.reduce((a, d) => a + d.seconds, 0)
    : finishedQ.data?.finished.thisYear ?? 0; // "thisYear" counts from the start we asked for: here, the month
  const done = value >= c.target, f = Math.min(1, value / c.target);
  const left = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate();
  const shown = c.unit === "time" ? `${Math.floor(value / 3600)} h ${Math.floor((value % 3600) / 60)} min of ${c.target / 3600} h` : `${value} of ${c.target} ${c.unit}`;
  const loading = stats.isLoading || (c.id === "book" && finishedQ.isLoading), failed = stats.isError || (c.id === "book" && finishedQ.isError);
  return (
    <div className="card p-5">
      <h2 className="text-sm font-bold text-ink">{now.toLocaleDateString(undefined, { month: "long" })} challenge</h2>
      <p className="mt-2 font-serif text-xl font-bold">{c.title}</p>
      {loading && <div className="mt-3"><BlockSkeleton className="h-16 !border-0" /></div>}
      {failed && <p role="alert" className="mt-3 text-sm text-muted">Couldn’t load your progress. Check your connection.</p>}
      {!loading && !failed && (
        <>
          <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(f * 100)} aria-label={c.title}>
            <div className={`h-full rounded-full ${done ? "bg-[var(--viz-good,#2f9e5b)]" : "bg-accent"}`} style={{ width: `${f * 100}%` }} />
          </div>
          <p className="mt-2 text-sm tabular-nums">{shown}</p>
          <p className="mt-1 text-xs text-muted">{done ? "Challenge complete 🎉" : left === 0 ? "Last day of the month." : `${left} day${left === 1 ? "" : "s"} left this month.`}</p>
        </>
      )}
    </div>
  );
}

const HISTORY_MONTHS = 6;

/** How the last few months' challenges went. Worked out from your reading each time, so nothing is stored. */
function ChallengeHistory() {
  const { rows: all, hasReading } = useChallengeMonths(HISTORY_MONTHS);
  if (!all) return <BlockSkeleton className="h-44" wrap="sm:col-span-2" />; // hold its place so the cards below don't jump
  if (!hasReading) return null; // a side card: stay quiet rather than show half a history, or when there's nothing to look back on
  const rows = all.filter((r) => !r.current);
  const won = rows.filter((r) => r.done).length;
  return (
    <div className="card p-5 sm:col-span-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-bold text-ink">Past challenges</h2>
        <span className="text-xs text-muted">{won} of {rows.length} completed</span>
      </div>
      <ul className="mt-3 divide-y divide-line">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-3 py-2 text-sm">
            <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${r.done ? "bg-accent text-on-accent" : "bg-sunken text-muted"}`} aria-hidden>{r.done ? "✓" : "–"}</span>
            <span className="w-20 shrink-0 font-medium">{r.month}</span>
            <span className="min-w-0 flex-1 truncate text-muted">{r.title}</span>
            <span className="shrink-0 tabular-nums text-xs text-muted">{r.done ? "Completed" : r.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The book you were last reading, with one button to carry on, then anything else you have on the go. */
function ReadingNow() {
  const q = useQuery({ queryKey: ["progress", "reading"], queryFn: () => api<{ books: Book[] }>("/api/progress") });
  const books = q.data?.books ?? [];
  const last = books[0];
  if (!last) return null; // nothing in progress: no card
  const pct = Math.round((last.percent ?? 0) * 100);
  const others = books.slice(1, 7);
  return (
    <>
      <section aria-label="Continue reading" className="card flex gap-4 p-4 sm:gap-5 sm:p-5">
        <Link to={`/book/${last.id}`} className="block w-20 shrink-0 sm:w-24" tabIndex={-1} aria-hidden><Cover book={last} /></Link>
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted">Continue reading</h2>
          <Link to={`/book/${last.id}`} dir="auto" className="mt-1 line-clamp-2 font-serif text-lg font-bold leading-snug hover:text-link sm:text-xl">{last.title}</Link>
          <p dir="auto" className="line-clamp-1 text-sm text-muted">{last.authors.join(", ") || "Unknown author"}</p>
          <div className="mt-3 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${last.title}: ${pct}% read`}><div className="h-1.5 bg-accent" style={{ width: `${pct}%` }} /></div>
            <span className="text-xs tabular-nums text-muted">{pct}%</span>
          </div>
          <div className="mt-auto pt-3"><Link to={`/read/${last.id}`} className="btn w-full sm:w-auto">Continue reading</Link></div>
        </div>
      </section>
      {others.length > 0 && (
        <section aria-label="Also reading">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-serif text-lg font-bold">Also reading</h2>
            <Link to="/books?status=reading" className="text-sm text-link hover:underline">See all</Link>
          </div>
          <ScrollRow>
            {others.map((b) => <div key={b.id} className="w-32 shrink-0 sm:w-36"><BookCard book={b} /></div>)}
          </ScrollRow>
        </section>
      )}
    </>
  );
}

/** Books added since you last looked (the same list, and the same "seen after a few seconds", as on the Library page). */
function NewBooks() {
  const q = useQuery({ queryKey: ["new-books"], queryFn: () => api<{ books: Book[]; count: number }>("/api/books/new"), staleTime: Infinity, gcTime: Infinity, refetchOnWindowFocus: false, retry: false });
  const [hidden, setHidden] = useState(false);
  const markSeen = () => { void api("/api/books/new/seen", { method: "POST" }).catch(() => {}); };
  useEffect(() => {
    if (!q.data?.books.length) return;
    const h = window.setTimeout(markSeen, 8000);
    return () => clearTimeout(h);
  }, [q.data]);
  if (hidden || !q.data?.books.length) return null;
  return <BookStrip title={`New since your last visit (${q.data.count})`} books={q.data.books} to="/books" badge="New" action={<button className="text-muted hover:underline" onClick={() => { markSeen(); setHidden(true); }}>Dismiss</button>} toLabel="See all" />;
}

function RecommendedBooks() {
  const q = useQuery({ queryKey: ["books", "recommended"], queryFn: () => api<{ books: Book[] }>("/api/books?recommended=1&limit=20&sort=added") });
  return <BookStrip title="Recommended" books={q.data?.books ?? []} />;
}

function AchievementsCard() {
  const q = useStats();
  const months = useChallengeMonths(12);
  if (q.isLoading || q.isError || !q.data) return null;
  const list = achievements(q.data, months.rows?.filter((r) => r.done).length ?? 0);
  const earned = earnedTiers(list), total = totalTiers(list);
  const close = list.filter((a) => a.next).sort((x, y) => (y.value / y.next!) - (x.value / x.next!))[0]; // the badge you're closest to
  return (
    <Link to="/achievements" className="card block p-5 transition hover:bg-sunken sm:col-span-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-ink">Achievements</h2>
        <span className="text-sm text-link">View all →</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2">
        <p className="font-serif text-xl font-bold">{earned} <span className="text-base font-semibold text-muted">of {total} earned</span></p>
        <div className="flex flex-wrap gap-1.5 text-xl" aria-hidden>{list.map((a) => <span key={a.id} className={a.earned ? "rounded-full bg-sunken px-1 ring-2 ring-accent" : "opacity-25 grayscale"}>{a.icon}</span>)}</div>
      </div>
      {close && <p className="mt-2 text-xs text-muted">Next up: {close.hint(close.next!)} ({Math.floor(close.value).toLocaleString()} so far).</p>}
    </Link>
  );
}

function Discover() {
  const q = useQuery({ queryKey: ["discover"], queryFn: () => api<{ books: Book[] }>("/api/books/discover"), staleTime: 5 * 60_000 });
  const [shuffled, setShuffled] = useState(false);
  const books = q.data?.books ?? [];
  if (q.isSuccess && !books.length) return null; // nothing unread left: no strip
  return (
    <section aria-label="Discover something new">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-serif text-lg font-bold">Discover something new</h2>
        <button className="text-sm text-link hover:underline disabled:opacity-50" disabled={q.isFetching} onClick={() => { setShuffled(true); void q.refetch(); }}>{q.isFetching ? "Shuffling…" : "Shuffle"}</button>
        <span role="status" className="sr-only">{shuffled && !q.isFetching ? `Showing ${books.length} new suggestions` : ""}</span>
      </div>
      {q.isLoading && <CoverGridSkeleton count={5} className="grid grid-cols-3 gap-4 sm:grid-cols-5" />}
      {q.isError && <p role="alert" className="text-sm text-muted">Couldn’t load suggestions. Check your connection.</p>}
      <ScrollRow>
        {books.map((b) => <div key={b.id} className="w-32 shrink-0 sm:w-36"><BookCard book={b} /></div>)}
      </ScrollRow>
    </section>
  );
}

/** Welcome for a new account, until there is some reading to show. */
function Welcome() {
  const { user } = useAuth();
  return (
    <section aria-labelledby="welcome-h" className="card p-5 sm:col-span-2">
      <h2 id="welcome-h" className="font-serif text-xl font-bold">Welcome{user?.name ? `, ${user.name}` : ""}</h2>
      <p className="mt-1 max-w-prose text-sm text-muted">Your streak, goals and reading stats will appear here once you have read for a few minutes. Pick a book to begin.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Link to="/books" className="btn">Browse books</Link>
        <Link to="/stats?goal=1" className="btn-ghost">Set a reading goal</Link>
        <Link to="/requests" className="btn-ghost">Request a book</Link>
      </div>
    </section>
  );
}

/** The reading cards. They all rest on one stats request, so they appear together (no cards popping in and shoving the rest down), or give one calm message if it fails. */
function ReadingStats() {
  const stats = useStats();
  if (stats.isLoading) return <div className="grid grid-cols-1 gap-5 sm:grid-cols-2"><BlockSkeleton className="h-40" /><BlockSkeleton className="h-40" /><BlockSkeleton className="h-52" wrap="sm:col-span-2" /></div>;
  if (stats.isError || !stats.data) {
    return (
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <div role="alert" className="card flex flex-wrap items-center justify-between gap-3 p-5 sm:col-span-2">
          <p className="text-sm text-muted">Couldn’t load your reading stats. Check your connection.</p>
          <button className="btn-ghost" onClick={() => void stats.refetch()}>Try again</button>
        </div>
        <HighlightOfTheDay />
      </div>
    );
  }
  const hasReading = stats.data.totalSeconds >= MIN_ACTIVE || stats.data.finished.total > 0;
  if (!hasReading) return <div className="grid grid-cols-1 gap-5 sm:grid-cols-2"><Welcome /></div>;
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Streak />
        <GoalRing />
        <HomeCalendar />
        <HighlightOfTheDay />
        <MonthlyChallenge />
        <ChallengeHistory />
        <AchievementsCard />
        <ReadingDna />
    </div>
  );
}

/** A small home page: your reading streak, reading goal, a highlight for the day, a monthly challenge, reading DNA and books to discover. */
export default function Home() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="sr-only">Home</h1>
      <ReadingNow />
      <NewBooks />
      <RecommendedBooks />
      <Discover />
      <Link to="/books" className="group flex items-center gap-4 rounded-xl bg-accent px-5 py-5 !text-on-accent shadow-sm transition hover:brightness-110 sm:py-6">
        <svg className="h-9 w-9 shrink-0 opacity-90" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 19.5A2.5 2.5 0 016.5 17H20V3H6.5A2.5 2.5 0 004 5.5zM4 19.5V21h16M9 7h7M9 11h5" /></svg>
        <span className="min-w-0 flex-1">
          <span className="block font-serif text-xl font-bold">All books</span>
          <span className="block text-sm text-on-accent/85">Browse, search and filter the whole library</span>
        </span>
        <span className="text-2xl transition group-hover:translate-x-1" aria-hidden>→</span>
      </Link>
      <ReadingStats />
    </div>
  );
}
