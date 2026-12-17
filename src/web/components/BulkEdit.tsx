import { useEffect, useRef, useState } from "react";
import { confirmThen } from "../lib/dialog";
import { useMutation } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useFocusTrap } from "../lib/useFocusTrap";

interface Result { updated: number; skipped: number }

/** Change details on all the selected books at once. Only the fields you fill in are changed. */
export default function BulkEdit({ ids, isAdmin, onClose, onDone }: { ids: string[]; isAdmin: boolean; onClose: () => void; onDone: (r: Result) => void }) {
  const box = useRef<HTMLFormElement>(null);
  useFocusTrap(box);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const [visibility, setVisibility] = useState("");
  const [authors, setAuthors] = useState("");
  const [authorsMode, setAuthorsMode] = useState<"add" | "set">("add");
  const [seriesMode, setSeriesMode] = useState<"keep" | "set" | "clear">("keep");
  const [seriesName, setSeriesName] = useState("");
  const [number, setNumber] = useState(false);
  const [startAt, setStartAt] = useState("1");
  const [language, setLanguage] = useState("");
  const [err, setErr] = useState("");

  const names = authors.split(",").map((a) => a.trim()).filter(Boolean);
  const body = () => ({
    bookIds: ids,
    ...(visibility ? { visibility } : {}),
    ...(names.length ? { authors: { mode: authorsMode, names } } : {}),
    ...(seriesMode === "clear" ? { series: { name: null } } : seriesMode === "set" && seriesName.trim() ? { series: { name: seriesName.trim(), number, startAt: Number(startAt) || 1 } } : {}),
    ...(language.trim() ? { language: language.trim() } : {}),
  });
  const changes = [
    visibility && `who can see them → ${visibility === "public" ? "everyone" : visibility === "premium" ? "premium members" : "admins only"}`,
    names.length && `authors ${authorsMode === "add" ? "added" : "replaced"}`,
    seriesMode === "clear" ? "series removed" : seriesMode === "set" && seriesName.trim() ? `series “${seriesName.trim()}”${number ? ", numbered in order" : ""}` : "",
    language.trim() && `language “${language.trim()}”`,
  ].filter(Boolean) as string[];

  const save = useMutation({
    mutationFn: () => api<Result>("/api/books/bulk-edit", { method: "POST", json: body() }),
    onSuccess: onDone,
    onError: (e: Error) => setErr(e.message),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!changes.length) { setErr("Fill in at least one thing to change."); return; }
    setErr("");
    confirmThen(`Change ${ids.length} book${ids.length === 1 ? "" : "s"}?\n\n• ${changes.join("\n• ")}`, () => save.mutate(), { confirmLabel: "Save changes", danger: false });
  };
  const field = "block space-y-1 text-sm";

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form ref={box} onSubmit={submit} role="dialog" aria-modal="true" aria-label="Edit selected books"
            className="max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-2xl border border-line bg-surface p-5 shadow-2xl sm:rounded-2xl" style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}>
        <div>
          <h2 className="font-serif text-lg font-bold">Edit {ids.length} book{ids.length === 1 ? "" : "s"}</h2>
          <p className="text-sm text-muted">Only what you fill in changes. Leave the rest as it is.</p>
        </div>

        {isAdmin && (
          <label className={field}><span className="text-muted">Who can see them</span>
            <select className="input" value={visibility} onChange={(e) => setVisibility(e.target.value)}>
              <option value="">Don’t change</option>
              <option value="public">Everyone</option>
              <option value="premium">Premium members</option>
              <option value="private">Admins only (removes any named people)</option>
            </select>
          </label>
        )}

        <div className={field}>
          <span className="text-muted">Authors (comma separated)</span>
          <input className="input" value={authors} onChange={(e) => setAuthors(e.target.value)} placeholder="Leave empty to keep" />
          {names.length > 0 && (
            <div className="flex gap-4 pt-1 text-sm">
              <label className="flex items-center gap-1.5"><input type="radio" name="am" checked={authorsMode === "add"} onChange={() => setAuthorsMode("add")} />Add to the existing authors</label>
              <label className="flex items-center gap-1.5"><input type="radio" name="am" checked={authorsMode === "set"} onChange={() => setAuthorsMode("set")} />Replace them</label>
            </div>
          )}
        </div>

        <div className={field}>
          <span className="text-muted">Series</span>
          <select className="input" value={seriesMode} onChange={(e) => setSeriesMode(e.target.value as typeof seriesMode)}>
            <option value="keep">Don’t change</option>
            <option value="set">Put them in a series…</option>
            <option value="clear">Take them out of any series</option>
          </select>
          {seriesMode === "set" && (
            <div className="space-y-2 pt-1">
              <input className="input" value={seriesName} onChange={(e) => setSeriesName(e.target.value)} placeholder="Series name" maxLength={300} autoFocus />
              <label className="flex items-center gap-2"><input type="checkbox" checked={number} onChange={(e) => setNumber(e.target.checked)} />Number the volumes in the order shown on screen</label>
              {number && <label className="flex items-center gap-2">Start at <input className="input !w-20 !py-1" type="number" step="any" value={startAt} onChange={(e) => setStartAt(e.target.value)} /></label>}
              {number && <p className="text-xs text-muted">Sort the list the way the volumes should run (for example by title) before you select them.</p>}
            </div>
          )}
        </div>

        <label className={field}><span className="text-muted">Language</span>
          <input className="input" value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="Leave empty to keep (for example Urdu)" maxLength={20} />
        </label>

        {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
        <div className="flex gap-2">
          <button className="btn" disabled={save.isPending}>{save.isPending ? "Saving…" : "Apply to all"}</button>
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
