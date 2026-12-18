import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { RowsSkeleton } from "../components/Skeleton";
import { AuthorPhoto } from "./Author";

interface Row { id: string; name: string; books: number; hasPhoto: boolean; photoV: number; hasBio: boolean }

export default function Authors() {
  const q = useQuery({ queryKey: ["authors"], queryFn: () => api<{ authors: Row[] }>("/api/authors") });
  const [find, setFind] = useState("");
  const list = q.data?.authors ?? [];
  const shown = useMemo(() => { const f = find.trim().toLowerCase(); return f ? list.filter((a) => a.name.toLowerCase().includes(f)) : list; }, [list, find]);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Authors</h1>
        <p className="mt-1 text-sm text-muted">Everyone who wrote a book in this library. Open a name to see their books and what’s known about them.</p>
      </div>
      {q.isLoading && <RowsSkeleton />}
      {q.isError && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load the authors. <button className="underline" onClick={() => void q.refetch()}>Try again</button></p>}
      {q.data && (
        <>
          {list.length > 8 && (
            <div>
              <label htmlFor="authors-find" className="sr-only">Find an author</label>
              <input id="authors-find" type="search" className="input w-full" placeholder="Find an author" value={find} onChange={(e) => setFind(e.target.value)} />
            </div>
          )}
          <p role="status" className="text-sm text-muted">{find.trim() ? `${shown.length} of ${list.length} authors` : `${list.length} ${list.length === 1 ? "author" : "authors"}`}</p>
          {shown.length === 0 ? <p className="card px-4 py-5 text-sm text-muted">{list.length ? "No author matches that." : "No authors yet."}</p> : (
            <ul className="card divide-y divide-line overflow-hidden">
              {shown.map((a) => (
                <li key={a.id}>
                  <Link to={`/author/${a.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sunken/60">
                    <AuthorPhoto a={a} className="h-10 w-10 !text-sm" />
                    <span dir="auto" className="min-w-0 flex-1 truncate font-medium text-link">{a.name}</span>
                    <span className="shrink-0 text-sm tabular-nums text-muted">{a.books} {a.books === 1 ? "book" : "books"}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
