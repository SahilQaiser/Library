import { useState } from "react";
import { confirmThen } from "../lib/dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";

interface Entry { id: string; body: string; percent: number | null; createdAt: number; updatedAt: number }

/** My private reading journal for one book: dated entries in my own words, newest first. */
export default function Journal({ bookId, percent }: { bookId: string; percent: number }) {
  const qc = useQueryClient();
  const key = ["journal", bookId];
  const q = useQuery({ queryKey: key, queryFn: () => api<{ entries: Entry[] }>(`/api/journal?bookId=${encodeURIComponent(bookId)}`) });
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState("");
  const done = () => { setErr(""); void qc.invalidateQueries({ queryKey: key }); };
  const fail = (e: Error) => setErr(e.message);
  const add = useMutation({
    mutationFn: () => api("/api/journal", { method: "POST", json: { bookId, body: text, percent: percent > 0 ? percent : null } }),
    onSuccess: () => { setText(""); done(); }, onError: fail,
  });
  const save = useMutation({
    mutationFn: (id: string) => api(`/api/journal/${id}`, { method: "PATCH", json: { body: draft } }),
    onSuccess: () => { setEditing(null); done(); }, onError: fail,
  });
  const remove = useMutation({ mutationFn: (id: string) => api(`/api/journal/${id}`, { method: "DELETE" }), onSuccess: done, onError: fail });
  const entries = q.data?.entries ?? [];
  const date = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

  return (
    <section className="mt-8 max-w-prose" aria-label="Reading journal">
      <h2 className="font-serif text-lg font-bold">Reading journal</h2>
      <p className="mt-1 text-sm text-muted">Your own notes about this book, dated as you go. Only you can see them.</p>
      <form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) add.mutate(); }}>
        <textarea className="input min-h-24" dir="auto" maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} placeholder="What are you thinking about this book?" aria-label="New journal entry" />
        <div className="flex items-center gap-3">
          <button className="btn !py-1.5" disabled={add.isPending || !text.trim()}>{add.isPending ? "Saving…" : "Add entry"}</button>
          {percent > 0 && <span className="text-xs text-muted">Saved at {Math.round(percent * 100)}% through the book</span>}
        </div>
      </form>
      {err && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{err}</p>}
      {q.isError && <p role="alert" className="mt-2 text-sm text-muted">Couldn’t load your journal. Check your connection.</p>}
      {!q.isLoading && !q.isError && entries.length === 0 && <p className="mt-3 text-sm text-muted">No entries yet.</p>}
      <ul className="mt-3 space-y-3">
        {entries.map((e) => (
          <li key={e.id} className="card px-4 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
              <span>{date(e.createdAt)}</span>
              {e.percent !== null && <span>· at {Math.round(e.percent * 100)}%</span>}
              {e.updatedAt > e.createdAt && <span>· edited</span>}
            </div>
            {editing === e.id ? (
              <form className="mt-2 space-y-2" onSubmit={(ev) => { ev.preventDefault(); if (draft.trim()) save.mutate(e.id); }}>
                <textarea className="input min-h-24" dir="auto" maxLength={5000} value={draft} onChange={(ev) => setDraft(ev.target.value)} aria-label="Edit journal entry" autoFocus />
                <div className="flex gap-2"><button className="btn !py-1.5" disabled={save.isPending || !draft.trim()}>{save.isPending ? "Saving…" : "Save"}</button><button type="button" className="btn-ghost !py-1.5" onClick={() => setEditing(null)}>Cancel</button></div>
              </form>
            ) : (
              <>
                <p dir="auto" className="mt-1 whitespace-pre-line leading-relaxed">{e.body}</p>
                <div className="mt-2 flex gap-3 text-xs">
                  <button className="text-link hover:underline" onClick={() => { setEditing(e.id); setDraft(e.body); setErr(""); }}>Edit</button>
                  <button className="text-red-700 hover:underline dark:text-red-400" disabled={remove.isPending} onClick={() => confirmThen("Delete this journal entry?", () => remove.mutate(e.id))}>Delete</button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
