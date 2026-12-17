import { useState, type FormEvent } from "react";
import { RowsSkeleton } from "../components/Skeleton";
import { confirmThen, askPrompt } from "../lib/dialog";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

interface Req { id: string; title: string; author: string | null; note: string | null; status: "open" | "added" | "declined"; adminNote: string | null; createdAt: number; requester?: string }

const badge: Record<Req["status"], string> = {
  open: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  added: "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200",
  declined: "bg-sunken text-muted",
};
const label: Record<Req["status"], string> = { open: "Waiting", added: "Added to the library", declined: "Not available" };

export default function Requests() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [title, setTitle] = useState(params.get("title") ?? "");
  const [author, setAuthor] = useState("");
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  const [view, setView] = useState<"mine" | "all">(isAdmin ? "all" : "mine");

  const list = useQuery({ queryKey: ["requests", view], queryFn: () => api<{ requests: Req[] }>(`/api/requests${view === "all" ? "?scope=all" : ""}`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["requests"] }); qc.invalidateQueries({ queryKey: ["requests-open"] }); };

  const create = useMutation({
    mutationFn: () => api("/api/requests", { method: "POST", json: { title, author, note } }),
    onSuccess: () => { setTitle(""); setAuthor(""); setNote(""); setSent(true); refresh(); },
  });
  const answer = useMutation({
    mutationFn: (v: { id: string; status?: Req["status"]; adminNote?: string }) => api(`/api/requests/${v.id}`, { method: "PATCH", json: { status: v.status, adminNote: v.adminNote } }),
    onSuccess: refresh,
  });
  const withdraw = useMutation({ mutationFn: (id: string) => api(`/api/requests/${id}`, { method: "DELETE" }), onSuccess: refresh });

  const submit = (e: FormEvent) => { e.preventDefault(); setSent(false); if (title.trim()) create.mutate(); };
  const rows = list.data?.requests ?? [];

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Request a book</h1>
        <p className="mt-1 max-w-prose text-sm text-muted">Can’t find your favorite book? Tell us what you’re looking for and the library admins will try to add it.</p>
      </div>

      <form onSubmit={submit} className="card max-w-xl space-y-3 p-5">
        <label className="block text-sm"><span className="text-muted">Title</span>
          <input className="input mt-1" value={title} maxLength={200} required onChange={(e) => { setTitle(e.target.value); setSent(false); }} /></label>
        <label className="block text-sm"><span className="text-muted">Author (optional)</span>
          <input className="input mt-1" value={author} maxLength={200} onChange={(e) => setAuthor(e.target.value)} /></label>
        <label className="block text-sm"><span className="text-muted">Anything else? Edition, language, series volume… (optional)</span>
          <textarea className="input mt-1" rows={3} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
        <div className="flex items-center gap-3">
          <button className="btn" disabled={create.isPending || !title.trim()}>{create.isPending ? "Sending…" : "Send request"}</button>
          {sent && <span role="status" className="text-sm text-green-700 dark:text-green-400">Request sent. Thank you!</span>}
          {create.isError && <span role="alert" className="text-sm text-red-700 dark:text-red-400">{(create.error as Error).message}</span>}
        </div>
      </form>

      <section className="space-y-3">
        <div className="flex items-center gap-3">
          <h2 className="font-serif text-lg font-bold">{view === "all" ? "All requests" : "Your requests"}</h2>
          {isAdmin && (
            <div className="flex gap-1 text-sm">
              <button className={`rounded-full px-3 py-1 ${view === "all" ? "bg-sunken font-medium" : "text-muted"}`} onClick={() => setView("all")}>Everyone</button>
              <button className={`rounded-full px-3 py-1 ${view === "mine" ? "bg-sunken font-medium" : "text-muted"}`} onClick={() => setView("mine")}>Mine</button>
            </div>
          )}
        </div>
        {list.isLoading ? <RowsSkeleton cover={false} /> : rows.length === 0 ? <p className="text-sm text-muted">No requests yet.</p> : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
            {rows.map((r) => (
              <li key={r.id} className="space-y-2 p-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium">{r.title}{r.author ? <span className="font-normal text-muted"> · {r.author}</span> : null}</div>
                    {r.note && <p className="mt-0.5 whitespace-pre-line text-muted">{r.note}</p>}
                    <div className="mt-0.5 text-xs text-muted">{r.requester ? `${r.requester} · ` : ""}{new Date(r.createdAt * 1000).toLocaleDateString()}</div>
                  </div>
                  <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${badge[r.status]}`}>{label[r.status]}</span>
                </div>
                {r.adminNote && <p className="rounded bg-sunken px-2 py-1 text-muted">Admin: {r.adminNote}</p>}
                {view === "all" && isAdmin ? (
                  <div className="flex flex-wrap items-center gap-2 [&>button]:min-h-10 [&>button]:rounded-md [&>button]:border [&>button]:border-line [&>button]:px-3 [&>button]:text-sm">
                    {r.status !== "added" && <button className="text-link hover:underline" onClick={() => answer.mutate({ id: r.id, status: "added" })}>Mark as added</button>}
                    {r.status !== "declined" && <button className="text-link hover:underline" onClick={async () => { const n = await askPrompt("Add a note for the requester (optional)", r.adminNote ?? ""); if (n !== null) answer.mutate({ id: r.id, status: "declined", adminNote: n }); }}>Can’t add</button>}
                    {r.status !== "open" && <button className="text-muted hover:underline" onClick={() => answer.mutate({ id: r.id, status: "open" })}>Reopen</button>}
                    <button className="text-muted hover:underline" onClick={() => confirmThen("Delete this request?", () => withdraw.mutate(r.id))}>Delete</button>
                  </div>
                ) : r.status === "open" && (
                  <button className="min-h-10 rounded-md border border-line px-3 text-muted" onClick={() => withdraw.mutate(r.id)}>Withdraw</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
