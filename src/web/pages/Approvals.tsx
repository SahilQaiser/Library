import { useState } from "react";
import { RowsSkeleton } from "../components/Skeleton";
import { confirmThen } from "../lib/dialog";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { fmtBytes } from "./Storage";
import Cover from "../components/Cover";

interface Row { id: string; title: string; authors: string[]; format: string; sizeBytes: number; addedAt: number; language: string | null; uploader: string; uploaderId: string | null; hasCover: boolean; coverV: number; visibility: "public" | "premium" | "private"; description: string | null; similar: { id: string; title: string; waiting: boolean }[] }

const REASONS = ["We couldn’t verify where it came from.", "It is already in the library.", "It doesn’t fit what this library collects.", "The file is damaged or incomplete."];
const WHO: Record<Row["visibility"], string> = { public: "Everyone", premium: "Premium members", private: "Only the uploader and admins" };
const daysWaiting = (t: number) => Math.max(0, Math.floor((Date.now() / 1000 - t) / 86400));
const waited = (t: number) => { const d = daysWaiting(t); return d < 1 ? "Added today" : d === 1 ? "Waiting 1 day" : `Waiting ${d} days`; };
const LIMIT = 200; // the server never sends more than this at once
const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 50);

/** Uploads from non-admins wait here. Only the uploader and admins can see them until one is approved. */
export default function Approvals() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["approvals"], queryFn: () => api<{ books: Row[] }>("/api/admin/approvals") });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [declineFor, setDeclineFor] = useState<string[] | null>(null); // the uploads about to be declined, while you choose a reason
  const [reason, setReason] = useState("");
  const [looking, setLooking] = useState<Set<string>>(new Set()); // rows whose description is open
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const done = () => { setPicked(new Set()); for (const k of ["approvals", "approvals-count", "books", "bundles", "categories"]) qc.invalidateQueries({ queryKey: [k] }); };
  const say = (ok: boolean, text: string) => { setMsg({ ok, text }); focusSoon(ok ? "approvals-msg" : "approvals-err"); };
  const approve = useMutation({
    mutationFn: (ids: string[]) => api<{ approved: number }>("/api/admin/approvals/approve", { method: "POST", json: { bookIds: ids } }),
    onMutate: () => setMsg(null),
    onSuccess: (r) => { say(true, `Approved ${r.approved} book${r.approved === 1 ? "" : "s"}. Everyone who may see them now can.`); done(); },
    onError: (e: Error) => say(false, e.message),
  });
  // Declining removes the upload and tells the person who made it (with your reason, if you give one). In batches of 100.
  const reject = useMutation({
    mutationFn: async (v: { ids: string[]; reason: string }) => {
      let declined = 0;
      for (let i = 0; i < v.ids.length; i += 100) declined += (await api<{ declined: number }>("/api/admin/approvals/decline", { method: "POST", json: { bookIds: v.ids.slice(i, i + 100), reason: v.reason } })).declined;
      return { declined, asked: v.ids.length };
    },
    onMutate: () => setMsg(null),
    onSuccess: (r) => {
      setDeclineFor(null); setReason("");
      if (r.declined === r.asked) say(true, `Declined ${r.declined} upload${r.declined === 1 ? "" : "s"}. The people who uploaded ${r.declined === 1 ? "it" : "them"} will be told.`);
      else say(false, `Declined ${r.declined} of ${r.asked}. The rest were already answered. The list shows what is left.`);
      done();
    },
    onError: (e: Error) => { say(false, e.message); done(); },
  });
  const books = q.data?.books ?? [];
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const look = (id: string) => setLooking((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // "Select everything from this person": one chip per uploader (only when there is more than one)
  const uploaders = [...books.reduce((m, b) => m.set(b.uploaderId ?? b.uploader, { name: b.uploader, ids: [...(m.get(b.uploaderId ?? b.uploader)?.ids ?? []), b.id] }), new Map<string, { name: string; ids: string[] }>()).values()];
  const allOf = (ids: string[]) => ids.every((i) => picked.has(i));
  const pickOf = (ids: string[]) => setPicked((s) => { const n = new Set(s); const all = ids.every((i) => n.has(i)); for (const i of ids) { if (all) n.delete(i); else n.add(i); } return n; });
  const busy = approve.isPending || reject.isPending;
  const ids = (single?: string) => (single ? [single] : [...picked]);
  const titleOf = (id: string) => books.find((b) => b.id === id)?.title ?? "";
  const startDecline = (list: string[]) => { setReason(""); setDeclineFor(list); focusSoon("decline-panel"); };
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Waiting for approval</h1>
        <p className="mt-1 text-sm text-muted">Books added by people who aren’t admins. Until you approve one, only you and the person who uploaded it can see it. Open a book to check it first. The person who uploaded it is told whether it was approved or declined.</p>
      </div>
      <p id="approvals-msg" tabIndex={-1} role="status" className={msg?.ok ? "rounded-lg bg-green-500/10 p-3 text-sm text-green-800 outline-none dark:text-green-300" : "sr-only"}>{msg?.ok ? msg.text : ""}</p>
      {msg && !msg.ok && <p id="approvals-err" tabIndex={-1} role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-800 outline-none dark:text-red-300">{msg.text}</p>}
      {q.isLoading && <RowsSkeleton cover={false} />}
      {q.isError && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load the list. Check your connection. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>}
      {!q.isLoading && !q.isError && books.length === 0 && <div className="card px-6 py-12 text-center text-muted">Nothing is waiting. New uploads from members will show up here.</div>}
      {books.length >= LIMIT && <p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">This page shows the {LIMIT} oldest uploads that are waiting. There may be more: approve or decline some and the rest will appear.</p>}
      {declineFor && (
        <section id="decline-panel" tabIndex={-1} aria-labelledby="decline-h" className="card space-y-3 border-red-500/40 p-4 outline-none">
          <h2 id="decline-h" className="font-serif text-lg font-bold">Decline {declineFor.length === 1 ? `“${titleOf(declineFor[0]!)}”` : `${declineFor.length} uploads`}?</h2>
          <p className="text-sm text-muted">{declineFor.length === 1 ? "The upload is removed and its file deleted." : "The uploads are removed and their files deleted."} This can’t be undone. {declineFor.length === 1 ? "The person who uploaded it" : "Each uploader"} is told, with the reason below if you give one.</p>
          {declineFor.length > 1 && declineFor.length <= 4 && <ul className="list-disc pl-5 text-sm">{declineFor.map((i) => <li key={i} dir="auto">{titleOf(i)}</li>)}</ul>}
          <div className="flex flex-wrap gap-2" role="group" aria-label="Common reasons">
            {REASONS.map((t) => <button key={t} type="button" aria-pressed={reason === t} className={`tap rounded-full border px-3 py-1 text-left text-sm ${reason === t ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`} onClick={() => setReason(t)}>{t}</button>)}
          </div>
          <textarea className="input" rows={2} value={reason} maxLength={300} aria-label="Reason shown to the uploader (optional)" placeholder="Or write your own (optional)" onChange={(e) => setReason(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <button className="btn !bg-red-700 !border-red-700 text-white" disabled={busy} onClick={() => reject.mutate({ ids: declineFor, reason })}>{reject.isPending ? "Declining…" : `Decline ${declineFor.length === 1 ? "this upload" : `${declineFor.length} uploads`}`}</button>
            <button className="btn-ghost" onClick={() => setDeclineFor(null)}>Keep them waiting</button>
          </div>
        </section>
      )}
      {books.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <button className="tap rounded px-1 text-link hover:underline" onClick={() => setPicked(new Set(books.map((b) => b.id)))}>Select all {books.length}</button>
          {picked.size > 0 && <button className="tap rounded px-1 text-muted hover:underline" onClick={() => setPicked(new Set())}>Clear</button>}
          <span className="text-muted" role="status">{picked.size} selected</span>
        </div>
      )}
      {uploaders.length > 1 && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Select by uploader">
          <span className="text-sm text-muted">Select by person:</span>
          {uploaders.map((u) => (
            <button key={u.name + u.ids[0]} aria-pressed={allOf(u.ids)} onClick={() => pickOf(u.ids)}
              className={`tap rounded-full border px-3 py-1 text-sm ${allOf(u.ids) ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>{u.name} <span className="tabular-nums opacity-75">{u.ids.length}</span></button>
          ))}
        </div>
      )}
      <ul className="space-y-2">
        {books.map((b) => (
          <li key={b.id} className="card flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
            <label className="tap -m-2 grid shrink-0 place-items-center p-2">
              <input type="checkbox" className="h-5 w-5 accent-[var(--c-accent)]" checked={picked.has(b.id)} onChange={() => toggle(b.id)} aria-label={`Select ${b.title}`} />
            </label>
            <Cover book={b} className="w-11 shrink-0" />
            <div className="min-w-0 flex-1 basis-56">
              <Link to={`/book/${b.id}`} dir="auto" className="line-clamp-1 font-medium text-link hover:underline">{b.title}</Link>
              <div dir="auto" className="line-clamp-1 text-xs text-muted">{b.authors.join(", ") || "Unknown author"}{b.language ? ` · ${b.language}` : ""}</div>
              <div className="text-xs text-muted">{b.format.toUpperCase()} · {fmtBytes(b.sizeBytes)} · from {b.uploader}</div>
              <div className="mt-0.5 text-xs"><span className={daysWaiting(b.addedAt) >= 7 ? "font-medium text-amber-700 dark:text-amber-400" : "text-muted"}>{waited(b.addedAt)}</span><span className="text-muted"> · Once approved, visible to: {WHO[b.visibility]}</span></div>
              {b.similar.length > 0 && (
                <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                  Looks like {b.similar.map((o, k) => <span key={o.id}>{k ? ", " : ""}<Link to={`/book/${o.id}`} className="underline">“{o.title}”</Link>{o.waiting ? " (also waiting)" : " (already in the library)"}</span>)}
                </p>
              )}
              <button className="tap -ml-1 rounded px-1 text-xs text-link hover:underline" aria-expanded={looking.has(b.id)} aria-controls={`desc-${b.id}`} onClick={() => look(b.id)}>{looking.has(b.id) ? "Hide description" : "Read description"}<span className="sr-only"> of {b.title}</span></button>
              {looking.has(b.id) && <p id={`desc-${b.id}`} dir="auto" className="mt-1 whitespace-pre-line rounded-md bg-sunken p-2 text-xs text-muted">{b.description || "This book has no description."}</p>}
            </div>
            <div className="flex gap-2">
              <button className="btn !py-1.5" disabled={busy} aria-label={`Approve ${b.title}`} onClick={() => approve.mutate([b.id])}>Approve</button>
              <button className="btn-ghost !py-1.5 text-red-700 dark:text-red-400" disabled={busy} aria-label={`Decline ${b.title}`} onClick={() => startDecline([b.id])}>Decline…</button>
            </div>
          </li>
        ))}
      </ul>
      {picked.size > 0 && (
        <div className="sticky bottom-[calc(3.75rem+env(safe-area-inset-bottom)+0.5rem)] z-30 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface/95 p-3 shadow-xl backdrop-blur sm:bottom-3" role="group" aria-label="Actions for the selected uploads">
          <span aria-hidden className="mr-auto text-sm font-medium">{picked.size} selected</span>
          <button className="btn !py-1.5" disabled={busy} onClick={() => approve.mutate(ids())}>{approve.isPending ? "Approving…" : "Approve selected"}</button>
          <button className="btn-ghost !py-1.5 text-red-700 dark:text-red-400" disabled={busy} onClick={() => startDecline(ids())}>{reject.isPending ? "Declining…" : "Decline selected…"}</button>
        </div>
      )}
    </div>
  );
}
