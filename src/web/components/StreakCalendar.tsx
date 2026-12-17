import { useEffect, useMemo, useRef, useState } from "react";
import { MIN_ACTIVE, addDays, keyOf } from "../lib/useStats";

export type Metric = "seconds" | "pages" | "words" | "sentences";

const WEEKS = 53;
// Solid colour steps from the page tint to the full accent, so each is easy to tell apart in light and dark. Empty days get a thin outline.
const LEVELS = [
  "bg-sunken ring-1 ring-inset ring-line",
  "bg-[color-mix(in_srgb,var(--c-accent)_32%,var(--c-sunken))]",
  "bg-[color-mix(in_srgb,var(--c-accent)_55%,var(--c-sunken))]",
  "bg-[color-mix(in_srgb,var(--c-accent)_78%,var(--c-sunken))]",
  "bg-accent",
];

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

  // One tab stop for the whole calendar; the arrow keys move between days (Up/Down: a day, Left/Right: a week, Home/End: start/end of the week).
  const [focusKey, setFocusKey] = useState(data.today);
  const grid = useRef<HTMLDivElement>(null);
  const days_ = useMemo(() => data.cols.flat().filter((c) => !c.future), [data]);
  const move = (e: React.KeyboardEvent) => {
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const at = days_.findIndex((c) => c.k === focusKey);
    if (at < 0) return;
    e.preventDefault();
    const weekStart = at - (((days_[at]!.dt.getDay() + 6) % 7)); // index of that week's Monday (the first week may start before our data)
    let to = at;
    if (e.key === "ArrowUp") to = at - 1;
    else if (e.key === "ArrowDown") to = at + 1;
    else if (e.key === "ArrowLeft") to = at - 7;
    else if (e.key === "ArrowRight") to = at + 7;
    else if (e.key === "Home") to = Math.max(0, weekStart);
    else to = Math.min(days_.length - 1, weekStart + 6);
    to = Math.max(0, Math.min(days_.length - 1, to));
    const k = days_[to]!.k;
    setFocusKey(k);
    window.setTimeout(() => grid.current?.querySelector<HTMLElement>(`[data-day="${k}"]`)?.focus(), 0);
  };
  // what each of the last three months added up to: an easier read than tapping small squares
  const monthTotals = useMemo(() => {
    const out: { label: string; v: number }[] = [];
    const now = new Date();
    for (let back = 0; back < 3; back++) {
      const d = new Date(now.getFullYear(), now.getMonth() - back, 1);
      const prefix = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-`;
      out.push({ label: d.toLocaleDateString(undefined, { month: "long" }), v: days.filter((x) => x.day.startsWith(prefix)).reduce((a, x) => a + (x[metric] ?? 0), 0) });
    }
    return out;
  }, [days, metric]);

  return (
    <section className={`card p-4 ${className}`} aria-label="Reading calendar">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="font-serif text-lg font-bold">Reading calendar</h2>
        <p className="text-xs text-muted">{data.activeDays} {data.activeDays === 1 ? "day" : "days"} read in the last year · longest streak {best} {best === 1 ? "day" : "days"}</p>
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {monthTotals.map((m) => <li key={m.label}><span className="text-muted">{m.label}: </span><strong className="tabular-nums">{fmt(m.v)}{metric !== "seconds" ? ` ${unitName}` : ""}</strong></li>)}
      </ul>
      <div ref={scroller} className="no-scrollbar -mr-1 mt-3 overflow-x-auto py-1 pr-1 [--gap:3px] [--sq:0.75rem] [@media(pointer:coarse)]:[--gap:4px] [@media(pointer:coarse)]:[--sq:1rem]">
        <div className="inline-flex gap-2">
          <div className="grid shrink-0 grid-rows-[1rem_repeat(7,var(--sq))] gap-[var(--gap)] pr-1 text-xs leading-none text-muted" aria-hidden>
            <span />{["Mon", "", "Wed", "", "Fri", "", ""].map((l, i) => <span key={i} className="flex items-center">{l}</span>)}
          </div>
          <div>
            <div className="flex gap-[var(--gap)] text-xs leading-4 text-muted" aria-hidden>{months.map((m, i) => <span key={i} className="w-[var(--sq)] shrink-0 overflow-visible whitespace-nowrap">{m}</span>)}</div>
            <div ref={grid} className="mt-0 flex gap-[var(--gap)]" role="group" aria-label="Days you read. Use the arrow keys to move between days." onKeyDown={move}>
              {data.cols.map((col, w) => (
                <div key={w} className="grid grid-rows-7 gap-[var(--gap)]">
                  {col.map((c) => c.future ? <span key={c.k} className="h-[var(--sq)] w-[var(--sq)]" /> : (
                    <button key={c.k} data-day={c.k} tabIndex={c.k === focusKey ? 0 : -1} className={`h-[var(--sq)] w-[var(--sq)] rounded-[3px] ${LEVELS[c.level]} ${c.streak ? "outline outline-1 outline-offset-1 outline-ink" : ""} ${sel === c.k ? "ring-2 ring-ink" : ""}`}
                      title={`${c.dt.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}: ${c.v ? `${fmt(c.v)}${metric !== "seconds" ? ` ${unitName}` : ""}` : "no reading"}`}
                      aria-label={`${c.dt.toDateString()}: ${c.v ? `${fmt(c.v)}${metric !== "seconds" ? ` ${unitName}` : ""}` : "no reading"}${c.streak ? ", in your current streak" : ""}`}
                      onFocus={() => setFocusKey(c.k)} onClick={() => { setFocusKey(c.k); setSel(sel === c.k ? null : c.k); }} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span aria-live="polite">{picked ? <><strong className="text-ink">{picked.dt.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</strong>: {picked.v ? `${fmt(picked.v)}${metric !== "seconds" ? ` ${unitName}` : ""}` : "no reading"}</> : "Tap or choose a day for the details."}</span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1" aria-hidden>
          <span className="flex items-center gap-1">Less {LEVELS.map((l) => <span key={l} className={`h-3 w-3 rounded-[3px] ${l}`} />)} More</span>
          <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-[3px] bg-accent outline outline-1 outline-offset-1 outline-ink" /> Current streak</span>
        </span>
      </div>
    </section>
  );
}
