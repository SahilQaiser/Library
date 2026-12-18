import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { BlockSkeleton, RowsSkeleton, CoverGridSkeleton } from "../components/Skeleton";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { MIN_ACTIVE, addDays, bestStreak, currentStreak, keyOf, useStats } from "../lib/useStats";
import { achievements, earnedTiers, totalTiers } from "../lib/achievements";
import { useChallengeMonths } from "../lib/challenges";
import { HL_COLORS, type Highlight } from "../lib/highlights";
import { Ring } from "./Stats";
import BookCard from "../components/BookCard";
import BookStrip from "../components/BookStrip";
import ScrollRow from "../components/ScrollRow";
import Cover from "../components/Cover";
import QuoteShare from "../components/QuoteShare";
import type { Book } from "../lib/api";
import { langCode, langName } from "../lib/language";

/** Remember whether a section had anything last time, so the next visit can hold its space while it loads (and a section that is usually empty doesn't flash a placeholder). */
const had = (k: string) => { try { return localStorage.getItem(k) === "1"; } catch { return false; } };
const remember = (k: string, v: boolean) => { try { localStorage.setItem(k, v ? "1" : "0"); } catch { /* private mode */ } };

/** Coming back to the app after a while: reload what Home shows, so it isn't a stale page from hours ago. ("Discover" is left alone, so it doesn't reshuffle under your thumb.) */
function useRefreshOnReturn() {
  const qc = useQueryClient();
  useEffect(() => {
    let left = 0;
    const on = () => {
      if (document.visibilityState === "hidden") { left = Date.now(); return; }
      if (!left || Date.now() - left < 60_000) return; // a quick glance away isn't worth a reload
      left = 0;
      for (const key of [["progress", "reading"], ["books", "recommended"], ["new-books"], ["notices"], ["requests", "news"], ["stats"], ["highlight-daily"]]) void qc.invalidateQueries({ queryKey: key });
    };
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, [qc]);
}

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
        {!goal.isLoading && <Link to="/stats?goal=1" className="tap text-sm text-link hover:underline">{g?.books || g?.dailyMinutes ? "Change" : "Set a goal"}</Link>}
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

function HighlightOfTheDay() {
  const day = keyOf(new Date());
  const q = useQuery({ queryKey: ["highlight-daily", day], queryFn: () => api<Daily>(`/api/highlights/daily?day=${day}`) });
  const h = q.data?.highlight;
  const [share, setShare] = useState(false);
  return (
    <div className="card overflow-hidden">
      <h2 className="px-5 pt-5 text-sm font-bold text-ink">Highlight of the day</h2>
      {q.isLoading && <div className="p-4"><RowsSkeleton rows={3} card={false} /></div>}
      {q.isError && <p role="alert" className="p-5 text-sm text-muted">Couldn’t load a highlight. Check your connection.</p>}
      {q.data && !h && <p className="p-5 text-sm text-muted">Highlights you make while reading will show up here, one a day. Select some text in a book to start.</p>}
      {h && (
        <>
          <Link to={`/read/${h.bookId}?hl=${h.id}`} className="mx-5 mt-3 block border-l-4 py-1 pl-4 hover:bg-sunken" style={{ borderColor: HL_COLORS[h.color] }}>
            <p dir="auto" className="line-clamp-6 font-serif leading-snug">“{h.text}”</p>
            {h.note && <p dir="auto" className="mt-2 whitespace-pre-line text-sm italic text-muted">{h.note}</p>}
          </Link>
          <p className="px-5 pb-2 pt-3 text-xs text-muted">
            <Link to={`/book/${h.bookId}`} dir="auto" className="font-medium hover:underline">{h.bookTitle}</Link>
            {h.bookAuthors.length > 0 && <> · {h.bookAuthors.join(", ")}</>} · <Link to="/notes" className="link">All notes</Link>
          </p>
          <div className="px-5 pb-4"><button className="btn-ghost !py-1.5 text-sm" onClick={() => setShare(true)}>Share as picture</button></div>
          {share && h.text && <QuoteShare quote={{ text: h.text, title: h.bookTitle, authors: h.bookAuthors }} onClose={() => setShare(false)} />}
        </>
      )}
    </div>
  );
}


/** The book you were last reading, with one button to carry on, then anything else you have on the go. */
function ReadingNow() {
  const q = useQuery({ queryKey: ["progress", "reading"], queryFn: () => api<{ books: Book[] }>("/api/progress") });
  const books = q.data?.books ?? [];
  const last = books[0];
  useEffect(() => { if (q.isSuccess) remember("home.reading", books.length > 0); }, [q.isSuccess, books.length]);
  if (q.isLoading && had("home.reading")) return <BlockSkeleton className="h-40" />; // held open, so the page below doesn't jump
  if (!last) return null; // nothing in progress: no card
  const pct = Math.round((last.percent ?? 0) * 100);
  const others = books.slice(1, 7);
  return (
    <>
      <section aria-label="Continue reading" className="card flex gap-4 p-4 sm:gap-5 sm:p-5">
        <Link to={`/read/${last.id}`} className="block w-20 shrink-0 sm:w-24" tabIndex={-1} aria-hidden><Cover book={last} /></Link>
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted">Continue reading</h2>
          <Link to={`/book/${last.id}`} dir="auto" className="mt-1 line-clamp-2 font-serif text-lg font-bold leading-snug hover:text-link sm:text-xl">{last.title}</Link>
          <p dir="auto" className="line-clamp-1 text-sm text-muted">{last.authors.join(", ") || "Unknown author"}{langCode(last.language) ? ` · ${langName(langCode(last.language)!)}` : ""}</p>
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
            <Link to="/books?status=reading" className="tap text-sm text-link hover:underline">See all</Link>
          </div>
          <ScrollRow>
            {others.map((b) => <div key={b.id} className="w-32 shrink-0 sm:w-36"><BookCard book={b} quiet /></div>)}
          </ScrollRow>
        </section>
      )}
    </>
  );
}

/** One line near the top: today's reading and the streak, linking to the full stats. Holds its space while loading if it was shown last time. */
function StreakLine() {
  const q = useStats();
  const show = !!q.data && (q.data.totalSeconds >= MIN_ACTIVE || q.data.finished.total > 0);
  useEffect(() => { if (q.isSuccess) remember("home.streak", show); }, [q.isSuccess, show]);
  if (q.isLoading) return had("home.streak") ? <div role="status" aria-busy="true" className="h-12 animate-pulse rounded-lg bg-sunken"><span className="sr-only">Loading…</span></div> : null;
  if (!q.data || !show) return null;
  const { streak, readToday, secondsToday } = currentStreak(q.data.days);
  const mins = Math.floor(secondsToday / 60);
  return (
    <Link to="/stats" className="card flex min-h-12 items-center justify-between gap-3 px-4 py-2 text-sm hover:bg-sunken">
      <span><span aria-hidden>🔥 </span><strong>{streak}</strong> day{streak === 1 ? "" : "s"} streak{!readToday && streak > 0 ? <span className="text-muted"> · read today to keep it</span> : null}</span>
      <span className="shrink-0 text-muted">{mins} min today <span aria-hidden>›</span></span>
    </Link>
  );
}

/** Places people go often, one tap from the top of Home. */
function Shortcuts() {
  const { user } = useAuth();
  const chip = "tap inline-flex min-h-11 items-center rounded-full border border-line bg-surface px-4 text-sm font-medium hover:bg-sunken";
  return (
    <nav aria-label="Shortcuts" className="flex flex-wrap gap-2">
      <Link to="/authors" className={chip}>Authors</Link>
      <Link to="/requests" className={chip}>Request a book</Link>
      <Link to="/notes" className={chip}>My notes</Link>
      {user?.canUpload && <Link to="/upload" className={chip}>Upload</Link>}
    </nav>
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
  return <BookStrip title={`New since your last visit (${q.data.count})`} books={q.data.books} to="/books" badge="New" action={<button className="tap text-muted hover:underline" onClick={() => { markSeen(); setHidden(true); }}>Dismiss</button>} toLabel="See all" />;
}

function RecommendedBooks() {
  const q = useQuery({ queryKey: ["books", "recommended"], queryFn: () => api<{ books: Book[] }>("/api/books?recommended=1&limit=20&sort=added") });
  const count = q.data?.books.length ?? 0;
  useEffect(() => { if (q.isSuccess) remember("home.recs", count > 0); }, [q.isSuccess, count]);
  if (q.isLoading && had("home.recs")) return <section aria-label="Recommended"><h2 className="mb-3 font-serif text-lg font-bold">Recommended</h2><BlockSkeleton className="h-44" /></section>;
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
        <button className="tap text-sm text-link hover:underline disabled:opacity-50" disabled={q.isFetching} onClick={() => { setShuffled(true); void q.refetch(); }}>{q.isFetching ? "Shuffling…" : "Shuffle"}</button>
        <span role="status" className="sr-only">{shuffled && !q.isFetching ? `Showing ${books.length} new suggestions` : ""}</span>
      </div>
      {q.isLoading && <CoverGridSkeleton count={5} className="grid grid-cols-3 gap-4 sm:grid-cols-5" />}
      {q.isError && <p role="alert" className="text-sm text-muted">Couldn’t load suggestions. Check your connection.</p>}
      <ScrollRow>
        {books.map((b) => <div key={b.id} className="w-32 shrink-0 sm:w-36"><BookCard book={b} quiet /></div>)}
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
        <HighlightOfTheDay />
        <AchievementsCard />
      <p className="text-sm sm:col-span-2"><Link to="/stats" className="text-link hover:underline">More on your reading: calendar, challenges and reading DNA →</Link></p>
    </div>
  );
}

/** What an admin decided about the books you uploaded, until you have read it. */
function UploadNews() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["notices"], staleTime: 5 * 60_000, retry: false, refetchOnWindowFocus: false, queryFn: () => api<{ notices: { id: string; kind: string; title: string; body: string | null; link: string | null }[] }>("/api/notices") });
  const seen = useMutation({ mutationFn: () => api("/api/notices/seen", { method: "POST" }), onSuccess: () => qc.setQueryData(["notices"], { notices: [] }) });
  const list = q.data?.notices ?? [];
  if (!list.length) return null;
  return (
    <section aria-label="About your uploads" className="card space-y-2 p-4">
      <h2 className="text-xs font-bold uppercase tracking-wider text-muted">About your uploads</h2>
      <ul className="space-y-1.5 text-sm">
        {list.map((n) => (
          <li key={n.id}>
            {n.kind === "upload_approved"
              ? <><strong dir="auto">“{n.title}”</strong> was approved and is now in the library. {n.link && <Link to={n.link} className="text-link hover:underline" onClick={() => seen.mutate()}>Open it</Link>}</>
              : <><strong dir="auto">“{n.title}”</strong> wasn’t added.{n.body ? <span className="text-muted"> {n.body}</span> : null}</>}
          </li>
        ))}
      </ul>
      <button className="tap text-sm text-muted hover:underline" disabled={seen.isPending} onClick={() => seen.mutate()}>Got it</button>
    </section>
  );
}

/** Answers to the books you asked for, until you have looked at them. */
function RequestNews() {
  const seenAt = () => { try { return Number(localStorage.getItem("requests.seen") || 0); } catch { return 0; } };
  const [hidden, setHidden] = useState(false);
  const q = useQuery({
    queryKey: ["requests", "news"], staleTime: 5 * 60_000, retry: false, refetchOnWindowFocus: false,
    queryFn: () => api<{ requests: { id: string; title: string; status: "open" | "added" | "declined"; adminNote: string | null; updatedAt: number; bookId: string | null; bookTitle: string | null }[] }>("/api/requests"),
  });
  const since = seenAt();
  const news = (q.data?.requests ?? []).filter((r) => r.status !== "open" && r.updatedAt > since).slice(0, 3);
  if (hidden || !news.length) return null;
  const gotIt = () => { try { localStorage.setItem("requests.seen", String(Math.floor(Date.now() / 1000))); } catch { /* private mode */ } setHidden(true); };
  return (
    <section aria-label="Answers to your book requests" className="card space-y-2 p-4">
      <h2 className="text-xs font-bold uppercase tracking-wider text-muted">About your requests</h2>
      <ul className="space-y-1.5 text-sm">
        {news.map((r) => (
          <li key={r.id}>
            {r.status === "added"
              ? <><strong dir="auto">“{r.title}”</strong> was added to the library. {r.bookId ? <Link to={`/book/${r.bookId}`} className="text-link hover:underline">Open it</Link> : <Link to="/books" className="text-link hover:underline">Find it</Link>}</>
              : <><strong dir="auto">“{r.title}”</strong> can’t be added right now.{r.adminNote ? <span className="text-muted"> {r.adminNote}</span> : null}</>}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3 text-sm"><Link to="/requests" className="tap text-link hover:underline" onClick={gotIt}>See your requests</Link><button className="tap text-muted hover:underline" onClick={gotIt}>Got it</button></div>
    </section>
  );
}

/** One optional question, shown until it is answered or put off ("Not now" asks again in a month). Answers go to the admins' Members page. */
function FeedbackCard() {
  const KEY = "feedback.v1";
  const [state, setState] = useState<"ask" | "thanks" | "hidden">(() => {
    try { const v = localStorage.getItem(KEY); if (v === "done") return "hidden"; if (v && Number(v) > Date.now()) return "hidden"; } catch { /* ask */ }
    return "ask";
  });
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const send = useMutation({
    mutationFn: () => api("/api/feedback", { method: "POST", json: { answer: text } }),
    onSuccess: () => { try { localStorage.setItem(KEY, "done"); } catch { /* private mode */ } setState("thanks"); setErr(""); },
    onError: (e: Error) => setErr(e.message),
  });
  if (state === "hidden") return null;
  if (state === "thanks") return <p role="status" className="card px-5 py-4 text-sm text-muted">Thank you. That helps.</p>;
  return (
    <section aria-labelledby="fb-q" className="card space-y-3 p-5">
      <h2 id="fb-q" className="font-serif text-lg font-bold">One question</h2>
      <p className="text-sm text-muted">What would make you read here more? Optional. Only the admins can read your answer.</p>
      <textarea className="input min-h-20" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} aria-labelledby="fb-q" placeholder="A feature, a book, something that annoys you…" />
      {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
      <div className="flex flex-wrap gap-2">
        <button className="btn" disabled={send.isPending || text.trim().length < 2} onClick={() => send.mutate()}>{send.isPending ? "Sending…" : "Send"}</button>
        <button className="btn-ghost" onClick={() => { try { localStorage.setItem(KEY, String(Date.now() + 30 * 86400_000)); } catch { /* private mode */ } setState("hidden"); }}>Not now</button>
      </div>
    </section>
  );
}

/** A small home page: your reading streak, reading goal, a highlight for the day, a monthly challenge, reading DNA and books to discover. */
export default function Home() {
  useRefreshOnReturn();
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="sr-only">Home</h1>
      <ReadingNow />
      <StreakLine />
      <Shortcuts />
      <RequestNews />
      <UploadNews />
      <NewBooks />
      <RecommendedBooks />
      <Discover />
      <p className="-mt-1 text-sm"><Link to="/books" className="text-link hover:underline">Browse all books →</Link></p>
      <ReadingStats />
      <FeedbackCard />
    </div>
  );
}
