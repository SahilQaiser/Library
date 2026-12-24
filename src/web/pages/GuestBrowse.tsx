import { useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { usePageTitle } from "../lib/pageTitle";
import { api, ApiError, type Book } from "../lib/api";
import { useAuth } from "../lib/auth";
import Cover from "../components/Cover";
import { stripHtml, languageName } from "../lib/bookText";

// What a guest sees when the person who shared the book also allowed browsing: the public library to look at, never to open.
// Only the shared book has a Read button. (The server enforces this too: it refuses the file of any other book.)

function Shell({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const g = user?.guest;
  return (
    <div className="mx-auto min-h-full max-w-5xl px-4 py-6">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <Link to="/browse" className="font-serif text-xl font-bold">Library</Link>
        {g && <Link to={`/read/${g.bookId}`} className="btn !py-1.5 text-sm">Back to your book</Link>}
      </header>
      {children}
    </div>
  );
}

/** The guest's catalogue: search and look at covers; each one opens a page about the book. */
export function GuestBrowse() {
  usePageTitle("Library");
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const list = useQuery({
    queryKey: ["guest-books", q.trim()],
    queryFn: () => api<{ books: Book[] }>(`/api/books?q=${encodeURIComponent(q.trim())}&limit=300`),
    enabled: !!user?.guest?.browse, placeholderData: (p) => p,
  });
  if (!user?.guest) return <Navigate to="/books" replace />;
  if (!user.guest.browse) return <Navigate to={`/read/${user.guest.bookId}`} replace />;
  const books = list.data?.books ?? [];
  return (
    <Shell>
      <p className="mb-4 max-w-prose text-sm text-muted">You can look around the library. Only the book that was shared with you can be opened.</p>
      <input className="input mb-6 max-w-md" type="search" placeholder="Search by title, author or topic…" aria-label="Search the library" value={q} onChange={(e) => setQ(e.target.value)} />
      {list.isLoading ? <p className="text-muted">Loading…</p> : list.isError ? <p role="alert" className="text-red-700 dark:text-red-400">Couldn’t load the library. Try again in a moment.</p> : !books.length ? (
        <p className="text-muted">{q.trim() ? "No books match your search." : "There are no books to show yet."}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 sm:gap-x-4 md:grid-cols-4 lg:grid-cols-5">
          {books.map((b) => (
            <li key={b.id} className="min-w-0">
              <Link to={`/browse/${b.id}`} className="block">
                <Cover book={b} />
                <span dir="auto" className="mt-2 line-clamp-2 block text-sm font-medium leading-snug">{b.title}</span>
                {!!b.authors.length && <span dir="auto" className="line-clamp-1 block text-xs text-muted">{b.authors.join(", ")}</span>}
              </Link>
              {b.id === user.guest!.bookId && <span className="mt-1 inline-block rounded-full bg-accent/10 px-2 py-0.5 text-xs text-accent">Shared with you</span>}
            </li>
          ))}
        </ul>
      )}
    </Shell>
  );
}

/** One book's page for a guest: the facts about it, and a Read button only for the book that was shared. */
export function GuestBook() {
  const { id = "" } = useParams();
  const { user } = useAuth();
  const q = useQuery({ queryKey: ["guest-book", id], queryFn: () => api<{ book: Book }>(`/api/books/${id}`), enabled: !!user?.guest?.browse });
  usePageTitle(q.data?.book?.title);
  if (!user?.guest) return <Navigate to={`/book/${id}`} replace />;
  if (!user.guest.browse) return <Navigate to={`/read/${user.guest.bookId}`} replace />;
  const b = q.data?.book;
  const shared = id === user.guest.bookId;
  if (q.isLoading) return <Shell><p className="text-muted">Loading…</p></Shell>;
  if (!b) {
    const missing = q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 403);
    return (
      <Shell>
        <div className="card mx-auto max-w-md px-6 py-12 text-center">
          <p className="font-serif text-lg font-bold">{missing ? "We can’t find that book" : "We couldn’t load this book"}</p>
          <Link to="/browse" className="btn mt-5">Back to the library</Link>
        </div>
      </Shell>
    );
  }
  const desc = b.description ? stripHtml(b.description) : "";
  const row = (k: string, v: string | null) => v ? <div className="flex gap-3 py-1.5"><dt className="w-24 shrink-0 text-muted">{k}</dt><dd>{v}</dd></div> : null;
  return (
    <Shell>
      <Link to="/browse" className="mb-4 inline-block text-sm text-link hover:underline">← All books</Link>
      <div className="flex flex-col gap-6 sm:flex-row sm:gap-8">
        <div className="w-40 shrink-0 space-y-3 sm:w-56">
          <Cover book={b} className="!shadow-xl" />
          {shared
            ? <Link to={`/read/${b.id}`} className="btn w-full !py-3 text-base">Read now</Link>
            : <p role="note" className="rounded-lg border border-line bg-sunken/60 p-3 text-sm text-muted">This book can’t be opened with your link. Ask the person who sent it if you’d like to read it.</p>}
        </div>
        <div className="min-w-0 flex-1">
          <h1 dir="auto" className="font-serif text-2xl font-bold leading-tight sm:text-4xl">{b.title}</h1>
          <p dir="auto" className="mt-2 font-serif text-lg text-muted">by {b.authors.length ? b.authors.join(", ") : "Unknown author"}</p>
          {b.series && <p className="mt-1 text-sm text-muted">{b.series}{b.seriesIndex != null && ` #${b.seriesIndex}`}</p>}
          {desc && <p className="mt-6 max-w-prose whitespace-pre-line leading-relaxed">{desc}</p>}
          <h2 className="mt-8 border-b border-line pb-2 font-serif text-lg font-bold">Book details</h2>
          <dl className="mt-1 max-w-prose text-sm">
            {row("Format", b.format.toUpperCase())}
            {row("Publisher", b.publisher)}
            {row("Language", languageName(b.language))}
          </dl>
        </div>
      </div>
    </Shell>
  );
}
