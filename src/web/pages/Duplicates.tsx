import { useState } from "react";
import { confirmThen } from "../lib/dialog";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import Cover from "../components/Cover";
import { fmtBytes } from "./Storage";
import { RowsSkeleton } from "../components/Skeleton";

interface Copy {
  id: string; title: string; authors: string[]; series: string | null; seriesIndex: number | null; format: string; sizeBytes: number;
  addedAt: number; visibility: string; hasCover: boolean; uploader: string | null; readers: number;
}

/** The copy worth keeping: the one people are already reading, then EPUB (best in this reader), then the oldest. */
function suggested(g: Copy[]): string {
  const rank = (c: Copy) => [-c.readers, c.format === "epub" ? 0 : 1, c.addedAt];
  return [...g].sort((a, b) => { const x = rank(a), y = rank(b); return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!; })[0]!.id;
}

const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 50);
const day = (t: number) => new Date(t * 1000).toLocaleDateString();
const describe = (c: Copy) => `${c.format.toUpperCase()}, ${fmtBytes(c.sizeBytes)}, added ${day(c.addedAt)}${c.uploader ? ` by ${c.uploader}` : ""}`;

function Group({ copies, onDone }: { copies: Copy[]; onDone: (text: string, ok: boolean) => void }) {
  const qc = useQueryClient();
  const best = suggested(copies);
  const [err, setErr] = useState("");
  const drop = useMutation({
    // One by one, so we can say exactly what was deleted and what wasn't.
    mutationFn: async (ids: string[]) => {
      const gone: Copy[] = []; let why = ""; let bad = 0;
      for (const id of ids) {
        try { await api(`/api/books/${id}`, { method: "DELETE" }); gone.push(copies.find((c) => c.id === id)!); }
        catch (e: any) { bad++; why = e?.message ?? ""; }
      }
      return { gone, bad, why };
    },
    onSettled: () => { for (const k of ["duplicates", "books", "bundles", "storage", "health"]) qc.invalidateQueries({ queryKey: [k] }); },
    onSuccess: ({ gone, bad, why }) => {
      const freed = gone.reduce((n, c) => n + c.sizeBytes, 0);
      const done = gone.length ? `Deleted ${gone.length} cop${gone.length === 1 ? "y" : "ies"} of “${copies[0]!.title}” (${gone.map((c) => c.format.toUpperCase()).join(", ")}), freeing ${fmtBytes(freed)}.` : "";
      if (bad) { setErr(`${bad} cop${bad === 1 ? "y" : "ies"} couldn’t be deleted${why ? `: ${why}` : ""}.`); if (done) onDone(done, true); }
      else onDone(done, true);
    },
    onError: (e: Error) => setErr(e.message),
    onMutate: () => setErr(""),
  });
  const keep = (c: Copy) => {
    const others = copies.filter((x) => x.id !== c.id);
    const lost = others.reduce((n, o) => n + o.readers, 0);
    const msg = `Keep the ${describe(c)}.\n\nDelete ${others.length === 1 ? "this copy" : `these ${others.length} copies`}:\n${others.map((o) => `• ${describe(o)}`).join("\n")}\n\nThis can’t be undone.` +
      (lost ? `\n\n${lost} reading ${lost === 1 ? "history" : "histories"}, plus highlights, bookmarks and list entries on the deleted ${others.length === 1 ? "copy" : "copies"}, will be lost.` : "");
    confirmThen(msg, () => drop.mutate(others.map((o) => o.id)), { confirmLabel: others.length === 1 ? "Delete the other copy" : `Delete ${others.length} copies`, danger: true });
  };
  const remove = (c: Copy) => {
    confirmThen(`Delete the ${describe(c)}?\n\nThis can’t be undone.${c.readers ? `\n\n${c.readers} ${c.readers === 1 ? "person has" : "people have"} reading progress on it, and their highlights and bookmarks on it will be lost.` : ""}`, () => drop.mutate([c.id]), { confirmLabel: "Delete this copy", danger: true });
  };
  return (
    <section className="card p-4 sm:p-5" aria-labelledby={`dup-${copies[0]!.id}`}>
      <h2 id={`dup-${copies[0]!.id}`} className="font-serif text-lg font-bold">{copies[0]!.title}</h2>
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
              <button className="btn-ghost !py-1.5 text-sm" disabled={drop.isPending} aria-label={`Keep the ${describe(c)} and delete the other ${copies.length - 1 === 1 ? "copy" : `${copies.length - 1} copies`}`} onClick={() => keep(c)}>Keep this one</button>
              <button className="btn-ghost !py-1.5 text-sm text-red-700 dark:text-red-400" disabled={drop.isPending} aria-label={`Delete only the ${describe(c)}`} onClick={() => remove(c)}>Delete this copy</button>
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
    queryKey: ["duplicates"], queryFn: () => api<{ groups: Copy[][] }>("/api/admin/duplicates"), staleTime: 30_000,
  });
  const [done, setDone] = useState("");
  // What keeping the suggested copy of every group would free: everything except that copy.
  const spare = (data?.groups ?? []).reduce((n, g) => { const keep = g.find((c) => c.id === suggested(g)); return n + g.reduce((s, c) => s + c.sizeBytes, 0) - (keep?.sizeBytes ?? 0); }, 0);
  const n = data?.groups.length ?? 0;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Duplicates</h1>
        <button className="btn-ghost ml-auto !py-1.5 text-sm" onClick={() => { setDone(""); void refetch(); }} disabled={isFetching}>{isFetching ? "Checking…" : "Check again"}</button>
      </div>
      <p className="text-sm text-muted">
        Books with the same title and an overlapping author, such as an EPUB and a PDF of the same book. Identical files are already refused at upload.
        Different volumes of a series are never matched.
      </p>
      <p id="dup-msg" tabIndex={-1} role="status" className={done ? "rounded-lg bg-green-500/10 p-3 text-sm text-green-800 outline-none dark:text-green-300" : "sr-only"}>{done}</p>
      {isLoading && <RowsSkeleton cover />}
      {isError && !data && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t check for duplicates: {(error as Error)?.message}. <button className="ml-2 underline" onClick={() => void refetch()}>Try again</button></p>}
      {data && (data.groups.length === 0 ? (
        <p className="card p-5 text-sm">No duplicates found.</p>
      ) : (
        <>
          <p className="text-sm">{n} {n === 1 ? "book has" : "books have"} more than one copy. Keeping the suggested copy of each would free about {fmtBytes(spare)}.</p>
          {data.groups.map((g) => <Group key={g.map((c) => c.id).join()} copies={g} onDone={(t) => { setDone(t); focusSoon("dup-msg"); }} />)}
        </>
      ))}
    </div>
  );
}
