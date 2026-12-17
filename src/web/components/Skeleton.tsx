import type { ReactNode } from "react";
import { Link } from "react-router-dom";

/** Placeholders shaped like what is loading, so the page doesn't jump when the content arrives. The pulse stops under "reduce motion". */
const bar = "animate-pulse rounded bg-sunken";

function Status({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div role="status" aria-busy="true" className={className}><span className="sr-only">Loading…</span><div aria-hidden>{children}</div></div>;
}

/** A grid of book covers (matches the Library grid). */
export function CoverGridSkeleton({ count = 10, className = "grid grid-cols-2 gap-x-5 gap-y-10 sm:grid-cols-3 sm:gap-x-4 sm:gap-y-7 md:grid-cols-4 lg:grid-cols-5" }: { count?: number; className?: string }) {
  return (
    <Status>
      <div className={className}>
        {Array.from({ length: count }, (_, i) => (
          <div key={i}><div className={`${bar} aspect-[2/3] rounded-[3px]`} /><div className={`${bar} mt-3 h-4 w-4/5`} /><div className={`${bar} mt-2 h-3 w-1/2`} /></div>
        ))}
      </div>
    </Status>
  );
}

/** A list of rows (matches the Library list view and most admin lists). */
export function RowsSkeleton({ rows = 5, cover = false, card = true }: { rows?: number; cover?: boolean; card?: boolean }) {
  return (
    <Status>
      <div className={card ? "card divide-y divide-line overflow-hidden" : "space-y-3"}>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-3 p-3">
            {cover && <div className={`${bar} aspect-[2/3] w-12 shrink-0`} />}
            <div className="min-w-0 flex-1 space-y-2"><div className={`${bar} h-4 w-3/5`} /><div className={`${bar} h-3 w-2/5`} /></div>
          </div>
        ))}
      </div>
    </Status>
  );
}

/** One card-sized block (a stats tile, a panel). */
export function BlockSkeleton({ className = "h-28", wrap = "" }: { className?: string; wrap?: string }) {
  return <Status className={wrap}><div className={`card ${bar} ${className}`} /></Status>;
}

/** A page of text: a heading and a few lines (a book page, a report). */
export function PageSkeleton() {
  return (
    <Status>
      <div className="space-y-4">
        <div className={`${bar} h-8 w-1/2`} />
        <div className="flex gap-5"><div className={`${bar} aspect-[2/3] w-28 shrink-0 sm:w-40`} /><div className="flex-1 space-y-3"><div className={`${bar} h-5 w-3/4`} /><div className={`${bar} h-4 w-1/2`} /><div className={`${bar} h-4 w-2/3`} /><div className={`${bar} h-10 w-40`} /></div></div>
      </div>
    </Status>
  );
}

/** An empty list: say what it is, why, and what to do next. */
export function EmptyState({ title, hint, actions }: { title: string; hint?: ReactNode; actions?: { label: string; to?: string; onClick?: () => void; primary?: boolean }[] }) {
  return (
    <div className="card flex flex-col items-center px-6 py-12 text-center sm:py-14">
      <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" className="text-muted" aria-hidden><path d="M4 19.5A2.5 2.5 0 016.5 17H20V3H6.5A2.5 2.5 0 004 5.5zM4 19.5V21h16" /></svg>
      <p className="mt-3 font-serif text-lg font-bold">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-sm text-muted">{hint}</p>}
      {!!actions?.length && (
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {actions.map((a) => a.to
            ? <Link key={a.label} to={a.to} className={a.primary ? "btn" : "btn-ghost"}>{a.label}</Link>
            : <button key={a.label} type="button" className={a.primary ? "btn" : "btn-ghost"} onClick={a.onClick}>{a.label}</button>)}
        </div>
      )}
    </div>
  );
}
