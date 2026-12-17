import { useState } from "react";
import { RowsSkeleton } from "../components/Skeleton";
import { confirmThen } from "../lib/dialog";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { fmtBytes } from "./Storage";

interface Row { id: string; title: string; authors: string[]; format: string; sizeBytes: number; addedAt: number; language: string | null; uploader: string }

/** Uploads from non-admins wait here. Only the uploader and admins can see them until one is approved. */
export default function Approvals() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["approvals"], queryFn: () => api<{ books: Row[] }>("/api/admin/approvals") });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const done = () => { setPicked(new Set()); for (const k of ["approvals", "approvals-count", "books", "bundles", "categories"]) qc.invalidateQueries({ queryKey: [k] }); };
  const approve = useMutation({
    mutationFn: (ids: string[]) => api<{ approved: number }>("/api/admin/approvals/approve", { method: "POST", json: { bookIds: ids } }),
    onSuccess: (r) => { setMsg({ ok: true, text: `Approved ${r.approved} book${r.approved === 1 ? "" : "s"}. Everyone who may see them now can.` }); done(); },
    onError: (e: Error) => setMsg({ ok: false, text: e.message }),
  });
  const reject = useMutation({
    mutationFn: async (ids: string[]) => { for (const id of ids) await api(`/api/books/${id}`, { method: "DELETE" }); return ids.length; },
    onSuccess: (n) => { setMsg({ ok: true, text: `Removed ${n} upload${n === 1 ? "" : "s"}.` }); done(); },
    onError: (e: Error) => setMsg({ ok: false, text: e.message }),
  });
  const books = q.data?.books ?? [];
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const busy = approve.isPending || reject.isPending;
  const ids = (single?: string) => (single ? [single] : [...picked]);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Waiting for approval</h1>
        <p className="mt-1 text-sm text-muted">Books added by people who aren’t admins. Until you approve one, only you and the person who uploaded it can see it. Open a book to check it first.</p>
      </div>
      {msg && <p role="status" className={`rounded-lg p-3 text-sm ${msg.ok ? "bg-green-500/10 text-green-800 dark:text-green-300" : "bg-red-500/10 text-red-800 dark:text-red-300"}`}>{msg.text}</p>}
      {q.isLoading && <RowsSkeleton cover={false} />}
      {q.isError && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load the list. Check your connection.</p>}
      {!q.isLoading && !q.isError && books.length === 0 && <div className="card px-6 py-12 text-center text-muted">Nothing is waiting. New uploads from members will show up here.</div>}
      {books.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <button className="text-link hover:underline" onClick={() => setPicked(new Set(books.map((b) => b.id)))}>Select all {books.length}</button>
          {picked.size > 0 && <button className="text-muted hover:underline" onClick={() => setPicked(new Set())}>Clear</button>}
          <span className="text-muted">{picked.size} selected</span>
          <span className="ml-auto flex gap-2">
            <button className="btn !py-1.5" disabled={!picked.size || busy} onClick={() => approve.mutate(ids())}>Approve selected</button>
            <button className="btn-ghost !py-1.5 text-red-700 dark:text-red-400" disabled={!picked.size || busy} onClick={() => confirmThen(`Remove ${picked.size} upload${picked.size === 1 ? "" : "s"} for good? The files are deleted.`, () => reject.mutate(ids()))}>Remove selected</button>
          </span>
        </div>
      )}
      <ul className="space-y-2">
        {books.map((b) => (
          <li key={b.id} className="card flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
            <input type="checkbox" className="h-4 w-4 shrink-0 accent-[var(--c-accent)]" checked={picked.has(b.id)} onChange={() => toggle(b.id)} aria-label={`Select ${b.title}`} />
            <div className="min-w-0 flex-1 basis-56">
              <Link to={`/book/${b.id}`} dir="auto" className="line-clamp-1 font-medium text-link hover:underline">{b.title}</Link>
              <div dir="auto" className="line-clamp-1 text-xs text-muted">{b.authors.join(", ") || "Unknown author"}{b.language ? ` · ${b.language}` : ""}</div>
              <div className="text-xs text-muted">{b.format.toUpperCase()} · {fmtBytes(b.sizeBytes)} · from {b.uploader} · {new Date(b.addedAt * 1000).toLocaleDateString()}</div>
            </div>
            <div className="flex gap-2">
              <button className="btn !py-1.5" disabled={busy} onClick={() => approve.mutate([b.id])}>Approve</button>
              <button className="btn-ghost !py-1.5 text-red-700 dark:text-red-400" disabled={busy} onClick={() => confirmThen(`Remove “${b.title}” for good? The file is deleted.`, () => reject.mutate([b.id]))}>Remove</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
