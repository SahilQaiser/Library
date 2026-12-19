import { useEffect, useState } from "react";
import { api } from "./api";

// Experimental research: what a person searches for inside books is saved only when an admin has turned that on for them.
let status: Promise<boolean> | null = null;
/** Is saving this person's in-book searches on right now? Asked once, then remembered until they sign out or reload. */
export const searchLoggingOn = (): Promise<boolean> =>
  (status ??= api<{ searchLogging: boolean }>("/api/research/status").then((r) => r.searchLogging).catch(() => { status = null; return false; }));
export const forgetResearchStatus = () => { status = null; };

export function useSearchLogging(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => { let dead = false; void searchLoggingOn().then((v) => { if (!dead) setOn(v); }); return () => { dead = true; }; }, []);
  return on;
}

/** Send one finished search. Fire and forget: it never gets in the way of reading. */
export function logBookSearch(bookId: string, query: string, hits: number): void {
  void searchLoggingOn().then((on) => { if (on) void api("/api/research/search", { method: "POST", json: { bookId, query, hits } }).catch(() => {}); });
}
