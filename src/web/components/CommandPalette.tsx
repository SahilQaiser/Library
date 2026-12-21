import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, type Book } from "../lib/api";
import { useAuth } from "../lib/auth";
import { currentStreak, useStats } from "../lib/useStats";
import { useChallengeMonths } from "../lib/challenges";
import type { ListInfo } from "./ListPicker";
import { useFocusTrap } from "../lib/useFocusTrap";

interface Result { key: string; group: string; label: string; sub?: string; to: string; dir?: boolean }
interface Entry { id: string; bookId: string; body: string; bookTitle: string }
interface Note { id: string; bookId: string; text: string | null; note: string | null; bookTitle: string }

const PAGES: { label: string; to: string; admin?: boolean; uploader?: boolean }[] = [
  { label: "Home", to: "/" }, { label: "All books", to: "/books" }, { label: "Authors", to: "/authors" }, { label: "Currently reading", to: "/books?status=reading" }, { label: "Want to read", to: "/books?status=want" },
  { label: "Reading stats", to: "/stats" }, { label: "Achievements", to: "/achievements" }, { label: "Year in reading", to: "/year" }, { label: "Notes & highlights", to: "/notes" },
  { label: "Saved for offline", to: "/offline" }, { label: "Request a book", to: "/requests" }, { label: "Settings", to: "/settings" }, { label: "Devices & sessions", to: "/sessions" },
  { label: "Upload books", to: "/upload", uploader: true },
  { label: "Manage users", to: "/admin/users", admin: true }, { label: "Members: how people use the app", to: "/admin/members", admin: true }, { label: "Approvals", to: "/admin/approvals", admin: true }, { label: "Library health", to: "/admin/health", admin: true }, { label: "Storage", to: "/admin/storage", admin: true },
];

/** Ctrl/⌘ + K: jump to a book, list, highlight or page from anywhere. */
export default function CommandPalette({ onClose, initial = "" }: { onClose: () => void; initial?: string }) {
  const nav = useNavigate();
  const { user } = useAuth();
  const [text, setText] = useState(initial);
  const [term, setTerm] = useState(initial.trim());
  const [at, setAt] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => { const h = window.setTimeout(() => setTerm(text.trim()), 200); return () => clearTimeout(h); }, [text]);
  useEffect(() => setAt(0), [term]);

  const found = useQuery({
    queryKey: ["palette", "books", term], enabled: term.length > 1, staleTime: 300_000,
    queryFn: () => api<{ books: Book[] }>(`/api/books?q=${encodeURIComponent(term)}&limit=6&sort=title`),
  });
  const notes = useQuery({
    queryKey: ["palette", "notes", term], enabled: term.length > 2, staleTime: 300_000,
    queryFn: () => api<{ highlights: Note[] }>(`/api/highlights/all?q=${encodeURIComponent(term)}`),
  });
  const journal = useQuery({
    queryKey: ["palette", "journal", term], enabled: term.length > 2, staleTime: 300_000,
    queryFn: () => api<{ entries: Entry[] }>(`/api/journal/all?q=${encodeURIComponent(term)}`),
  });
  const stats = useStats(); // for the streak line
  const challenge = useChallengeMonths(0).rows?.[0]; // this month's challenge
  const lists = useQuery({ queryKey: ["lists", "all"], queryFn: () => api<{ lists: ListInfo[] }>("/api/lists") });

  const results = useMemo<Result[]>(() => {
    const needle = term.toLowerCase(), out: Result[] = [];
    if (challenge && (!needle || ["challenge", "monthly", "month", "goal", challenge.month.toLowerCase()].some((w) => w.startsWith(needle) || needle.startsWith(w)))) {
      out.push({ key: "challenge", group: "Monthly challenge", label: `${challenge.month}: ${challenge.title}`, sub: challenge.done ? "Completed 🎉" : challenge.text, to: "/" });
    }
    if (stats.data && (!needle || ["streak", "reading", "stats", "calendar", "today"].some((w) => w.startsWith(needle) || needle.startsWith(w)))) {
      const { streak, readToday, secondsToday } = currentStreak(stats.data.days);
      out.push({ key: "streak", group: "Reading streak", label: `${streak}-day reading streak${streak > 0 && !readToday ? " (read today to keep it)" : ""}`, sub: `${Math.floor(secondsToday / 60)} min read today · see your reading calendar`, to: "/stats" });
    }
    const pages = PAGES.filter((p) => (!p.admin || user?.role === "admin") && (!p.uploader || user?.canUpload) && (!needle || p.label.toLowerCase().includes(needle)));
    if (needle) {
      for (const b of found.data?.books ?? []) out.push({ key: `b${b.id}`, group: "Books", label: b.title, sub: b.authors.join(", ") || undefined, to: `/book/${b.id}`, dir: true });
      for (const l of (lists.data?.lists ?? []).filter((l) => l.name.toLowerCase().includes(needle)).slice(0, 4)) out.push({ key: `l${l.id}`, group: "Lists", label: l.name, sub: `${l.count} ${l.count === 1 ? "book" : "books"}`, to: `/books?list=${l.id}`, dir: true });
      for (const h of (notes.data?.highlights ?? []).slice(0, 4)) out.push({ key: `h${h.id}`, group: "Highlights & notes", label: (h.note || h.text || "").slice(0, 140), sub: h.bookTitle, to: `/read/${h.bookId}?hl=${h.id}`, dir: true });
      for (const j of (journal.data?.entries ?? []).slice(0, 4)) out.push({ key: `j${j.id}`, group: "Reading journal", label: j.body.replace(/\s+/g, " ").slice(0, 140), sub: j.bookTitle, to: `/book/${j.bookId}`, dir: true });
    }
    for (const p of pages.slice(0, needle ? 4 : 8)) out.push({ key: `p${p.to}`, group: "Go to", label: p.label, to: p.to });
    if (needle) out.push({ key: "all", group: "Search", label: `Search all books for “${term}”`, to: `/books?q=${encodeURIComponent(term)}` });
    return out;
  }, [term, found.data, notes.data, journal.data, lists.data, stats.data, challenge, user]);

  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box, true, "input");
  const go = (r: Result | undefined) => { if (!r) return; onClose(); nav(r.to); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(i + 1, results.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); go(results[at]); }
    else if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [at]);
  const busy = term.length > 0 && (found.isFetching || notes.isFetching || journal.isFetching);

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/40 p-3 pt-[8vh] sm:pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} role="dialog" aria-modal="true" aria-label="Search" className="flex max-h-[75dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <span className="text-muted" aria-hidden>⌕</span>
          <input autoFocus className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted" dir="auto" placeholder="Search books, lists, highlights, journal, pages…" value={text}
            onChange={(e) => setText(e.target.value)} onKeyDown={onKey} role="combobox" aria-expanded aria-controls="palette-results" aria-activedescendant={results[at] ? `pal-${results[at]!.key}` : undefined} aria-label="Search" />
          {busy && <span className="text-xs text-muted">…</span>}
          <kbd className="hidden rounded border border-line px-1.5 py-0.5 text-xs text-muted sm:inline">Esc</kbd>
        </div>
        <ul id="palette-results" ref={listRef} role="listbox" className="min-h-0 flex-1 overflow-y-auto py-1">
          {results.map((r, i) => (
            <li key={r.key} role="presentation">
              {(i === 0 || results[i - 1]!.group !== r.group) && <div className="px-4 pb-1 pt-3 text-xs font-bold uppercase tracking-wider text-muted">{r.group}</div>}
              <button id={`pal-${r.key}`} role="option" aria-selected={i === at} className={`flex w-full flex-col px-4 py-2 text-left ${i === at ? "bg-sunken" : ""}`} onMouseEnter={() => setAt(i)} onClick={() => go(r)}>
                <span className="truncate text-sm font-medium" dir="auto">{r.label}</span>
                {r.sub && <span className="truncate text-xs text-muted" dir="auto">{r.sub}</span>}
              </button>
            </li>
          ))}
          {term && !busy && !found.isError && !found.data?.books.length && !notes.data?.highlights.length && !journal.data?.entries.length && results.length <= 1 && <li className="px-4 py-3 text-sm text-muted">No matches yet. Press Enter to search all books.</li>}
          {found.isError && <li role="alert" className="px-4 py-3 text-sm text-muted">Couldn’t search just now. Check your connection.</li>}
        </ul>
        <div className="hidden items-center gap-4 border-t border-line px-4 py-2 text-xs text-muted sm:flex"><span>↑↓ to move</span><span>Enter to open</span><span>Esc to close</span></div>
      </div>
    </div>
  );
}
