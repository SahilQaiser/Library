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
const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 50);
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
  const [done, setDone] = useState(""); // what the last action did, spoken and shown above the list
  const [fail, setFail] = useState("");
  const start = () => { setDone(""); setFail(""); };
  const say = (text: string) => { setDone(text); focusSoon("req-msg"); refresh(); };
  const oops = (e: Error) => { setFail(e.message || "That didn’t work. Please try again."); focusSoon("req-err"); };
  const answer = useMutation({
    mutationFn: (v: { id: string; status?: Req["status"]; adminNote?: string; done: string }) => api(`/api/requests/${v.id}`, { method: "PATCH", json: { status: v.status, adminNote: v.adminNote } }),
    onMutate: start, onSuccess: (_r, v) => say(v.done), onError: oops,
  });
  const withdraw = useMutation({
    mutationFn: (v: { id: string; done: string }) => api(`/api/requests/${v.id}`, { method: "DELETE" }),
    onMutate: start, onSuccess: (_r, v) => say(v.done), onError: oops,
  });
  const busy = answer.isPending || withdraw.isPending;

  const submit = (e: FormEvent) => { e.preventDefault(); setSent(false); if (title.trim()) create.mutate(); };
  const rows = list.data?.requests ?? [];

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Request a book</h1>
        <p className="mt-1 max-w-prose text-sm text-muted">Can’t find your favorite book? Tell us what you’re looking for and the library admins will try to add it.</p>
      </div>

      <form onSubmit={submit} className="card space-y-3 p-5">
        <label className="block text-sm"><span className="text-muted">Title</span>
          <input className="input mt-1" value={title} maxLength={200} required onChange={(e) => { setTitle(e.target.value); setSent(false); }} /></label>
        <label className="block text-sm"><span className="text-muted">Author (optional)</span>
          <input className="input mt-1" value={author} maxLength={200} onChange={(e) => setAuthor(e.target.value)} /></label>
        <label className="block text-sm"><span className="text-muted">Anything else? Edition, language, series volume… (optional)</span>
          <textarea className="input mt-1" rows={3} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
        <div className="flex items-center gap-3">
          <button className="btn" disabled={create.isPending || !title.trim()}>{create.isPending ? "Sending…" : "Send request"}</button>
          <span role="status" className={sent ? "text-sm text-green-700 dark:text-green-400" : "sr-only"}>{sent ? "Request sent. Thank you!" : ""}</span>
          {create.isError && <span role="alert" className="text-sm text-red-700 dark:text-red-400">{(create.error as Error).message}</span>}
        </div>
      </form>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-serif text-lg font-bold">{view === "all" ? "All requests" : "Your requests"}</h2>
          {isAdmin && (
            <div className="flex gap-1 text-sm" role="group" aria-label="Whose requests">
              <button aria-pressed={view === "all"} className={`tap rounded-full px-3 py-1 ${view === "all" ? "bg-sunken font-medium" : "text-muted hover:bg-sunken"}`} onClick={() => setView("all")}>Everyone</button>
              <button aria-pressed={view === "mine"} className={`tap rounded-full px-3 py-1 ${view === "mine" ? "bg-sunken font-medium" : "text-muted hover:bg-sunken"}`} onClick={() => setView("mine")}>Mine</button>
            </div>
          )}
        </div>
        <p id="req-msg" tabIndex={-1} role="status" className={done ? "rounded-lg bg-green-500/10 p-3 text-sm text-green-800 outline-none dark:text-green-300" : "sr-only"}>{done}</p>
        {fail && <p id="req-err" tabIndex={-1} role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-800 outline-none dark:text-red-300">{fail}</p>}
        {list.isLoading ? <RowsSkeleton cover={false} /> : list.isError && !list.data ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load the requests. Check your connection. <button className="ml-2 underline" onClick={() => void list.refetch()}>Try again</button></p>
          : rows.length === 0 ? <p className="text-sm text-muted">{view === "all" ? "No requests yet." : "You haven’t asked for any books yet."}</p> : (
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
                    {r.status !== "added" && <button className="text-link hover:underline" disabled={busy} aria-label={`Mark “${r.title}” as added`} onClick={() => answer.mutate({ id: r.id, status: "added", done: `Marked “${r.title}” as added.` })}>Mark as added</button>}
                    {r.status !== "declined" && <button className="text-link hover:underline" disabled={busy} aria-label={`Decline “${r.title}”`} onClick={async () => { const n = await askPrompt(`Add a note for the requester of “${r.title}” (optional)`, r.adminNote ?? ""); if (n !== null) answer.mutate({ id: r.id, status: "declined", adminNote: n, done: `Marked “${r.title}” as not available.` }); }}>Can’t add</button>}
                    {r.status !== "open" && <button className="text-muted hover:underline" disabled={busy} aria-label={`Reopen “${r.title}”`} onClick={() => answer.mutate({ id: r.id, status: "open", done: `Reopened “${r.title}”.` })}>Reopen</button>}
                    <button className="text-muted hover:underline" disabled={busy} aria-label={`Delete the request for “${r.title}”`} onClick={() => confirmThen(`Delete the request for “${r.title}”${r.requester ? ` from ${r.requester}` : ""}? It can’t be undone.`, () => withdraw.mutate({ id: r.id, done: `Deleted the request for “${r.title}”.` }), { confirmLabel: "Delete", danger: true })}>Delete</button>
                  </div>
                ) : r.status === "open" && (
                  <button className="min-h-10 rounded-md border border-line px-3 text-muted" disabled={busy} aria-label={`Withdraw your request for “${r.title}”`} onClick={() => confirmThen(`Withdraw your request for “${r.title}”?`, () => withdraw.mutate({ id: r.id, done: `Withdrew your request for “${r.title}”.` }), { confirmLabel: "Withdraw", danger: true })}>Withdraw</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
