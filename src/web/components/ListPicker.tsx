import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useFocusTrap } from "../lib/useFocusTrap";

export interface ListInfo { id: string; name: string; count: number; has: boolean; isPublic?: boolean; people?: number; by?: string; audience?: "private" | "public" | "premium" }

/** "Add to list" dropdown: tick the lists a book belongs to, or create a new one inline. */
export default function ListPicker({ bookId, bundleRef, title, compact = false }: { bookId?: string; bundleRef?: string; title?: string; compact?: boolean }) {
  // what is being added: a single book, or a whole bundle / series
  const target = bookId ? `book:${bookId}` : `bundle:${bundleRef}`;
  const query = bookId ? `bookId=${bookId}` : `bundleRef=${encodeURIComponent(bundleRef ?? "")}`;
  const itemUrl = (listId: string) => (bookId ? `/api/lists/${listId}/books/${bookId}` : `/api/lists/${listId}/bundles?ref=${encodeURIComponent(bundleRef ?? "")}`);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const btn = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<CSSProperties>({});
  // phones: a bottom sheet (stays put when the keyboard opens). larger screens: a popup anchored to the button.
  const [sheet, setSheet] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const key = ["lists", "for", target];
  const { data } = useQuery({ queryKey: key, queryFn: () => api<{ lists: ListInfo[] }>(`/api/lists?${query}&withShared=1`), enabled: open });
  const refresh = () => qc.invalidateQueries({ queryKey: ["lists"] });

  const toggle = useMutation({
    mutationFn: (l: ListInfo) => api(itemUrl(l.id), { method: l.has ? "DELETE" : "PUT" }),
    onSuccess: () => { refresh(); qc.invalidateQueries({ queryKey: ["listBooks"] }); },
    onError: (e: any) => setError(e.message),
  });
  const create = useMutation({
    mutationFn: async () => {
      const { id } = await api<{ id: string }>("/api/lists", { method: "POST", json: { name } });
      await api(itemUrl(id), { method: "PUT" });
    },
    onSuccess: () => { setName(""); setError(""); refresh(); qc.invalidateQueries({ queryKey: ["listBooks"] }); },
    onError: (e: any) => setError(e.message),
  });

  const toggleFull = () => { setSheet(window.matchMedia("(max-width: 639px)").matches); setOpen((v) => !v); };
  const openCompact = () => {
    const narrow = window.matchMedia("(max-width: 639px)").matches;
    setSheet(narrow);
    const r = btn.current?.getBoundingClientRect();
    if (r && !narrow) {
      const W = 288, H = 340, gap = 6;
      const left = Math.min(Math.max(r.left, 8), window.innerWidth - W - 8);
      const below = window.innerHeight - r.bottom;
      // open under the button; flip above it when there isn't room
      setPos(below >= H || below >= r.top
        ? { left, top: r.bottom + gap, maxHeight: Math.max(below - gap - 8, 200) }
        : { left, bottom: window.innerHeight - r.top + gap, maxHeight: Math.max(r.top - gap - 8, 200) });
    }
    setOpen(true);
  };

  // a popup anchored to a card must not drift away from it
  useEffect(() => {
    if (!open || !compact || sheet) return; // a bottom sheet is not tied to the card, and the keyboard resizes the page
    // scrolling the page moves the card out from under the popup, so close it - but not when the user is
    // just scrolling the popup's own list
    const close = (e?: Event) => { if (e?.type === "scroll" && panelRef.current?.contains(e.target as Node)) return; setOpen(false); };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => { window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
  }, [open, compact, sheet]);

  useFocusTrap(panelRef, open);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);

  const inCount = data?.lists.filter((l) => l.has).length ?? 0;
  // compact (book grid): a centred popup so it never gets clipped by a card; full (book page): a dropdown
  const sheetMode = sheet; // phones get a bottom sheet for both the card button and the book-page dropdown
  const panelClass = sheetMode
    ? "fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col overflow-hidden rounded-t-2xl border-t border-line bg-surface px-5 pt-4 shadow-2xl"
    : compact
    ? "fixed z-50 flex w-72 flex-col overflow-hidden rounded-xl border border-line bg-surface p-3 shadow-2xl"
    : "absolute left-0 top-full z-20 mt-2 w-72 max-w-[85vw] rounded-xl border border-line bg-surface p-2 shadow-xl";
  return (
    <div className={compact ? "" : "relative"}>
      {compact ? (
        <button ref={btn} className="flex h-10 w-10 items-center justify-center rounded-full bg-black/80 text-xl leading-none text-white shadow hover:bg-sky-600 sm:h-8 sm:w-8 sm:text-lg"
          aria-label="Add to list" title="Add to list" onClick={openCompact}>＋</button>
      ) : (
        <button className="btn-ghost" onClick={toggleFull} aria-expanded={open}>
          {inCount ? `In ${inCount} list${inCount > 1 ? "s" : ""}` : "Add to list"} ▾
        </button>
      )}
      {open && (
        <>
          <div className={`fixed inset-0 ${compact || sheetMode ? "z-40" : "z-10"} ${sheetMode ? "bg-black/40" : ""}`} onClick={() => setOpen(false)} />
          <div ref={panelRef} role="dialog" aria-modal="true" aria-label="Add to list" className={panelClass} style={sheetMode ? { paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" } : compact ? pos : undefined}>
            {(compact || sheetMode) && (
              <div className="mb-2 flex items-start justify-between gap-2 px-1">
                <div className="min-w-0"><div className="text-xs text-muted">Add to list</div><div className="truncate text-sm font-medium">{title}</div></div>
                <button className="tap rounded px-3 py-1 text-lg text-muted hover:text-ink sm:px-2 sm:text-base" onClick={() => setOpen(false)} aria-label="Close">✕</button>
              </div>
            )}
            <div className={sheetMode ? "max-h-[40dvh] overflow-y-auto" : "max-h-60 overflow-y-auto"}>
              {data?.lists.length === 0 && <p className="px-2 py-2 text-sm text-muted">No lists yet. Create your first below.</p>}
              {data?.lists.map((l) => (
                <label key={l.id} className={`flex cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-sunken ${sheetMode ? "py-3.5" : "py-2"}`}>
                  <input type="checkbox" className={`accent-sky-500 ${sheetMode ? "h-5 w-5" : "h-4 w-4"}`} checked={l.has} disabled={toggle.isPending} onChange={() => toggle.mutate(l)} />
                  <span className={`min-w-0 flex-1 truncate ${sheetMode ? "text-base" : "text-sm"}`}>{l.name}{l.by && <span className="text-xs text-muted"> · 👥 {l.by}</span>}</span>
                  <span className="text-xs text-muted">{l.count}</span>
                </label>
              ))}
            </div>
            <form className="mt-2 flex gap-2 border-t border-line pt-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate(); }}>
              <input className={`input ${sheetMode ? "!py-2.5 text-base" : "!py-1.5 text-sm"}`} placeholder="New list…" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
              <button className={`btn ${sheetMode ? "!px-5 !py-2.5 text-base" : "!px-3 !py-1.5 text-sm"}`} disabled={!name.trim() || create.isPending}>Add</button>
            </form>
            {error && <p className="px-2 pt-2 text-xs text-red-700 dark:text-red-400">{error}</p>}
          </div>
        </>
      )}
    </div>
  );
}
