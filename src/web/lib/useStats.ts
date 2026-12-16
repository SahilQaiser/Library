import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { flushReadingTime } from "./readingTime";

export interface Stats {
  days: { day: string; seconds: number; words: number }[];
  totalSeconds: number; activeDays: number;
  finished: { total: number; thisYear: number };
  made: { highlights: number; notes: number; ratings: number; journal: number; smart: number; seriesDone: number };
  books: { id: string; authors: string[]; seconds: number }[];
}

export const MIN_ACTIVE = 60; // seconds of reading that make a day count towards a streak
const pad = (n: number) => String(n).padStart(2, "0");
export const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

/** Same key and request as the Stats page, so every page that needs your numbers shares one answer. */
export function useStats() {
  const ys = Math.floor(new Date(new Date().getFullYear(), 0, 1).getTime() / 1000);
  return useQuery({ queryKey: ["stats", ys], queryFn: async () => { await flushReadingTime(); return api<Stats>(`/api/stats?yearStart=${ys}`); } });
}

/** Days in a row you've read, counting back from today (or from yesterday, if you haven't read yet today). */
export function currentStreak(days: Stats["days"]): { streak: number; readToday: boolean; secondsToday: number } {
  const secs = new Map(days.map((d) => [d.day, d.seconds]));
  const active = (d: Date) => (secs.get(keyOf(d)) ?? 0) >= MIN_ACTIVE;
  const today = new Date(), readToday = active(today);
  let streak = 0;
  for (let d = readToday ? today : addDays(today, -1); active(d); d = addDays(d, -1)) streak++;
  return { streak, readToday, secondsToday: secs.get(keyOf(today)) ?? 0 };
}

/** Longest run of reading days in the data we have (about a year). */
export function bestStreak(days: Stats["days"]): number {
  let best = 0, run = 0, prev: Date | null = null;
  for (const k of days.filter((d) => d.seconds >= MIN_ACTIVE).map((d) => d.day).sort()) {
    const dt = new Date(`${k}T12:00:00`);
    run = prev && Math.round((dt.getTime() - prev.getTime()) / 86400000) === 1 ? run + 1 : 1;
    best = Math.max(best, run); prev = dt;
  }
  return best;
}
