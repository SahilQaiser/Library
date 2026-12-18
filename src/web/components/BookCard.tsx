import { Link } from "react-router-dom";
import { StatusIcon } from "./StatusIcon";
import type { Book } from "../lib/api";
import Cover from "./Cover";
import { useSavedBooks } from "../lib/offline";
import ListPicker from "./ListPicker";
import { langCode, langName } from "../lib/language";

export default function BookCard({ book, pick, badge, quiet }: { book: Book; pick?: { on: boolean; toggle: () => void }; badge?: string; quiet?: boolean }) {
  const saved = useSavedBooks().ids.has(book.id);
  const lang = langCode(book.language);
  const pct = book.percent !== undefined ? Math.round(book.percent * 100) : null;
  return (
    <div className="group relative" onClickCapture={pick ? (e) => { e.preventDefault(); e.stopPropagation(); pick.toggle(); } : undefined}>
      <div className={`relative ${pick?.on ? "rounded-md ring-4 ring-accent" : ""}`}>
        {pick && <>
          <input type="checkbox" className="peer absolute left-0 top-0 z-30 h-10 w-10 cursor-pointer opacity-0" checked={pick.on} readOnly aria-label={`Select ${book.title}`} />
          <span className={`pointer-events-none absolute left-1.5 top-1.5 z-20 grid h-6 w-6 place-items-center rounded-full border-2 text-sm font-bold peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-solid peer-focus-visible:outline-link ${pick.on ? "border-accent bg-accent text-on-accent" : "border-white bg-black/60 text-transparent"}`} aria-hidden>✓</span>
        </>}
        <Link to={`/book/${book.id}`} className="block" tabIndex={-1} aria-hidden>
          <Cover book={book} className="transition group-hover:-translate-y-0.5 group-hover:shadow-xl" />
          {book.visibility && book.visibility !== "public" && (
            <span className="absolute right-1.5 top-1.5 rounded bg-black/80 px-1.5 py-0.5 text-xs text-white" title={book.visibility === "premium" ? "Premium members only" : "Restricted"}><StatusIcon kind={book.visibility === "premium" ? "premium" : "private"} /></span>
          )}
          {badge && <span className="absolute left-1.5 top-1.5 rounded bg-accent px-1.5 py-0.5 text-xs font-bold uppercase tracking-wide text-on-accent">{badge}</span>}
          {saved && !badge && <span className="absolute left-1.5 top-1.5 rounded bg-black/80 px-1.5 py-0.5 text-xs text-white" title="Saved for offline reading"><StatusIcon kind="offline" /></span>}
          <span className="absolute bottom-1.5 right-1.5 rounded bg-black/80 px-1.5 py-0.5 text-xs font-medium uppercase tracking-wide text-white" title={lang ? `${langName(lang)}, ${book.format.toUpperCase()}` : undefined}>{lang ? `${lang} · ` : ""}{book.format}</span>
          {book.approved === false && <span className="absolute right-1.5 top-1.5 rounded bg-amber-500 px-1.5 py-0.5 text-xs font-bold text-black" title="Only you and admins can see this until an admin approves it">Waiting for approval</span>}
        </Link>
        {!quiet && <div className="absolute bottom-1.5 left-1.5 z-10"><ListPicker bookId={book.id} title={book.title} compact /></div>}
      </div>
      <Link to={`/book/${book.id}`} className="block">
        <div className="mt-3 line-clamp-2 text-[15px] font-semibold leading-snug text-ink group-hover:text-link sm:mt-2.5 sm:text-sm" dir="auto">{book.title}</div>
        <div className="line-clamp-1 text-xs text-muted" dir="auto">{book.authors.join(", ") || "Unknown author"}</div>
        {lang && <span className="sr-only">Language: {langName(lang)}</span>}
        {!!book.myRating && <div className="text-xs leading-none text-amber-500" aria-label={`You rated it ${book.myRating} of 5`}>{"★".repeat(book.myRating)}</div>}
        {pct !== null && (
          <div className="mt-1.5 flex items-center gap-2">
            <div className="h-1 flex-1 overflow-hidden rounded bg-line"><div className="h-1 bg-accent" style={{ width: `${pct}%` }} /></div>
            <span className="text-xs tabular-nums text-muted">{pct}%</span>
          </div>
        )}
      </Link>
    </div>
  );
}
