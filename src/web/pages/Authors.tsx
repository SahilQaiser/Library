import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../lib/auth";
import { confirmThen } from "../lib/dialog";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { RowsSkeleton } from "../components/Skeleton";
import { AuthorPhoto } from "./Author";

interface Row { id: string; name: string; books: number; hasPhoto: boolean; photoV: number; hasBio: boolean }

export default function Authors() {
  const q = useQuery({ queryKey: ["authors"], queryFn: () => api<{ authors: Row[] }>("/api/authors") });
  const [find, setFind] = useState("");
  const { user } = useAuth();
  const admin = user?.role === "admin";
  const qc = useQueryClient();
  const [gone, setGone] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem("authors-not-dupes") || "[]"); } catch { return []; } });
  const [note, setNote] = useState("");
  const dup = useQuery({ queryKey: ["authors", "duplicates"], queryFn: () => api<{ groups: { id: string; name: string; books: number }[][] }>("/api/authors/duplicates/suggest"), enabled: admin });
  const groups = (dup.data?.groups ?? []).filter((g) => !gone.includes(g.map((x) => x.id).sort().join("+")));
  const dismiss = (g: { id: string }[]) => { const next = [...gone, g.map((x) => x.id).sort().join("+")]; setGone(next); try { localStorage.setItem("authors-not-dupes", JSON.stringify(next)); } catch { /* private mode */ } };
  const mergeAll = useMutation({
    mutationFn: async (v: { keep: string; others: { id: string; name: string }[] }) => { for (const o of v.others) await api(`/api/authors/${o.id}/merge`, { method: "POST", json: { into: v.keep } }); },
    onSuccess: (_r, v) => { setNote(`Merged ${v.others.map((o) => `“${o.name}”`).join(", ")} into one author.`); for (const k of ["authors", "author", "books", "book", "activity"]) qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e: Error) => { setNote(`Couldn’t merge: ${e.message}`); qc.invalidateQueries({ queryKey: ["authors"] }); },
  });
  const list = q.data?.authors ?? [];
  const shown = useMemo(() => { const f = find.trim().toLowerCase(); return f ? list.filter((a) => a.name.toLowerCase().includes(f)) : list; }, [list, find]);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Authors</h1>
        <p className="mt-1 text-sm text-muted">Everyone who wrote a book in this library. Open a name to see their books and what’s known about them.</p>
      </div>
      <p role="status" className="text-sm text-muted empty:hidden">{note}</p>
      {admin && groups.length > 0 && (
        <section className="card space-y-3 p-4" aria-labelledby="dup-h">
          <h2 id="dup-h" className="font-serif text-lg font-bold">Possible duplicates</h2>
          <p className="text-sm text-muted">These look like the same person written differently. Choose the spelling to keep, and the others are merged into it.</p>
          <ul className="space-y-3">
            {groups.map((g) => (
              <li key={g.map((x) => x.id).join("+")} className="rounded-md border border-line p-3 text-sm">
                <ul className="flex flex-wrap gap-2">
                  {g.map((x) => (
                    <li key={x.id} className="flex items-center gap-2 rounded-full border border-line px-3 py-1">
                      <Link to={`/author/${x.id}`} dir="auto" className="text-link hover:underline">{x.name}</Link><span className="text-xs text-muted">{x.books} {x.books === 1 ? "book" : "books"}</span>
                      <button className="tap text-xs underline" disabled={mergeAll.isPending} aria-label={`Keep ${x.name} and merge the others into it`} onClick={() => {
                        const others = g.filter((o) => o.id !== x.id);
                        confirmThen(`Keep “${x.name}” and merge ${others.map((o) => `“${o.name}”`).join(" and ")} into it?\n\nTheir books will show “${x.name}” as the author.`, () => mergeAll.mutate({ keep: x.id, others }), { confirmLabel: "Merge", danger: true });
                      }}>Keep this one</button>
                    </li>
                  ))}
                </ul>
                <button className="tap mt-2 text-xs text-muted underline" onClick={() => dismiss(g)}>These are different people</button>
              </li>
            ))}
          </ul>
        </section>
      )}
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
