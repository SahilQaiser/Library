import { useState } from "react";
import type { Book } from "../lib/api";
import { offlineSupported, removeBook, saveBook, useSavedBooks } from "../lib/offline";

/** Save a book on this device so it can be read without a network. */
export default function OfflineButton({ book }: { book: Book }) {
  const saved = useSavedBooks();
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [err, setErr] = useState("");
  const [said, setSaid] = useState(""); // announced to screen readers
  if (!offlineSupported()) return null;
  const isSaved = saved.ids.has(book.id);
  const size = book.sizeBytes >= 1048576 ? `${(book.sizeBytes / 1048576).toFixed(book.sizeBytes < 10485760 ? 1 : 0)} MB` : `${Math.max(1, Math.round(book.sizeBytes / 1024))} KB`;

  async function save() {
    setBusy(true); setErr(""); setPct(0);
    try { await saveBook(book, setPct); await saved.refresh(); setSaid("Saved for offline reading"); }
    catch (e: any) { setErr(e.message || "Couldn't save the book"); }
    finally { setBusy(false); }
  }
  async function remove() { await removeBook(book.id); await saved.refresh(); setSaid("Removed from offline"); }

  return (
    <div>
      {isSaved ? (
        <div className="flex items-center justify-between gap-2 rounded-md border border-accent bg-accent/10 px-3 py-2.5 text-sm sm:py-2">
          <span className="font-medium text-accent">✓ Saved for offline</span>
          <button className="text-muted hover:underline" onClick={() => void remove()}>Remove</button>
        </div>
      ) : (
        <button className="relative w-full overflow-hidden rounded-md border border-line bg-surface px-3 py-3 font-medium transition hover:bg-sunken disabled:opacity-80 sm:py-2" disabled={busy} onClick={() => void save()}>
          {busy && <span className="absolute inset-y-0 left-0 bg-accent/20" style={{ width: `${pct * 100}%` }} />}
          <span className="relative">{busy ? `Saving… ${Math.round(pct * 100)}%` : `⤓ Save for offline · ${size}`}</span>
        </button>
      )}
      <p role="status" className="sr-only">{said}</p>
      {err && <p role="alert" className="mt-1 text-sm text-red-700 dark:text-red-400">{err}</p>}
    </div>
  );
}
