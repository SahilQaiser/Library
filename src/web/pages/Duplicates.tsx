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
  highlights: number; bookmarks: number; lists: number; journal: number; // what is attached to this copy and would go with it
}

/** The copy worth keeping: the one people are already reading, then EPUB (best in this reader), then the oldest. */
function suggested(g: Copy[]): string {
  const rank = (c: Copy) => [-c.readers, c.format === "epub" ? 0 : 1, c.addedAt];
  return [...g].sort((a, b) => { const x = rank(a), y = rank(b); return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!; })[0]!.id;
}

const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 50);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** What would be lost if this copy were deleted, in words ("2 readers, 14 highlights"). Empty when nothing is attached. */
const attached = (c: Copy) => [c.readers && plural(c.readers, "reader"), c.highlights && plural(c.highlights, "highlight"), c.bookmarks && plural(c.bookmarks, "bookmark"), c.lists && `on ${plural(c.lists, "list")}`, c.journal && plural(c.journal, "journal entry", "journal entries")].filter(Boolean).join(", ");
const nothingAttached = (c: Copy) => !attached(c);
const WHO: Record<string, string> = { public: "Everyone can see it", premium: "Premium members and admins", private: "Only chosen people and admins" };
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
    const lostText = others.map((o) => attached(o) && `${o.format.toUpperCase()}: ${attached(o)}`).filter(Boolean).join("; ");
    const msg = `Keep the ${describe(c)}.\n\nDelete ${others.length === 1 ? "this copy" : `these ${others.length} copies`}:\n${others.map((o) => `• ${describe(o)}`).join("\n")}\n\nThis can’t be undone.` +
      (lostText ? `\n\nThese go with ${others.length === 1 ? "it" : "them"}: ${lostText}.` : "\n\nNothing is attached to the deleted copy, so nothing else is lost.");
    confirmThen(msg, () => drop.mutate(others.map((o) => o.id)), { confirmLabel: others.length === 1 ? "Delete the other copy" : `Delete ${others.length} copies`, danger: true });
  };
  const remove = (c: Copy) => {
    confirmThen(`Delete the ${describe(c)}?\n\nThis can’t be undone.${attached(c) ? `\n\nThese go with it: ${attached(c)}.` : "\n\nNothing is attached to it, so nothing else is lost."}`, () => drop.mutate([c.id]), { confirmLabel: "Delete this copy", danger: true });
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
                {c.visibility !== "public" && <span className="rounded-full border border-line px-2 py-0.5 text-xs text-muted">{WHO[c.visibility] ?? c.visibility}</span>}
              </div>
              <div className="text-muted">
                {c.format.toUpperCase()} · {fmtBytes(c.sizeBytes)} · added {new Date(c.addedAt * 1000).toLocaleDateString()}{c.uploader ? ` by ${c.uploader}` : ""}
              </div>
              <div className="text-muted">
                {c.authors.join(", ") || "No author"}{c.series ? ` · ${c.series}${c.seriesIndex != null ? ` #${c.seriesIndex}` : ""}` : ""}
              </div>
              <div className={nothingAttached(c) ? "text-muted" : "font-medium text-amber-700 dark:text-amber-400"}>{nothingAttached(c) ? "Nothing attached: no readers, highlights or lists" : `Would lose: ${attached(c)}`}</div>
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
  const [sort, setSort] = useState<"title" | "space" | "safe">("title");
  const [safeOnly, setSafeOnly] = useState(false);
  const [oneAtATime, setOneAtATime] = useState(false);
  const [at, setAt] = useState(0);
  // What keeping the suggested copy of every group would free: everything except that copy.
  const spare = (data?.groups ?? []).reduce((n, g) => { const keep = g.find((c) => c.id === suggested(g)); return n + g.reduce((s, c) => s + c.sizeBytes, 0) - (keep?.sizeBytes ?? 0); }, 0);
  const spaceOf = (g: Copy[]) => { const keep = g.find((c) => c.id === suggested(g)); return g.reduce((s, c) => s + c.sizeBytes, 0) - (keep?.sizeBytes ?? 0); };
  const attachedOf = (g: Copy[]) => g.filter((c) => c.id !== suggested(g)).reduce((n, c) => n + c.readers + c.highlights + c.bookmarks + c.lists + c.journal, 0);
  // "safe" groups are the ones where every copy we would delete has nothing attached
  const isSafe = (g: Copy[]) => attachedOf(g) === 0;
  const all = data?.groups ?? [];
  const shown = all.filter((g) => !safeOnly || isSafe(g)).sort((a, b) => sort === "space" ? spaceOf(b) - spaceOf(a) : sort === "safe" ? attachedOf(a) - attachedOf(b) || spaceOf(b) - spaceOf(a) : a[0]!.title.localeCompare(b[0]!.title));
  const safeCount = all.filter(isSafe).length;
  const cur = Math.min(at, Math.max(0, shown.length - 1));
  const n = all.length;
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
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show">
            <button aria-pressed={!safeOnly} onClick={() => { setSafeOnly(false); setAt(0); }} className={`tap rounded-full border px-3 py-1 text-sm ${!safeOnly ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>All {n}</button>
            <button aria-pressed={safeOnly} onClick={() => { setSafeOnly(true); setAt(0); }} className={`tap rounded-full border px-3 py-1 text-sm ${safeOnly ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>Safe to clean {safeCount}</button>
            <label className="ml-auto flex items-center gap-2 text-sm text-muted">Order
              <select className="input !w-auto !py-1.5" value={sort} onChange={(e) => { setSort(e.target.value as typeof sort); setAt(0); }}>
                <option value="title">By title</option>
                <option value="space">Most space freed</option>
                <option value="safe">Least lost first</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[var(--c-accent)]" checked={oneAtATime} onChange={(e) => { setOneAtATime(e.target.checked); setAt(0); }} />Review one at a time</label>
          </div>
          <p role="status" className="text-sm text-muted">{safeOnly ? `${shown.length} group${shown.length === 1 ? "" : "s"} where the copies to delete have nothing attached.` : ""}{oneAtATime && shown.length ? ` Group ${cur + 1} of ${shown.length}.` : ""}</p>
          {shown.length === 0 && <p className="card p-5 text-sm">Nothing matches.</p>}
          {oneAtATime && shown.length > 0 ? (
            <>
              <Group key={shown[cur]!.map((c) => c.id).join()} copies={shown[cur]!} onDone={(t) => { setDone(t); focusSoon("dup-msg"); }} />
              <div className="flex items-center justify-between gap-3">
                <button className="btn-ghost" disabled={cur === 0} onClick={() => setAt(cur - 1)}>← Previous</button>
                <button className="btn-ghost" disabled={cur >= shown.length - 1} onClick={() => setAt(cur + 1)}>Skip, next →</button>
              </div>
            </>
          ) : shown.map((g) => <Group key={g.map((c) => c.id).join()} copies={g} onDone={(t) => { setDone(t); focusSoon("dup-msg"); }} />)}
        </>
      ))}
    </div>
  );
}
