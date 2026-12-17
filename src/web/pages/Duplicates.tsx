import { useState } from "react";
import { confirmThen } from "../lib/dialog";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import Cover from "../components/Cover";
import { fmtBytes } from "./Storage";

interface Copy {
  id: string; title: string; authors: string[]; series: string | null; seriesIndex: number | null; format: string; sizeBytes: number;
  addedAt: number; visibility: string; hasCover: boolean; uploader: string | null; readers: number;
}

/** The copy worth keeping: the one people are already reading, then EPUB (best in this reader), then the oldest. */
function suggested(g: Copy[]): string {
  const rank = (c: Copy) => [-c.readers, c.format === "epub" ? 0 : 1, c.addedAt];
  return [...g].sort((a, b) => { const x = rank(a), y = rank(b); return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!; })[0]!.id;
}

function Group({ copies }: { copies: Copy[] }) {
  const qc = useQueryClient();
  const best = suggested(copies);
  const [err, setErr] = useState("");
  const drop = useMutation({
    mutationFn: async (ids: string[]) => {
      const failed: string[] = [];
      for (const id of ids) { try { await api(`/api/books/${id}`, { method: "DELETE" }); } catch { failed.push(id); } }
      if (failed.length) throw new Error(`${failed.length} could not be deleted.`);
    },
    onSettled: () => { qc.invalidateQueries({ queryKey: ["duplicates"] }); qc.invalidateQueries({ queryKey: ["books"] }); qc.invalidateQueries({ queryKey: ["bundles"] }); qc.invalidateQueries({ queryKey: ["storage"] }); },
    onError: (e: Error) => setErr(e.message),
    onMutate: () => setErr(""),
  });
  const keep = (c: Copy) => {
    const others = copies.filter((x) => x.id !== c.id);
    const lost = others.reduce((n, o) => n + o.readers, 0);
    const msg = `Keep this ${c.format.toUpperCase()} and delete the other ${others.length === 1 ? "copy" : `${others.length} copies`}?` +
      (lost ? `\n\n${lost} reading ${lost === 1 ? "history" : "histories"}, plus highlights, bookmarks and list entries on the deleted ${others.length === 1 ? "copy" : "copies"}, will be lost.` : "");
    confirmThen(msg, () => drop.mutate(others.map((o) => o.id)));
  };
  const remove = (c: Copy) => {
    confirmThen(`Delete this ${c.format.toUpperCase()} copy of “${c.title}”?${c.readers ? `\n\n${c.readers} ${c.readers === 1 ? "person has" : "people have"} reading progress on it.` : ""}`, () => drop.mutate([c.id]));
  };
  return (
    <section className="card p-4 sm:p-5">
      <h2 className="font-serif text-lg font-bold">{copies[0]!.title}</h2>
      <p className="text-sm text-muted">{copies.length} copies{copies[0]!.authors.length ? ` · ${copies[0]!.authors.join(", ")}` : ""}</p>
      <ul className="mt-3 divide-y divide-line border-y border-line">
        {copies.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
            <Link to={`/book/${c.id}`} className="w-12 shrink-0"><Cover book={c} /></Link>
            <div className="min-w-0 flex-1 basis-48 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Link to={`/book/${c.id}`} className="font-medium hover:underline">{c.title}</Link>
                {c.id === best && <span className="rounded-full bg-sunken px-2 py-0.5 text-xs font-medium">Suggested to keep</span>}
                {c.visibility !== "public" && <span className="rounded-full border border-line px-2 py-0.5 text-xs text-muted">{c.visibility}</span>}
              </div>
              <div className="text-muted">
                {c.format.toUpperCase()} · {fmtBytes(c.sizeBytes)} · added {new Date(c.addedAt * 1000).toLocaleDateString()}{c.uploader ? ` by ${c.uploader}` : ""}
              </div>
              <div className="text-muted">
                {c.authors.join(", ") || "No author"}{c.series ? ` · ${c.series}${c.seriesIndex != null ? ` #${c.seriesIndex}` : ""}` : ""} · {c.readers ? `${c.readers} ${c.readers === 1 ? "reader" : "readers"}` : "no readers"}
              </div>
            </div>
            <div className="flex gap-2">
              <button className="btn-ghost !py-1.5 text-sm" disabled={drop.isPending} onClick={() => keep(c)}>Keep this one</button>
              <button className="btn-ghost !py-1.5 text-sm text-red-700 dark:text-red-400" disabled={drop.isPending} onClick={() => remove(c)}>Delete</button>
            </div>
          </li>
        ))}
      </ul>
      {err && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{err}</p>}
    </section>
  );
}

export default function Duplicates() {
  const { data, isLoading, isError, error, isFetching, refetch } = useQuery({
    queryKey: ["duplicates"], queryFn: () => api<{ groups: Copy[][] }>("/api/admin/duplicates"), refetchOnWindowFocus: false,
  });
  if (isLoading) return <p className="text-muted">Looking for duplicates…</p>;
  if (isError || !data) return <p className="text-red-700 dark:text-red-400">Couldn’t check: {(error as Error)?.message}</p>;
  const spare = data.groups.reduce((n, g) => n + g.reduce((s, c) => s + c.sizeBytes, 0) - Math.max(...g.map((c) => c.sizeBytes)), 0);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Duplicates</h1>
        <button className="btn-ghost ml-auto !py-1.5 text-sm" onClick={() => refetch()} disabled={isFetching}>{isFetching ? "Checking…" : "Check again"}</button>
      </div>
      <p className="text-sm text-muted">
        Books with the same title and an overlapping author, such as an EPUB and a PDF of the same book. Identical files are already refused at upload.
        Different volumes of a series are never matched.
      </p>
      {data.groups.length === 0 ? (
        <p className="card p-5 text-sm">No duplicates found.</p>
      ) : (
        <>
          <p className="text-sm">{data.groups.length} {data.groups.length === 1 ? "book appears" : "books appear"} more than once · up to {fmtBytes(spare)} could be freed.</p>
          {data.groups.map((g) => <Group key={g.map((c) => c.id).join()} copies={g} />)}
        </>
      )}
    </div>
  );
}
