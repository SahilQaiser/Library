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
  if (q.isLoading) return <RowsSkeleton cover={false} />;
  if (q.isError || !q.data) return <p role="alert" className="text-muted">Couldn’t load your achievements. Check your connection and try again.</p>;
  const list = achievements(q.data, months.rows?.filter((r) => r.done).length ?? 0);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Link to="/" className="mb-3 inline-block text-sm text-link hover:underline">← Home</Link>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Achievements</h1>
        <p className="mt-1 text-sm text-muted">{earnedTiers(list)} of {totalTiers(list)} earned. They’re worked out from your reading, notes and ratings, and only you can see them. Streaks and monthly challenges look back about a year.</p>
      </div>
      <ReadingDna wide={false} />
      <ul className="grid gap-4 sm:grid-cols-2">
        {list.map((a) => {
          const shown = a.format ? a.format(a.value) : Math.floor(a.value).toLocaleString();
          const prevTier = a.earned ? a.tiers[a.earned - 1]! : 0;
          const f = a.next ? Math.min(1, (a.value - prevTier) / (a.next - prevTier)) : 1;
          return (
            <li key={a.id} className="card p-4">
              <div className="flex items-center gap-3">
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-xl ${a.earned ? "bg-accent/15" : "bg-sunken grayscale"}`} aria-hidden>{a.icon}</span>
                <div className="min-w-0">
                  <h2 className="font-serif text-lg font-bold leading-tight">{a.title}</h2>
                  <p className="text-xs text-muted">{a.next ? a.hint(a.next) : "All levels earned 🎉"}</p>
                </div>
              </div>
              <div className="mt-3 flex gap-1.5" aria-label={`${a.earned} of ${a.tiers.length} levels earned`}>
                {a.tiers.map((t, i) => (
                  <span key={t} className={`flex-1 rounded-full py-0.5 text-center text-xs font-semibold tabular-nums ${i < a.earned ? "bg-accent text-on-accent" : "bg-sunken text-muted"}`} title={a.hint(t)}>{t.toLocaleString()}</span>
                ))}
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(f * 100)} aria-label={a.title}>
                <div className="h-full rounded-full bg-accent" style={{ width: `${f * 100}%` }} />
              </div>
              <p className="mt-1.5 text-xs tabular-nums text-muted">{shown}{a.next ? ` of ${a.next.toLocaleString()}` : ""}</p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
