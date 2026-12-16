import { useEffect, useMemo, useRef, useState } from "react";
import { MIN_ACTIVE, addDays, keyOf } from "../lib/useStats";

export type Metric = "seconds" | "pages" | "words" | "sentences";

const WEEKS = 53;
const LEVELS = ["bg-sunken", "bg-accent/25", "bg-accent/50", "bg-accent/75", "bg-accent"];

/** A year of reading, one square per day, darker for more. Days in your current streak are outlined. */
export default function StreakCalendar({ days, metric, fmt, unitName, best, className = "" }: { days: ({ day: string; seconds: number } & Partial<Record<Metric, number>>)[]; metric: Metric; fmt: (n: number) => string; unitName: string; best: number; className?: string }) {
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
    const nonzero = [...by.values()].map((d) => d[metric] ?? 0).filter((v) => v > 0).sort((a, b) => a - b);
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
    <section className={`card p-4 ${className}`} aria-label="Reading calendar">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="font-serif text-lg font-bold">Reading calendar</h2>
        <p className="text-xs text-muted">{data.activeDays} {data.activeDays === 1 ? "day" : "days"} read in the last year · longest streak {best} {best === 1 ? "day" : "days"}</p>
      </div>
      <div ref={scroller} className="no-scrollbar -mr-1 mt-3 overflow-x-auto py-1 pr-1">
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
