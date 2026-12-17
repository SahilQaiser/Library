import { useQueries } from "@tanstack/react-query";
import { api } from "./api";
import { MIN_ACTIVE, keyOf, useStats } from "./useStats";

export const CHALLENGES = [
  { id: "days", title: "Read on 12 different days", target: 12, unit: "days" },
  { id: "hours", title: "Read for 8 hours", target: 8 * 3600, unit: "time" },
  { id: "book", title: "Finish a book", target: 1, unit: "books" },
] as const;

/** One of a few challenges, picked by the month (nothing is stored; progress comes from your reading). */
export const challengeFor = (year: number, month: number) => CHALLENGES[(year * 12 + month) % CHALLENGES.length]!;

export interface MonthResult { key: string; current: boolean; month: string; title: string; done: boolean; text: string }

/**
 * How each month's challenge went: this month and the `back` months before it, newest first.
 * Worked out from reading time (about a year back) and finished books, so nothing is stored.
 */
export function useChallengeMonths(back: number): { rows: MonthResult[] | null; hasReading: boolean; failed: boolean } {
  const stats = useStats();
  const now = new Date();
  const months = Array.from({ length: back + 1 }, (_, i) => {
    const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return { start, end: new Date(start.getFullYear(), start.getMonth() + 1, 1), c: challengeFor(start.getFullYear(), start.getMonth()), current: i === 0 };
  });
  const years = [...new Set(months.filter((m) => m.c.id === "book").map((m) => m.start.getFullYear()))];
  const finished = useQueries({ queries: years.map((y) => ({ queryKey: ["year", y], queryFn: () => api<{ finished: { at: number }[] }>(`/api/stats/year?year=${y}`) })) });
  if (stats.isLoading || stats.isError || !stats.data || finished.some((f) => f.isLoading || f.isError)) return { rows: null, hasReading: false, failed: stats.isError || finished.some((f) => f.isError) }; // quiet rather than half a history
  const finishedAt = finished.flatMap((f) => f.data?.finished.map((x) => x.at * 1000) ?? []);
  const rows = months.map(({ start, end, c, current }) => {
    const a = keyOf(start), b = keyOf(end);
    const days = stats.data!.days.filter((d) => d.day >= a && d.day < b);
    const value = c.id === "days" ? days.filter((d) => d.seconds >= MIN_ACTIVE).length
      : c.id === "hours" ? days.reduce((x, d) => x + d.seconds, 0)
      : finishedAt.filter((t) => t >= start.getTime() && t < end.getTime()).length;
    const text = c.unit === "time" ? `${Math.floor(value / 3600)} of ${c.target / 3600} h` : `${value} of ${c.target} ${c.unit}`;
    return { key: a, current, month: start.toLocaleDateString(undefined, { month: "long" }), title: c.title, done: value >= c.target, text };
  });
  return { rows, hasReading: stats.data.days.length > 0 || finishedAt.length > 0, failed: false };
}
