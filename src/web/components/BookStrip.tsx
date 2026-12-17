import { Link } from "react-router-dom";
import type { Book } from "../lib/api";
import Cover from "./Cover";
import ScrollRow from "./ScrollRow";
import LangChip from "./LangChip";

/** A sideways row of covers with a heading, for the Home page. Scrolls with touch, mouse wheel or keyboard; the scrollbar stays out of the way. */
export default function BookStrip({ title, books, to, toLabel = "See all", badge, action }: { title: string; books: Book[]; to?: string; toLabel?: string; badge?: string; action?: React.ReactNode }) {
  if (!books.length) return null;
  return (
    <section aria-label={title}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-serif text-lg font-bold">{title}</h2>
        <span className="flex items-center gap-4 text-sm">
          {action}
          {to && <Link to={to} className="text-link hover:underline">{toLabel}</Link>}
        </span>
      </div>
      <ScrollRow>
        {books.map((b) => (
          <Link key={b.id} to={`/book/${b.id}`} className="block w-24 shrink-0 sm:w-28" title={b.title}>
            <div className="relative">
              <Cover book={b} />
              <LangChip language={b.language} />
              {badge && <span className="absolute left-1.5 top-1.5 rounded bg-accent px-1.5 py-0.5 text-xs font-bold uppercase tracking-wide text-on-accent">{badge}</span>}
            </div>
            <div className="mt-1.5 line-clamp-2 text-xs font-medium leading-snug" dir="auto">{b.title}</div>
          </Link>
        ))}
      </ScrollRow>
    </section>
  );
}
