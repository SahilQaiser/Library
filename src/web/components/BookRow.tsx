import { Link } from "react-router-dom";
import { StatusIcon } from "./StatusIcon";
import type { Book } from "../lib/api";
import Cover from "./Cover";
import ListPicker from "./ListPicker";
import { langCode, langName } from "../lib/language";

/** Compact table-style row for the "list" view. */
export default function BookRow({ book, pick }: { book: Book; pick?: { on: boolean; toggle: () => void } }) {
  const lang = langCode(book.language);
  const pct = book.percent !== undefined ? Math.round(book.percent * 100) : null;
  return (
    <div className={`flex items-center gap-4 border-b border-line px-4 py-4 last:border-0 hover:bg-sunken/60 sm:gap-3 sm:px-3 sm:py-3 ${pick?.on ? "bg-accent/10" : ""}`}
         onClickCapture={pick ? (e) => { e.preventDefault(); e.stopPropagation(); pick.toggle(); } : undefined}>
      {pick && <input type="checkbox" className="h-5 w-5 shrink-0 accent-[var(--c-accent)]" checked={pick.on} readOnly aria-label={`Select ${book.title}`} />}
      <Link to={`/book/${book.id}`} className="w-12 shrink-0"><Cover book={book} className="!shadow-sm" /></Link>
      <div className="min-w-0 flex-1">
        <Link to={`/book/${book.id}`} dir="auto" className="line-clamp-2 font-semibold leading-snug text-link hover:underline">{book.title}{book.visibility && book.visibility !== "public" && <span className="ml-1.5 text-xs text-muted" title={book.visibility === "premium" ? "Premium members only" : "Restricted"}><StatusIcon kind={book.visibility === "premium" ? "premium" : "private"} /></span>}</Link>
        <div className="line-clamp-1 text-sm text-muted">{book.authors.join(", ") || "Unknown author"}{book.series ? ` · ${book.series}` : ""}</div>
        <div className="mt-0.5 text-xs uppercase text-muted sm:hidden">{book.format}{lang ? ` · ${lang}` : ""}{pct !== null ? ` · ${pct}%` : ""}</div>
      </div>
      <div className="relative hidden w-24 text-xs uppercase text-muted sm:block" title={lang ? langName(lang) : undefined}>{book.format}{lang ? ` · ${lang}` : ""}{lang && <span className="sr-only">, language {langName(lang)}</span>}</div>
      <div className="hidden w-28 sm:block">
        {pct !== null ? (
          <div className="flex items-center gap-2">
            <div className="h-1 flex-1 overflow-hidden rounded bg-line"><div className="h-1 bg-accent" style={{ width: `${pct}%` }} /></div>
            <span className="text-xs tabular-nums text-muted">{pct}%</span>
          </div>
        ) : <span className="text-xs text-muted">—</span>}
      </div>
      <div className="hidden w-28 text-sm text-muted md:block">{new Date(book.addedAt * 1000).toLocaleDateString()}</div>
      <ListPicker bookId={book.id} title={book.title} compact />
    </div>
  );
}
