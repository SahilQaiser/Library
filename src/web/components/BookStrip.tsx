import { Link } from "react-router-dom";
import type { Book } from "../lib/api";
import BookCard from "./BookCard";
import ScrollRow from "./ScrollRow";

/** A sideways row of book cards with a heading, for Home and the book page. The same card (and size) as every other row. Scrolls with touch, mouse wheel or keyboard; the scrollbar stays out of the way. */
export default function BookStrip({ title, books, to, toLabel = "See all", badge, action }: { title: string; books: Book[]; to?: string; toLabel?: string; badge?: string; action?: React.ReactNode }) {
  if (!books.length) return null;
  return (
    <section aria-label={title}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-serif text-lg font-bold">{title}</h2>
        <span className="flex items-center gap-2 text-sm">
          {action}
          {to && <Link to={to} className="tap text-link hover:underline">{toLabel}</Link>}
        </span>
      </div>
      <ScrollRow>
        {books.map((b) => <div key={b.id} className="w-32 shrink-0 sm:w-36"><BookCard book={b} badge={badge} quiet /></div>)}
      </ScrollRow>
    </section>
  );
}
