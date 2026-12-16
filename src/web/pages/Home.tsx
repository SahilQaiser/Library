import { Link } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { flushReadingTime } from "../lib/readingTime";
import { MIN_ACTIVE, addDays, bestStreak, keyOf, useStats, type Stats } from "../lib/useStats";
import { achievements, earnedTiers, totalTiers } from "../lib/achievements";
import { HL_COLORS, type Highlight } from "../lib/highlights";
import { Ring } from "./Stats";
import BookCard from "../components/BookCard";
import type { Book } from "../lib/api";

interface Goal { year: number; books: number | null; dailyMinutes: number | null }
type Daily = { highlight: (Highlight & { bookTitle: string; bookAuthors: string[] }) | null };

function Streak() {
  const q = useStats();
  if (q.isLoading) return <div className="card p-5 text-muted">Loading…</div>;
  if (q.isError || !q.data) return <div className="card p-5 text-sm text-muted" role="alert">Couldn’t load your streak. Check your connection.</div>;
  const secs = new Map(q.data.days.map((d) => [d.day, d.seconds]));
  const active = (d: Date) => (secs.get(keyOf(d)) ?? 0) >= MIN_ACTIVE;
  const today = new Date();
  let cur = 0, d = active(today) ? today : addDays(today, -1); // not having read yet today doesn't break the streak
  while (active(d)) { cur++; d = addDays(d, -1); }
  const best = bestStreak(q.data.days);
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
        <h2 className="text-sm font-semibold text-muted">Your {year} goal</h2>
        {!goal.isLoading && <Link to="/stats" className="text-sm text-link hover:underline">{g?.books || g?.dailyMinutes ? "Change" : "Set a goal"}</Link>}
      </div>
      {(goal.isLoading || stats.isLoading) && <p className="mt-3 text-muted">Loading…</p>}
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

const CHALLENGES = [
  { id: "days", title: "Read on 12 different days", target: 12, unit: "days" },
  { id: "hours", title: "Read for 8 hours", target: 8 * 3600, unit: "time" },
  { id: "book", title: "Finish a book", target: 1, unit: "books" },
] as const;

const challengeFor = (year: number, month: number) => CHALLENGES[(year * 12 + month) % CHALLENGES.length]!;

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
      <h2 className="text-sm font-semibold text-muted">{now.toLocaleDateString(undefined, { month: "long" })} challenge</h2>
      <p className="mt-2 font-serif text-xl font-bold">{c.title}</p>
      {loading && <p className="mt-3 text-muted">Loading…</p>}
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
  const stats = useStats();
  const now = new Date();
  const months = Array.from({ length: HISTORY_MONTHS }, (_, i) => {
    const start = new Date(now.getFullYear(), now.getMonth() - 1 - i, 1);
    return { start, end: new Date(start.getFullYear(), start.getMonth() + 1, 1), c: challengeFor(start.getFullYear(), start.getMonth()) };
  });
  const years = [...new Set(months.filter((m) => m.c.id === "book").map((m) => m.start.getFullYear()))];
  const finished = useQueries({ queries: years.map((y) => ({ queryKey: ["year", y], queryFn: () => api<{ finished: { at: number }[] }>(`/api/stats/year?year=${y}`) })) });
  if (stats.isLoading || finished.some((f) => f.isLoading)) return null;
  if (stats.isError || !stats.data || finished.some((f) => f.isError)) return null; // a side card: stay quiet rather than show half a history
  const finishedAt = finished.flatMap((f) => f.data?.finished.map((x) => x.at * 1000) ?? []);
  const rows = months.map(({ start, end, c }) => {
    const a = keyOf(start), b = keyOf(end);
    const days = stats.data!.days.filter((d) => d.day >= a && d.day < b);
    const value = c.id === "days" ? days.filter((d) => d.seconds >= MIN_ACTIVE).length
      : c.id === "hours" ? days.reduce((x, d) => x + d.seconds, 0)
      : finishedAt.filter((t) => t >= start.getTime() && t < end.getTime()).length;
    const text = c.unit === "time" ? `${Math.floor(value / 3600)} of ${c.target / 3600} h` : `${value} of ${c.target} ${c.unit}`;
    return { key: a, month: start.toLocaleDateString(undefined, { month: "long" }), title: c.title, done: value >= c.target, text };
  });
  if (!stats.data.days.length && !finishedAt.length) return null; // never read anything yet: no history to show
  const won = rows.filter((r) => r.done).length;
  return (
    <div className="card p-5 sm:col-span-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-muted">Past challenges</h2>
        <span className="text-xs text-muted">{won} of {rows.length} completed</span>
      </div>
      <ul className="mt-3 divide-y divide-line">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-3 py-2 text-sm">
            <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${r.done ? "bg-[var(--viz-good,#2f9e5b)] text-white" : "bg-sunken text-muted"}`} aria-hidden>{r.done ? "✓" : "–"}</span>
            <span className="w-20 shrink-0 font-medium">{r.month}</span>
            <span className="min-w-0 flex-1 truncate text-muted">{r.title}</span>
            <span className="shrink-0 tabular-nums text-xs text-muted">{r.done ? "Completed" : r.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** Reading DNA: a few traits worked out from your own reading time (nothing stored; it changes as you read). */
function ReadingDna() {
  const q = useStats();
  if (q.isLoading) return <div className="card p-5 text-muted sm:col-span-2">Loading…</div>;
  if (q.isError || !q.data) return <div className="card p-5 text-sm text-muted sm:col-span-2" role="alert">Couldn’t load your reading DNA. Check your connection.</div>;
  const active = q.data.days.filter((d) => d.seconds >= MIN_ACTIVE);
  const books = q.data.books.filter((b) => b.seconds >= 300); // a few minutes in: counts as a book you've read
  const intro = (msg: string) => (
    <div className="card p-5 sm:col-span-2">
      <h2 className="text-sm font-semibold text-muted">Reading DNA</h2>
      <p className="mt-2 text-sm text-muted">{msg}</p>
    </div>
  );
  if (active.length < 5 || books.length < 2) return intro("Keep reading. Your reading DNA shows up after 5 days of reading across at least 2 books.");

  const first = new Date(`${active[0]!.day}T12:00:00`);
  const spanDays = Math.min(90, Math.max(7, Math.round((Date.now() - first.getTime()) / 86400000) + 1));
  const recent = active.filter((d) => d.day >= keyOf(addDays(new Date(), -(spanDays - 1))));
  const rhythm = clamp01(recent.length / spanDays); // share of days you read
  const sitting = clamp01((active.reduce((a, d) => a + d.seconds, 0) / active.length / 60 - 5) / 85); // 5 min .. 90 min per day
  const authors = new Set(books.map((b) => b.authors.join("|").toLowerCase() || b.id));
  const variety = clamp01((authors.size / books.length - 0.3) / 0.7);
  const wordSecs = q.data.days.reduce((a, d) => a + (d.words > 0 ? d.seconds : 0), 0), words = q.data.days.reduce((a, d) => a + d.words, 0);
  const wpm = wordSecs >= 600 ? words / (wordSecs / 60) : null; // only for text books, where words are counted
  const pace = wpm === null ? null : clamp01((wpm - 100) / 300);

  const title = [rhythm >= 0.6 ? "Steady" : rhythm <= 0.25 ? "Occasional" : "Regular", sitting >= 0.6 ? "Marathon" : sitting <= 0.3 ? "Snack" : "", variety >= 0.6 ? "Explorer" : variety <= 0.35 ? "Loyalist" : "Reader"].filter(Boolean).join(" ");
  const rows: { left: string; right: string; v: number }[] = [
    { left: "Occasional", right: "Daily", v: rhythm },
    { left: "Short sittings", right: "Long sittings", v: sitting },
    { left: "Focused", right: "Eclectic", v: variety },
    ...(pace === null ? [] : [{ left: "Unhurried", right: "Quick", v: pace }]),
  ];
  return (
    <div className="card p-5 sm:col-span-2">
      <h2 className="text-sm font-semibold text-muted">Reading DNA</h2>
      <p className="mt-2 font-serif text-xl font-bold">{title}</p>
      <div className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2">
        {rows.map((r) => (
          <div key={r.left} role="img" aria-label={`${r.left} to ${r.right}: ${Math.round(r.v * 100)}% towards ${r.right}`}>
            <div className="relative h-1.5 rounded-full bg-sunken">
              <span className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-2 ring-[var(--c-page,white)]" style={{ left: `${8 + r.v * 84}%` }} />
            </div>
            <div className="mt-1.5 flex justify-between text-xs text-muted"><span>{r.left}</span><span>{r.right}</span></div>
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs text-muted">Based on {active.length} days of reading and {books.length} books. It changes as you read.</p>
    </div>
  );
}

function CurrentlyReading() {
  const q = useQuery({ queryKey: ["progress", "reading"], queryFn: () => api<{ books: Book[] }>("/api/progress") });
  const books = q.data?.books.slice(0, 6) ?? [];
  if (!books.length) return null; // nothing in progress: no strip
  return (
    <section aria-label="Currently reading">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-serif text-lg font-bold">Currently reading</h2>
        <Link to="/books?status=reading" className="text-sm text-link hover:underline">See all</Link>
      </div>
      <div className="no-scrollbar -mx-5 flex gap-4 overflow-x-auto px-5 pb-2 sm:mx-0 sm:px-0">
        {books.map((b) => <div key={b.id} className="w-32 shrink-0 sm:w-36"><BookCard book={b} /></div>)}
      </div>
    </section>
  );
}

function AchievementsCard() {
  const q = useStats();
  if (q.isLoading || q.isError || !q.data) return null;
  const list = achievements(q.data);
  const earned = earnedTiers(list), total = totalTiers(list);
  const close = list.filter((a) => a.next).sort((x, y) => (y.value / y.next!) - (x.value / x.next!))[0]; // the badge you're closest to
  return (
    <Link to="/achievements" className="card block p-5 transition hover:bg-sunken sm:col-span-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-muted">Achievements</h2>
        <span className="text-sm text-link">View all →</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2">
        <p className="font-serif text-xl font-bold">{earned} <span className="text-base font-semibold text-muted">of {total} earned</span></p>
        <div className="flex gap-1.5 text-xl" aria-hidden>{list.map((a) => <span key={a.id} className={a.earned ? "" : "opacity-25 grayscale"}>{a.icon}</span>)}</div>
      </div>
      {close && <p className="mt-2 text-xs text-muted">Next up: {close.hint(close.next!)} ({Math.floor(close.value).toLocaleString()} so far).</p>}
    </Link>
  );
}

function Discover() {
  const q = useQuery({ queryKey: ["discover"], queryFn: () => api<{ books: Book[] }>("/api/books/discover"), staleTime: 5 * 60_000 });
  const books = q.data?.books ?? [];
  if (q.isSuccess && !books.length) return null; // nothing unread left: no strip
  return (
    <section aria-label="Discover something new">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-serif text-lg font-bold">Discover something new</h2>
        <button className="text-sm text-link hover:underline disabled:opacity-50" disabled={q.isFetching} onClick={() => void q.refetch()}>{q.isFetching ? "Shuffling…" : "Shuffle"}</button>
      </div>
      {q.isLoading && <p className="text-muted">Loading…</p>}
      {q.isError && <p role="alert" className="text-sm text-muted">Couldn’t load suggestions. Check your connection.</p>}
      <div className="-mx-5 flex gap-4 overflow-x-auto px-5 pb-2 sm:mx-0 sm:px-0">
        {books.map((b) => <div key={b.id} className="w-32 shrink-0 sm:w-36"><BookCard book={b} /></div>)}
      </div>
    </section>
  );
}

/** A small home page: your reading streak, reading goal, a highlight for the day, a monthly challenge, reading DNA and books to discover. */
export default function Home() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Home</h1>
      <CurrentlyReading />
      <Link to="/books" className="group flex items-center gap-4 rounded-xl bg-accent px-5 py-5 text-white shadow-sm transition hover:brightness-110 sm:py-6">
        <svg className="h-9 w-9 shrink-0 opacity-90" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 19.5A2.5 2.5 0 016.5 17H20V3H6.5A2.5 2.5 0 004 5.5zM4 19.5V21h16M9 7h7M9 11h5" /></svg>
        <span className="min-w-0 flex-1">
          <span className="block font-serif text-xl font-bold">All books</span>
          <span className="block text-sm text-white/85">Browse, search and filter the whole library</span>
        </span>
        <span className="text-2xl transition group-hover:translate-x-1" aria-hidden>→</span>
      </Link>
      <div className="grid gap-5 sm:grid-cols-2">
        <Streak />
        <GoalRing />
        <HighlightOfTheDay />
        <MonthlyChallenge />
        <ChallengeHistory />
        <AchievementsCard />
        <ReadingDna />
      </div>
      <Discover />
    </div>
  );
}
