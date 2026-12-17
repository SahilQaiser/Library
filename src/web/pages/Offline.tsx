import { Link } from "react-router-dom";
import { RowsSkeleton } from "../components/Skeleton";
import { useQueries, useQuery } from "@tanstack/react-query";
import { api, type Book } from "../lib/api";
import Cover from "../components/Cover";
import { removeBook, useOnline, useSavedBooks } from "../lib/offline";
import { langCode } from "../lib/language";

const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(n >= 10485760 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Books saved on this device, readable without a network. */
export default function Offline() {
  const online = useOnline();
  const saved = useSavedBooks();
  const ids = [...saved.ids];
  const books = useQueries({
    queries: ids.map((id) => ({ queryKey: ["book", id], queryFn: () => api<{ book: Book }>(`/api/books/${id}`), networkMode: "always" as const })),
  });
  const usage = useQuery({
    queryKey: ["storage-estimate", ids.length],
    queryFn: async () => { const e = await navigator.storage?.estimate?.(); return e ? { used: e.usage ?? 0, quota: e.quota ?? 0 } : null; },
    networkMode: "always",
  });
  const rows = books.map((q, i) => ({ id: ids[i]!, book: q.data?.book })).sort((a, b) => (a.book?.title ?? "").localeCompare(b.book?.title ?? ""));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Saved for offline</h1>
        <p className="mt-1 max-w-prose text-sm text-muted">These books are stored on this device and open without a network. Your reading position is kept here and sent to the library when you are back online.</p>
        {!online && <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">You’re offline. Everything below still works.</p>}
        {usage.data && <p className="mt-1 text-xs text-muted">This site uses {size(usage.data.used)} of the {size(usage.data.quota)} your browser allows.</p>}
      </div>
      {saved.loading ? <RowsSkeleton cover /> : rows.length === 0 ? (
        <p className="text-muted">Nothing saved yet. Open a book and tap “Save for offline”.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
          {rows.map(({ id, book }) => (
            <li key={id} className="flex items-center gap-3 p-3">
              <div className="w-12 shrink-0">{book ? <Cover book={book} /> : <div className="aspect-[2/3] rounded bg-sunken" />}</div>
              <div className="min-w-0 flex-1">
                <Link to={`/read/${id}`} className="line-clamp-2 font-medium hover:text-link">{book?.title ?? "Saved book"}</Link>
                <div className="line-clamp-1 text-xs text-muted">{book ? `${book.authors.join(", ") || "Unknown author"} · ${book.format.toUpperCase()}${langCode(book.language) ? ` · ${langCode(book.language)!.toUpperCase()}` : ""} · ${size(book.sizeBytes)}` : id}</div>
              </div>
              <Link to={`/read/${id}`} className="btn !px-3 !py-1.5 text-sm">Read</Link>
              <button className="min-h-10 px-2 text-sm text-muted hover:underline" onClick={async () => { await removeBook(id); await saved.refresh(); }}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
