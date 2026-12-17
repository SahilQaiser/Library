import { useState, type FormEvent } from "react";
import { confirmThen, askPrompt } from "../lib/dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Category } from "../lib/api";

export default function Categories() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["categories"], queryFn: () => api<{ categories: Category[] }>("/api/categories") });
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const done = () => { setError(""); qc.invalidateQueries({ queryKey: ["categories"] }); qc.invalidateQueries({ queryKey: ["books"] }); qc.invalidateQueries({ queryKey: ["book"] }); };
  const fail = (e: Error) => setError(e.message);

  const add = useMutation({ mutationFn: (n: string) => api("/api/categories", { method: "POST", json: { name: n } }), onSuccess: () => { setName(""); done(); }, onError: fail });
  const rename = useMutation({ mutationFn: (v: { id: string; name: string }) => api(`/api/categories/${v.id}`, { method: "PATCH", json: { name: v.name } }), onSuccess: done, onError: fail });
  const del = useMutation({ mutationFn: (id: string) => api(`/api/categories/${id}`, { method: "DELETE" }), onSuccess: done, onError: fail });

  const submit = (e: FormEvent) => { e.preventDefault(); if (name.trim()) add.mutate(name); };

  return (
    <div className="max-w-xl space-y-6">
      <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Categories</h1>
      <p className="text-sm text-muted">Only admins create categories. Admins and each book’s uploader can assign them to a book (on the book’s page, or while uploading).</p>
      <form className="flex gap-2" onSubmit={submit}>
        <input className="input" value={name} maxLength={50} placeholder="New category, e.g. Science Fiction" aria-label="New category name" onChange={(e) => setName(e.target.value)} />
        <button className="btn shrink-0" disabled={add.isPending || !name.trim()}>Add</button>
      </form>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      {q.isError && <p className="text-sm text-red-700 dark:text-red-400">Couldn’t load categories.</p>}
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {q.data?.categories.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span className="min-w-0 truncate">{c.name} <span className="text-muted">({c.count})</span></span>
            <span className="flex shrink-0 gap-4">
              <button className="text-link hover:underline" onClick={async () => { const n = await askPrompt("Rename category", c.name); if (n?.trim() && n.trim() !== c.name) rename.mutate({ id: c.id, name: n }); }}>Rename</button>
              <button className="text-red-700 hover:underline dark:text-red-400" onClick={() => confirmThen(`Delete “${c.name}”? Books keep everything else; they just lose this category.`, () => del.mutate(c.id))}>Delete</button>
            </span>
          </li>
        ))}
        {q.data && !q.data.categories.length && <li className="px-3 py-4 text-sm text-muted">No categories yet.</li>}
      </ul>
    </div>
  );
}
