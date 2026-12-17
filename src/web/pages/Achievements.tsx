import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { RowsSkeleton } from "../components/Skeleton";
import { useStats } from "../lib/useStats";
import { useAuth } from "../lib/auth";
import { achievements, earnedTiers, totalTiers, type Achievement } from "../lib/achievements";
import { useChallengeMonths } from "../lib/challenges";
import ReadingDna from "../components/ReadingDna";

/** Where to go to make progress on each badge. */
const WHERE: Record<string, { to: string; label: string }> = {
  finished: { to: "/books", label: "Find a book" },
  hours: { to: "/books", label: "Find a book" },
  streak: { to: "/stats", label: "See your streak" },
  days: { to: "/stats", label: "See your calendar" },
  highlights: { to: "/notes", label: "Open your notes" },
  notes: { to: "/notes", label: "Open your notes" },
  journal: { to: "/notes?tab=journal", label: "Open your journal" },
  smart: { to: "/books", label: "Open the library" },
  challenges: { to: "/stats", label: "See this month’s challenge" },
  series: { to: "/books", label: "Open the library" },
  ratings: { to: "/books", label: "Open the library" },
};
const remaining = (a: Achievement) => {
  const left = a.next! - a.value;
  return a.format ? a.format(Math.ceil(left)) : Math.ceil(left).toLocaleString();
};
const fractionToNext = (a: Achievement) => { const prev = a.earned ? a.tiers[a.earned - 1]! : 0; return Math.min(1, (a.value - prev) / (a.next! - prev)); };

/** Badges for your reading: each has a few levels, earned as your numbers grow. Private to you. */
export default function Achievements() {
  const { user } = useAuth();
  const q = useStats();
  const months = useChallengeMonths(12);
  const list = q.data ? achievements(q.data, months.rows?.filter((r) => r.done).length ?? 0) : [];
  const ready = !!q.data && months.rows !== null; // every number is in, so "earned" is trustworthy

  // Levels earned since you last looked get a "New" tag. What you've seen is kept on this device only.
  const [seen, setSeen] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    if (!ready || !user || seen) return;
    const key = `achievements.seen.${user.id}`;
    const now = Object.fromEntries(list.map((a) => [a.id, a.earned]));
    let before: Record<string, number> | null = null;
    try { before = JSON.parse(localStorage.getItem(key) || "null"); } catch { /* start fresh */ }
    setSeen(before ?? now); // the very first visit marks nothing as new
    try { localStorage.setItem(key, JSON.stringify(now)); } catch { /* private mode */ }
  }, [ready, user, seen, list]);
  const isNew = (a: Achievement) => !!seen && a.earned > (seen[a.id] ?? 0);
  const newCount = list.filter(isNew).length;

  const open = list.filter((a) => a.next !== null && !(a.id === "challenges" && months.rows === null));
  const nextUp = [...open].filter((a) => a.value > 0).sort((a, b) => fractionToNext(b) - fractionToNext(a)).slice(0, 3);
  const earned = earnedTiers(list), total = totalTiers(list);
  const nothingYet = !!q.data && ready && earned === 0 && q.data.finished.total === 0 && q.data.totalSeconds === 0;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Link to="/" className="tap mb-3 inline-block text-sm text-link hover:underline">← Home</Link>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Achievements</h1>
        {q.data && (
          <>
            <p className="mt-1 text-sm text-muted">{earned} of {total} earned. They’re worked out from your reading, notes and ratings, and only you can see them.</p>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-label="Levels earned" aria-valuemin={0} aria-valuemax={total} aria-valuenow={earned} aria-valuetext={`${earned} of ${total} levels earned`}>
              <div className="h-full rounded-full bg-accent" style={{ width: `${total ? (earned / total) * 100 : 0}%` }} />
            </div>
          </>
        )}
      </div>
      {q.isLoading && <RowsSkeleton cover={false} />}
      {q.isError && !q.data && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load your achievements. Check your connection. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>
      )}
      {q.data && (
        <>
          <p role="status" className={newCount ? "card border-accent bg-accent/10 px-4 py-3 text-sm font-medium" : "sr-only"}>{newCount ? `🎉 You’ve earned ${newCount} new level${newCount === 1 ? "" : "s"} since you last looked.` : ""}</p>

          {nothingYet && (
            <div className="card px-6 py-8 text-center">
              <p className="font-serif text-lg font-bold">Your first level is one book away</p>
              <p className="mt-1 text-sm text-muted">Open a book and read for a few minutes. Levels appear here as you read, highlight and rate.</p>
              <Link to="/books" className="btn mt-4 inline-flex">Choose a book</Link>
            </div>
          )}

          {nextUp.length > 0 && (
            <section aria-labelledby="next-up">
              <h2 id="next-up" className="border-b border-line pb-2 font-serif text-lg font-bold">Next up</h2>
              <ul className="card mt-3 divide-y divide-line overflow-hidden">
                {nextUp.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 px-4 py-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-sunken text-lg" aria-hidden>{a.icon}</span>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{a.title}</p>
                      <p className="text-sm text-muted">{remaining(a)} more {a.unit} to reach {a.format ? a.format(a.next!) : a.next!.toLocaleString()}</p>
                    </div>
                    <Link to={WHERE[a.id]!.to} className="tap shrink-0 rounded px-2 text-sm text-link hover:underline">{WHERE[a.id]!.label}</Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <ul className="grid gap-4 sm:grid-cols-2">
            {list.map((a) => {
              // The monthly-challenge count comes from a second request: until it arrives (or if it fails) we say so, not "0".
              const unknown = a.id === "challenges" && months.rows === null;
              const fmt = (n: number) => (a.format ? a.format(n) : Math.floor(n).toLocaleString());
              const shown = fmt(a.value);
              const f = a.next ? fractionToNext(a) : 1;
              const progress = unknown ? "" : a.next ? `${shown} of ${fmt(a.next)}` : `${shown}`;
              return (
                <li key={a.id} className="card p-4" aria-labelledby={`ach-${a.id}`}>
                  <div className="flex items-center gap-3">
                    <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-xl ${a.earned && !unknown ? "bg-accent/15" : "bg-sunken grayscale"}`} aria-hidden>{a.icon}</span>
                    <div className="min-w-0 flex-1">
                      <h2 id={`ach-${a.id}`} className="font-serif text-lg font-bold leading-tight">{a.title}{isNew(a) && <span className="ml-2 rounded-full bg-accent px-2 py-0.5 align-middle font-sans text-xs font-semibold text-on-accent">New<span className="sr-only"> level earned</span></span>}</h2>
                      <p className="text-xs text-muted">{unknown ? "Checking your monthly challenges…" : a.next ? a.hint(a.next) : "All levels earned 🎉"}</p>
                    </div>
                  </div>
                  <ol className="mt-3 flex gap-1.5" aria-label={`Levels, in ${a.unit}. ${unknown ? "Not loaded yet" : `${a.earned} of ${a.tiers.length} earned`}`}>
                    {a.tiers.map((t, i) => {
                      const done = !unknown && i < a.earned;
                      return (
                        <li key={t} className={`flex-1 rounded-full py-0.5 text-center text-xs font-semibold tabular-nums ${done ? "bg-accent text-on-accent" : "bg-sunken text-muted"}`}>
                          {done && <span aria-hidden>✓ </span>}{t.toLocaleString()}
                          <span className="sr-only"> {a.unit}, {done ? "earned" : "not yet"}</span>
                        </li>
                      );
                    })}
                  </ol>
                  <p className="mt-1 text-xs text-muted" aria-hidden>Levels, in {a.unit}</p>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-label={`${a.title}: ${unknown ? "not loaded yet" : a.next ? `${progress} ${a.unit}, towards the next level` : "all levels earned"}`}
                    aria-valuemin={0} aria-valuemax={100} aria-valuenow={unknown ? 0 : Math.round(f * 100)} aria-valuetext={unknown ? "not loaded yet" : a.next ? `${progress} ${a.unit}` : "complete"}>
                    <div className="h-full rounded-full bg-accent" style={{ width: `${unknown ? 0 : f * 100}%` }} />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-3">
                    <p className="text-xs tabular-nums text-muted">{unknown ? (months.failed ? "Couldn’t load this one. Open the page again later." : "") : progress}</p>
                    {a.next !== null && !unknown && <Link to={WHERE[a.id]!.to} className="tap shrink-0 rounded px-1 text-xs text-link hover:underline">{WHERE[a.id]!.label}</Link>}
                  </div>
                  {a.note && <p className="mt-0.5 text-xs text-muted">{a.note}</p>}
                </li>
              );
            })}
          </ul>
          <ReadingDna wide={false} />
        </>
      )}
    </div>
  );
}
