import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, putBlob, type Book } from "../lib/api";
import { askConfirm } from "../lib/dialog";
import { detectFormat, sha256 } from "../lib/extract";
import { fmtBytes } from "../pages/Storage";

const MAX = 100 * 1024 * 1024;

/** Swap a book's file for a better version. Everything else about the book (details, cover, categories, ratings) stays. */
export default function ReplaceFile({ book }: { book: Book }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (file: File) => {
    setMsg(null);
    const format = detectFormat(file.name);
    if (!format) return setMsg({ ok: false, text: "Choose an EPUB, MOBI, AZW3 or PDF file." });
    if (file.size > MAX) return setMsg({ ok: false, text: "That file is larger than 100 MB." });
    const changes = format !== book.format;
    const ok = await askConfirm(
      `Replace the file of “${book.title}” with ${file.name} (${fmtBytes(file.size)})?\n\nThe title, cover, categories, ratings and everything else stay. The old file is deleted.\n\n` +
      (changes
        ? `It changes from ${book.format.toUpperCase()} to ${format.toUpperCase()}, so everyone’s reading place, highlights, bookmarks and place marker in this book are cleared: they can’t carry over.`
        : "People keep their reading place, highlights and bookmarks, but those can sit slightly off if the new file is laid out differently."),
      { confirmLabel: "Replace file", danger: changes });
    if (!ok) return;
    setBusy(true); setPct(0);
    try {
      const sha = await sha256(file);
      await api(`/api/books/${book.id}/replace`, { method: "POST", json: { sha256: sha, format, sizeBytes: file.size } });
      try {
        await putBlob(`/api/books/${book.id}/replace/file`, file, setPct);
        await api(`/api/books/${book.id}/replace/commit`, { method: "POST" });
      } catch (e) { await api(`/api/books/${book.id}/replace`, { method: "DELETE" }).catch(() => {}); throw e; }
      for (const k of ["book", "books", "progress", "bookmarks", "highlights", "quota", "duplicates", "storage"]) void qc.invalidateQueries({ queryKey: [k] });
      setMsg({ ok: true, text: "File replaced. The book now uses the new file." });
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Couldn’t replace the file." }); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-1.5 text-sm">
      <span className="text-muted">File</span>
      <div className="flex flex-wrap items-center gap-2">
        <label className={`btn-ghost cursor-pointer !py-1.5 ${busy ? "pointer-events-none opacity-50" : ""}`}>
          {busy ? (pct > 0 && pct < 1 ? `Uploading ${Math.round(pct * 100)}%` : "Working…") : "Replace file…"}
          <input type="file" accept=".epub,.mobi,.azw3,.pdf" className="sr-only" disabled={busy}
                 onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void run(f); }} />
        </label>
        <span className="text-xs text-muted">Now {book.format.toUpperCase()} · {fmtBytes(book.sizeBytes)}. Upload a better or corrected version; the details stay as they are.</span>
      </div>
      {msg && <p role="status" className={`text-xs ${msg.ok ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>{msg.text}</p>}
    </div>
  );
}
