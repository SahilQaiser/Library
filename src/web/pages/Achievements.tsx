import { Link } from "react-router-dom";
import { RowsSkeleton } from "../components/Skeleton";
import { useStats } from "../lib/useStats";
import { achievements, earnedTiers, totalTiers } from "../lib/achievements";
import { useChallengeMonths } from "../lib/challenges";
import ReadingDna from "../components/ReadingDna";

/** Badges for your reading: each has a few levels, earned as your numbers grow. Private to you. */
export default function Achievements() {
  const q = useStats();
  const months = useChallengeMonths(12);
  const list = q.data ? achievements(q.data, months.rows?.filter((r) => r.done).length ?? 0) : [];
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Link to="/" className="tap mb-3 inline-block text-sm text-link hover:underline">← Home</Link>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Achievements</h1>
        {q.data && <p className="mt-1 text-sm text-muted">{earnedTiers(list)} of {totalTiers(list)} earned. They’re worked out from your reading, notes and ratings, and only you can see them.</p>}
      </div>
      {q.isLoading && <RowsSkeleton cover={false} />}
      {q.isError && !q.data && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load your achievements. Check your connection. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>
      )}
      {q.data && (
        <>
          <ReadingDna wide={false} />
          <ul className="grid gap-4 sm:grid-cols-2">
            {list.map((a) => {
              // The monthly-challenge count comes from a second request: until it arrives (or if it fails) we say so, not "0".
              const unknown = a.id === "challenges" && months.rows === null;
              const fmt = (n: number) => (a.format ? a.format(n) : Math.floor(n).toLocaleString());
              const shown = fmt(a.value);
              const prevTier = a.earned ? a.tiers[a.earned - 1]! : 0;
              const f = a.next ? Math.min(1, (a.value - prevTier) / (a.next - prevTier)) : 1;
              const progress = unknown ? "" : a.next ? `${shown} of ${fmt(a.next)}` : `${shown}`;
              return (
                <li key={a.id} className="card p-4" aria-labelledby={`ach-${a.id}`}>
                  <div className="flex items-center gap-3">
                    <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-xl ${a.earned && !unknown ? "bg-accent/15" : "bg-sunken grayscale"}`} aria-hidden>{a.icon}</span>
                    <div className="min-w-0">
                      <h2 id={`ach-${a.id}`} className="font-serif text-lg font-bold leading-tight">{a.title}</h2>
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
                  <p className="mt-1.5 text-xs tabular-nums text-muted">{unknown ? (months.failed ? "Couldn’t load this one. Open the page again later." : "") : progress}</p>
                  {a.note && <p className="mt-0.5 text-xs text-muted">{a.note}</p>}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
