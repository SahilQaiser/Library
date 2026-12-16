import { bestStreak, type Stats } from "./useStats";

export interface Achievement {
  id: string; title: string; hint: (target: number) => string; icon: string;
  tiers: number[]; value: number; format?: (n: number) => string;
  earned: number; next: number | null; // tiers reached, and the next target
}

const hours = (sec: number) => sec / 3600;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Badges worked out from your own numbers (nothing is stored). Each has tiers; you earn them as the value grows. */
export function achievements(s: Stats, challenges = 0): Achievement[] {
  const defs: Omit<Achievement, "earned" | "next">[] = [
    { id: "finished", title: "Bookworm", icon: "📚", tiers: [1, 5, 10, 25, 50, 100], value: s.finished.total, hint: (n) => `Finish ${plural(n, "book")}` },
    { id: "hours", title: "Time well spent", icon: "⏳", tiers: [1, 10, 50, 100, 250], value: hours(s.totalSeconds), format: (n) => `${Math.floor(n)} h`, hint: (n) => `Read for ${plural(n, "hour")}` },
    { id: "streak", title: "On a roll", icon: "🔥", tiers: [3, 7, 30, 100], value: bestStreak(s.days), hint: (n) => `Read ${n} days in a row` },
    { id: "days", title: "Regular", icon: "📅", tiers: [7, 30, 100, 365], value: s.activeDays, hint: (n) => `Read on ${plural(n, "day")}` },
    { id: "highlights", title: "Marked passages", icon: "🖍", tiers: [1, 25, 100, 500], value: s.made.highlights, hint: (n) => `Make ${plural(n, "highlight")}` },
    { id: "notes", title: "Thoughtful", icon: "📝", tiers: [1, 10, 50], value: s.made.notes, hint: (n) => `Write ${plural(n, "note")}` },
    { id: "journal", title: "Diarist", icon: "📓", tiers: [1, 10, 50], value: s.made.journal, hint: (n) => `Write ${plural(n, "journal entry", "journal entries")}` },
    { id: "smart", title: "Curator", icon: "🗂", tiers: [1, 3, 10], value: s.made.smart, hint: (n) => `Save ${plural(n, "smart collection")}` },
    { id: "challenges", title: "Challenger", icon: "🏆", tiers: [1, 3, 6, 12], value: challenges, hint: (n) => `Complete ${plural(n, "monthly challenge")}` },
    { id: "series", title: "Completionist", icon: "🧩", tiers: [1, 3, 10], value: s.made.seriesDone, hint: (n) => `Finish ${plural(n, "complete series", "complete series")} (every volume, none missing)` },
    { id: "ratings", title: "Critic", icon: "⭐", tiers: [1, 10, 50], value: s.made.ratings, hint: (n) => `Rate ${plural(n, "book")}` },
  ];
  return defs.map((d) => {
    const earned = d.tiers.filter((t) => d.value >= t).length;
    return { ...d, earned, next: d.tiers[earned] ?? null };
  });
}

export const totalTiers = (list: Achievement[]) => list.reduce((a, x) => a + x.tiers.length, 0);
export const earnedTiers = (list: Achievement[]) => list.reduce((a, x) => a + x.earned, 0);
