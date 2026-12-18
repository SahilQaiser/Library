import { useEffect, useState, type FormEvent } from "react";
import { RowsSkeleton } from "../components/Skeleton";
import { confirmThen, askPrompt } from "../lib/dialog";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Book } from "../lib/api";
import { useAuth } from "../lib/auth";

interface Req { id: string; title: string; author: string | null; note: string | null; status: "open" | "added" | "declined"; adminNote: string | null; createdAt: number; requester?: string; bookId: string | null; bookTitle: string | null }

const badge: Record<Req["status"], string> = {
  open: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  added: "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200",
  declined: "bg-sunken text-muted",
};
const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 50);
const rows0 = (rows: Req[] | undefined, id: string) => rows?.find((r) => r.id === id);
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
  const [picking, setPicking] = useState<string | null>(null); // admin: the request being marked as added
  const [pickBook, setPickBook] = useState("");
  const [editing, setEditing] = useState<string | null>(null); // member: the request being reworded
  const [draft, setDraft] = useState({ title: "", author: "", note: "" });

  // Opening this page counts as having seen the answers (Home mentions answers you haven't seen yet).
  useEffect(() => { try { localStorage.setItem("requests.seen", String(Math.floor(Date.now() / 1000))); } catch { /* private mode */ } }, []);

  // While typing a title: is it already in the library?
  const [term, setTerm] = useState("");
  useEffect(() => { const h = window.setTimeout(() => setTerm(title.trim()), 400); return () => clearTimeout(h); }, [title]);
  const have = useQuery({ queryKey: ["request-check", term], enabled: term.length >= 3, queryFn: () => api<{ books: Book[] }>(`/api/books?q=${encodeURIComponent(term)}&limit=5`) });
  const found = term.length >= 3 ? have.data?.books ?? [] : [];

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
    mutationFn: (v: { id: string; status?: Req["status"]; adminNote?: string; bookId?: string; title?: string; author?: string; note?: string; done: string }) =>
      api(`/api/requests/${v.id}`, { method: "PATCH", json: { status: v.status, adminNote: v.adminNote, bookId: v.bookId, title: v.title, author: v.author, note: v.note } }),
    onMutate: start, onSuccess: (_r, v) => { setPicking(null); setEditing(null); say(v.done); }, onError: oops,
  });
  // for the admin's "which book is it?" list
  const pickTerm = picking ? rows0(list.data?.requests, picking)?.title ?? "" : "";
  const pickList = useQuery({ queryKey: ["request-pick", pickTerm], enabled: !!picking && pickTerm.length >= 2, queryFn: () => api<{ books: Book[] }>(`/api/books?q=${encodeURIComponent(pickTerm)}&limit=6`) });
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
        <div role="status" className={found.length ? "rounded-md border border-accent/40 bg-accent/10 p-3 text-sm" : "sr-only"}>
          {found.length > 0 && (
            <>
              <p className="font-medium">The library already has {found.length === 1 ? "a book" : "books"} like this. Is it {found.length === 1 ? "it" : "one of these"}?</p>
              <ul className="mt-1 space-y-0.5">{found.map((b) => <li key={b.id}><Link to={`/book/${b.id}`} dir="auto" className="text-link hover:underline">{b.title}</Link><span className="text-muted"> · {b.authors.join(", ") || "Unknown author"}</span></li>)}</ul>
              <p className="mt-1 text-muted">If it isn’t, go ahead and send your request.</p>
            </>
          )}
        </div>
        {view === "mine" && title.trim().length >= 3 && rows.some((r) => r.status === "open" && r.title.trim().toLowerCase() === title.trim().toLowerCase()) && (
          <p role="status" className="rounded-md bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">You already have a waiting request for this title. There is no need to send it again.</p>
        )}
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
                {r.status === "added" && r.bookId && <p><Link to={`/book/${r.bookId}`} dir="auto" className="font-medium text-link hover:underline">Open “{r.bookTitle}”</Link></p>}
                {r.adminNote && <p className="rounded bg-sunken px-2 py-1 text-muted">Admin: {r.adminNote}</p>}
                {picking === r.id && (
                  <div className="space-y-2 rounded-md border border-line bg-sunken/50 p-3">
                    <p className="font-medium">Which book is it? <span className="font-normal text-muted">So the person who asked gets a link.</span></p>
                    {pickList.isLoading ? <p className="text-muted">Looking…</p> : (
                      <fieldset className="space-y-1"><legend className="sr-only">Books that match “{r.title}”</legend>
                        {(pickList.data?.books ?? []).map((b) => (
                          <label key={b.id} className="flex items-center gap-2"><input type="radio" name={`pick-${r.id}`} checked={pickBook === b.id} onChange={() => setPickBook(b.id)} /><span dir="auto">{b.title} <span className="text-muted">· {b.authors.join(", ") || "Unknown author"}</span></span></label>
                        ))}
                        <label className="flex items-center gap-2"><input type="radio" name={`pick-${r.id}`} checked={pickBook === ""} onChange={() => setPickBook("")} /><span className="text-muted">{(pickList.data?.books ?? []).length ? "None of these" : "No match in the library"}: just mark it added</span></label>
                      </fieldset>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button className="btn !py-1.5" disabled={busy} onClick={() => answer.mutate({ id: r.id, status: "added", bookId: pickBook || undefined, done: `Marked “${r.title}” as added${pickBook ? " and linked the book" : ""}.` })}>Mark as added</button>
                      <button className="btn-ghost !py-1.5" onClick={() => setPicking(null)}>Cancel</button>
                      <Link to={`/upload`} className="btn-ghost !py-1.5">Upload it first</Link>
                    </div>
                  </div>
                )}
                {editing === r.id && (
                  <form className="space-y-2 rounded-md border border-line p-3" onSubmit={(e) => { e.preventDefault(); if (draft.title.trim()) answer.mutate({ id: r.id, title: draft.title, author: draft.author, note: draft.note, done: "Saved your changes." }); }}>
                    <input className="input" value={draft.title} maxLength={200} required aria-label="Title" onChange={(e) => setDraft({ ...draft, title: e.target.value })} autoFocus />
                    <input className="input" value={draft.author} maxLength={200} aria-label="Author (optional)" placeholder="Author (optional)" onChange={(e) => setDraft({ ...draft, author: e.target.value })} />
                    <textarea className="input" rows={2} value={draft.note} maxLength={1000} aria-label="Anything else (optional)" placeholder="Anything else (optional)" onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
                    <div className="flex gap-2"><button className="btn !py-1.5" disabled={busy || !draft.title.trim()}>Save</button><button type="button" className="btn-ghost !py-1.5" onClick={() => setEditing(null)}>Cancel</button></div>
                  </form>
                )}
                {view === "all" && isAdmin ? (
                  <div className="flex flex-wrap items-center gap-2 [&>button]:min-h-10 [&>button]:rounded-md [&>button]:border [&>button]:border-line [&>button]:px-3 [&>button]:text-sm">
                    {r.status !== "added" && <button className="text-link hover:underline" disabled={busy} aria-label={`Mark “${r.title}” as added`} aria-expanded={picking === r.id} onClick={() => { setPickBook(""); setPicking(picking === r.id ? null : r.id); }}>Mark as added…</button>}
                    {r.status !== "declined" && <button className="text-link hover:underline" disabled={busy} aria-label={`Decline “${r.title}”`} onClick={async () => { const n = await askPrompt(`Add a note for the requester of “${r.title}” (optional)`, r.adminNote ?? ""); if (n !== null) answer.mutate({ id: r.id, status: "declined", adminNote: n, done: `Marked “${r.title}” as not available.` }); }}>Can’t add</button>}
                    {r.status !== "open" && <button className="text-muted hover:underline" disabled={busy} aria-label={`Reopen “${r.title}”`} onClick={() => answer.mutate({ id: r.id, status: "open", done: `Reopened “${r.title}”.` })}>Reopen</button>}
                    <button className="text-muted hover:underline" disabled={busy} aria-label={`Delete the request for “${r.title}”`} onClick={() => confirmThen(`Delete the request for “${r.title}”${r.requester ? ` from ${r.requester}` : ""}? It can’t be undone.`, () => withdraw.mutate({ id: r.id, done: `Deleted the request for “${r.title}”.` }), { confirmLabel: "Delete", danger: true })}>Delete</button>
                  </div>
                ) : r.status === "open" && (
                  <div className="flex flex-wrap gap-2">
                  <button className="min-h-10 rounded-md border border-line px-3 text-muted" disabled={busy} aria-label={`Change your request for “${r.title}”`} onClick={() => { setDraft({ title: r.title, author: r.author ?? "", note: r.note ?? "" }); setEditing(editing === r.id ? null : r.id); }}>Edit</button>
                  <button className="min-h-10 rounded-md border border-line px-3 text-muted" disabled={busy} aria-label={`Withdraw your request for “${r.title}”`} onClick={() => confirmThen(`Withdraw your request for “${r.title}”?`, () => withdraw.mutate({ id: r.id, done: `Withdrew your request for “${r.title}”.` }), { confirmLabel: "Withdraw", danger: true })}>Withdraw</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
