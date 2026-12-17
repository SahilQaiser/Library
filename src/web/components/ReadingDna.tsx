import { BlockSkeleton } from "./Skeleton";
import { MIN_ACTIVE, addDays, keyOf, useStats } from "../lib/useStats";

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** Reading DNA: a few traits worked out from your own reading time (nothing stored; it changes as you read). */
export default function ReadingDna({ wide = true }: { wide?: boolean }) {
  const span = wide ? "sm:col-span-2" : ""; // wide: spans both columns of the Home grid
  const q = useStats();
  if (q.isLoading) return <BlockSkeleton className="h-44" wrap={span} />;
  if (q.isError || !q.data) return <div className={`card p-5 text-sm text-muted ${span}`} role="alert">Couldn’t load your reading DNA. Check your connection.</div>;
  const active = q.data.days.filter((d) => d.seconds >= MIN_ACTIVE);
  const books = q.data.books.filter((b) => b.seconds >= 300); // a few minutes in: counts as a book you've read
  const intro = (msg: string) => (
    <div className={`card p-5 ${span}`}>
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
    <div className={`card p-5 ${span}`}>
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

