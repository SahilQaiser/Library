import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { flushReadingTime } from "../lib/readingTime";
import { MIN_ACTIVE, keyOf, useStats, type Stats } from "../lib/useStats";
import { challengeFor, useChallengeMonths } from "../lib/challenges";
import { BlockSkeleton } from "./Skeleton";

/** This month's challenge: one of a few, picked by the month (nothing is stored; progress comes from your reading). */
export function MonthlyChallenge() {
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
export function ChallengeHistory() {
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

