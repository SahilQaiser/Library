import { useRef, useState, type FormEvent } from "react";
import { confirmThen, askPrompt } from "../lib/dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Category } from "../lib/api";
import { RowsSkeleton } from "../components/Skeleton";

const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 50);
const books = (n: number) => `${n.toLocaleString()} book${n === 1 ? "" : "s"}`;

export default function Categories() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["categories"], queryFn: () => api<{ categories: Category[] }>("/api/categories") });
  const [name, setName] = useState("");
  const [ok, setOk] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const done = () => { qc.invalidateQueries({ queryKey: ["categories"] }); qc.invalidateQueries({ queryKey: ["books"] }); qc.invalidateQueries({ queryKey: ["book"] }); qc.invalidateQueries({ queryKey: ["health"] }); };
  const start = () => { setOk(""); setError(""); };
  const fail = (e: Error) => { setError(e.message); focusSoon("cat-err"); };

  const add = useMutation({
    mutationFn: (n: string) => api("/api/categories", { method: "POST", json: { name: n } }),
    onMutate: start,
    onSuccess: (_r, n) => { setName(""); setOk(`Added “${n.trim()}”.`); done(); input.current?.focus(); }, // stay in the box: you may want to add more
    onError: fail,
  });
  const rename = useMutation({
    mutationFn: (v: { id: string; from: string; name: string }) => api(`/api/categories/${v.id}`, { method: "PATCH", json: { name: v.name } }),
    onMutate: start,
    onSuccess: (_r, v) => { setOk(`Renamed “${v.from}” to “${v.name.trim()}”.`); done(); focusSoon(`cat-rename-${v.id}`); },
    onError: fail,
  });
  const del = useMutation({
    mutationFn: (v: { id: string; name: string }) => api(`/api/categories/${v.id}`, { method: "DELETE" }),
    onMutate: start,
    onSuccess: (_r, v) => { setOk(`Deleted “${v.name}”.`); done(); focusSoon("cat-msg"); },
    onError: fail,
  });

  const submit = (e: FormEvent) => { e.preventDefault(); if (name.trim()) add.mutate(name); };
  const list = q.data?.categories ?? [];
  const busy = add.isPending || rename.isPending || del.isPending;

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Categories</h1>
      <p className="text-sm text-muted">Only admins create categories. Admins and each book’s uploader can assign them to a book (on the book’s page, or while uploading).</p>
      <form className="space-y-1" onSubmit={submit}>
        <div className="flex gap-2">
          <input ref={input} className="input" value={name} maxLength={50} placeholder="New category, e.g. Science Fiction" aria-label="New category name" aria-describedby="cat-hint" onChange={(e) => setName(e.target.value)} />
          <button className="btn shrink-0" disabled={add.isPending || !name.trim()}>{add.isPending ? "Adding…" : "Add"}</button>
        </div>
        <p id="cat-hint" className="text-xs text-muted">Up to 50 characters. Each name can be used once. {q.data ? `${list.length} of 200 used.` : ""}</p>
      </form>
      <p id="cat-msg" tabIndex={-1} role="status" className={ok ? "rounded-lg bg-green-500/10 p-3 text-sm text-green-800 outline-none dark:text-green-300" : "sr-only"}>{ok}</p>
      {error && <p id="cat-err" tabIndex={-1} role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-800 outline-none dark:text-red-300">{error}</p>}
      {q.isLoading && <RowsSkeleton cover={false} />}
      {q.isError && !q.data && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load categories. Check your connection. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>}
      {q.data && (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface" aria-label="Categories">
          {list.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-1.5 text-sm">
              <span className="min-w-0 truncate">{c.name} <span className="text-muted">({c.count})<span className="sr-only"> {c.count === 1 ? "book" : "books"}</span></span></span>
              <span className="flex shrink-0 gap-1">
                <button id={`cat-rename-${c.id}`} className="tap rounded px-2 text-link hover:underline" disabled={busy} aria-label={`Rename ${c.name}`}
                  onClick={async () => { const n = await askPrompt(`Rename “${c.name}” to:`, c.name); if (n?.trim() && n.trim() !== c.name) rename.mutate({ id: c.id, from: c.name, name: n }); }}>Rename</button>
                <button className="tap rounded px-2 text-red-700 hover:underline dark:text-red-400" disabled={busy} aria-label={`Delete ${c.name}`}
                  onClick={() => confirmThen(
                    (c.count ?? 0) > 0 ? `Delete “${c.name}”? ${books(c.count ?? 0)} will lose this category. The books themselves are kept.` : `Delete “${c.name}”? No books are in it.`,
                    () => del.mutate({ id: c.id, name: c.name }), { confirmLabel: "Delete category", danger: true })}>Delete</button>
              </span>
            </li>
          ))}
          {!list.length && <li className="px-3 py-4 text-sm text-muted">No categories yet. Add one above.</li>}
        </ul>
      )}
    </div>
  );
}
