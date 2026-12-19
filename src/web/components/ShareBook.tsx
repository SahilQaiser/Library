import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Book } from "../lib/api";
import { RowsSkeleton } from "./Skeleton";

interface Person { id: string; name: string; shared: boolean }

/** For the person who uploaded a book: keep it to themselves, share it with chosen people (names only, never emails), or make it public. */
export default function ShareBook({ book }: { book: Book }) {
  const qc = useQueryClient();
  const key = ["share", book.id];
  const q = useQuery({ queryKey: key, queryFn: () => api<{ visibility: "public" | "private" | "premium"; locked: boolean; people: Person[] }>(`/api/books/${book.id}/share`) });
  const [mode, setMode] = useState<"public" | "private">("private");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [find, setFind] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => { if (q.data) { setMode(q.data.visibility === "public" ? "public" : "private"); setPicked(new Set(q.data.people.filter((p) => p.shared).map((p) => p.id))); } }, [q.data]);
  const save = useMutation({
    mutationFn: () => api(`/api/books/${book.id}/share`, { method: "PUT", json: { visibility: mode, userIds: mode === "private" ? [...picked] : [] } }),
    onMutate: () => { setMsg(""); setErr(""); },
    onSuccess: () => {
      setMsg(mode === "public" ? "Now visible to everyone." : picked.size ? `Shared with ${picked.size} ${picked.size === 1 ? "person" : "people"}.` : "Only you (and admins) can see it.");
      for (const k of [key, ["book", book.id], ["books"]]) void qc.invalidateQueries({ queryKey: k });
    },
    onError: (e: Error) => setErr(e.message),
  });
  const d = q.data;
  if (q.isLoading) return <RowsSkeleton rows={3} />;
  if (!d) return <p className="text-sm text-muted">You can’t change who sees this book.</p>;
  if (d.locked) return <p className="text-sm text-muted">{d.visibility === "premium" ? "An admin made this book premium-only, so they decide who sees it." : "This book is still waiting for an admin’s approval. You can share it once it is published."}</p>;
  const needle = find.trim().toLowerCase();
  const shown = d.people.filter((p) => !needle || p.name.toLowerCase().includes(needle));
  const toggle = (id: string) => { setMsg(""); setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); };
  return (
    <div className="max-w-prose space-y-4 text-sm">
      <fieldset className="space-y-2">
        <legend className="font-medium">Who can see this book</legend>
        <label className="flex cursor-pointer items-start gap-2.5"><input type="radio" name="share-mode" className="mt-0.5 h-4 w-4" checked={mode === "private"} onChange={() => { setMode("private"); setMsg(""); }} />
          <span><span className="font-medium">Only me and the people I choose</span><span className="block text-xs text-muted">Everyone else never sees it, in the library, search or lists. Admins always can.</span></span></label>
        <label className="flex cursor-pointer items-start gap-2.5"><input type="radio" name="share-mode" className="mt-0.5 h-4 w-4" checked={mode === "public"} onChange={() => { setMode("public"); setMsg(""); }} />
          <span><span className="font-medium">Everyone</span><span className="block text-xs text-muted">Every member can find and read it.</span></span></label>
      </fieldset>
      {mode === "private" && (
        <div>
          <input className="input mb-2" placeholder="Find a member…" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a member" />
          <div className="max-h-64 overflow-y-auto rounded-lg border border-line">
            {shown.map((p) => (
              <label key={p.id} className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-sunken sm:py-2">
                <input type="checkbox" className="h-5 w-5 sm:h-4 sm:w-4" checked={picked.has(p.id)} onChange={() => toggle(p.id)} />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
              </label>
            ))}
            {!shown.length && <p className="px-3 py-2 text-muted">{d.people.length ? "No one matches." : "There are no other members yet."}</p>}
          </div>
          <p className="mt-1 text-xs text-muted">{picked.size ? `${picked.size} ${picked.size === 1 ? "person" : "people"} chosen.` : "Nobody chosen: only you."}</p>
        </div>
      )}
      <div className="flex items-center gap-3">
        <button type="button" className="btn !py-1.5" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save"}</button>
        {msg && <span role="status" className="text-muted">{msg}</span>}
        {err && <span role="alert" className="text-red-700 dark:text-red-400">{err}</span>}
      </div>
    </div>
  );
}
