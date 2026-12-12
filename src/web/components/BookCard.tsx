import { Link } from "react-router-dom";
import type { Book } from "../lib/api";
import Cover from "./Cover";
import { useSavedBooks } from "../lib/offline";
import ListPicker from "./ListPicker";

export default function BookCard({ book }: { book: Book }) {
  const saved = useSavedBooks().ids.has(book.id);
  const pct = book.percent !== undefined ? Math.round(book.percent * 100) : null;
  return (
    <div className="group">
      <div className="relative">
        <Link to={`/book/${book.id}`} className="block" tabIndex={-1} aria-hidden>
          <Cover book={book} className="transition group-hover:-translate-y-0.5 group-hover:shadow-xl" />
          {book.visibility && book.visibility !== "public" && (
            <span className="absolute right-1.5 top-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[11px]" title={book.visibility === "premium" ? "Premium members only" : "Restricted"}>{book.visibility === "premium" ? "⭐" : "🔒"}</span>
          )}
          {saved && <span className="absolute left-1.5 top-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[11px] text-white" title="Saved for offline reading">⤓</span>}
          <span className="absolute bottom-1.5 right-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-white">{book.format}</span>
        </Link>
        <div className="absolute bottom-1.5 left-1.5 z-10"><ListPicker bookId={book.id} title={book.title} compact /></div>
      </div>
      <Link to={`/book/${book.id}`} className="block">
        <div className="mt-3 line-clamp-2 text-[15px] font-semibold leading-snug text-ink group-hover:text-link sm:mt-2.5 sm:text-sm">{book.title}</div>
        <div className="line-clamp-1 text-xs text-muted">{book.authors.join(", ") || "Unknown author"}</div>
        {pct !== null && (
          <div className="mt-1.5 flex items-center gap-2">
            <div className="h-1 flex-1 overflow-hidden rounded bg-line"><div className="h-1 bg-accent" style={{ width: `${pct}%` }} /></div>
            <span className="text-[11px] tabular-nums text-muted">{pct}%</span>
          </div>
        )}
      </Link>
    </div>
  );
}
