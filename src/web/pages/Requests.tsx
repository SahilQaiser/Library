import { useEffect, useRef, useState, type FormEvent } from "react";
import { RowsSkeleton } from "../components/Skeleton";
import { confirmThen } from "../lib/dialog";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Book } from "../lib/api";
import { useAuth } from "../lib/auth";

interface Req { id: string; title: string; author: string | null; note: string | null; status: "open" | "added" | "declined"; adminNote: string | null; createdAt: number; updatedAt: number; others?: number; requester?: string; bookId: string | null; bookTitle: string | null; matches?: { id: string; title: string; authors: string[] }[] }

const badge: Record<Req["status"], string> = {
  open: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  added: "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200",
  declined: "bg-sunken text-muted",
};
const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 50);
/** The same book asked for in slightly different words ("The Hobbit" / "hobbit") counts as one. */
const keyOf = (r: Req) => `${r.status}|${r.title.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/^(the|a|an) /, "")}`;
const REASONS = ["We couldn’t find a digital copy.", "It is already in the library.", "It doesn’t fit what this library collects.", "We’ll try again later."];
const rows0 = (rows: Req[] | undefined, id: string) => rows?.find((r) => r.id === id);
const waited = (r: Req, nowSec: number) => Math.max(0, Math.floor((nowSec - r.createdAt) / 86400));
const waitText = (d: number) => d < 1 ? "waiting since today" : d === 1 ? "waiting 1 day" : d < 60 ? `waiting ${d} days` : `waiting ${Math.round(d / 30)} months`;
const label: Record<Req["status"], string> = { open: "Waiting", added: "Added to the library", declined: "Not available" };

function WaitTag({ d, hot }: { d: number; hot: boolean }) {
  return <span className={hot ? "font-medium text-amber-800 dark:text-amber-300" : ""}> · {waitText(d)}{hot ? " (the longest)" : ""}</span>;
}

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
  const [declining, setDeclining] = useState<string | null>(null); // admin: the request being declined, with a reason to pick or write
  const [reason, setReason] = useState("");
  const [filter, setFilter] = useState<"open" | Req["status"] | "all">("open");
  const [search, setSearch] = useState("");
  const [formOpen, setFormOpen] = useState(!isAdmin || !!params.get("title")); // an admin mostly answers; asking for a book is one click away
  const [order, setOrder] = useState<"most" | "oldest" | "newest">("most");
  const [sel, setSel] = useState<Set<string>>(new Set()); // admin: ticked cards (by their first request)
  const [bulkDeclining, setBulkDeclining] = useState(false);
  const [bulkReason, setBulkReason] = useState("");

  const seenBefore = useRef(((): number => { try { return Number(localStorage.getItem("requests.seen")) || 0; } catch { return 0; } })()); // when the answers were last looked at, before this visit
  const [showOld, setShowOld] = useState(false);
  // Opening this page counts as having seen the answers (Home mentions answers you haven't seen yet).
  useEffect(() => { try { localStorage.setItem("requests.seen", String(Math.floor(Date.now() / 1000))); } catch { /* private mode */ } }, []);

  // While typing a title: is it already in the library?
  const [term, setTerm] = useState("");
  useEffect(() => { const h = window.setTimeout(() => setTerm(title.trim()), 400); return () => clearTimeout(h); }, [title]);
  const have = useQuery({ queryKey: ["request-check", term], enabled: term.length >= 3, queryFn: () => api<{ books: Book[] }>(`/api/books?q=${encodeURIComponent(term)}&limit=6`) });
  const foundAll = term.length >= 3 ? have.data?.books ?? [] : [];
  const found = foundAll.slice(0, 5);
  const moreFound = foundAll.length > 5;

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
    // one answer can cover several people who asked for the same book
    mutationFn: async (v: { ids: string[]; status?: Req["status"]; adminNote?: string; bookId?: string; title?: string; author?: string; note?: string; done: string }) => {
      for (const id of v.ids) await api(`/api/requests/${id}`, { method: "PATCH", json: { status: v.status, adminNote: v.adminNote, bookId: v.bookId, title: v.title, author: v.author, note: v.note } });
    },
    onMutate: start, onSuccess: (_r, v) => { setPicking(null); setEditing(null); setDeclining(null); setSel(new Set()); setBulkDeclining(false); say(v.done); }, onError: oops,
  });
  // for the admin's "which book is it?" list
  const pickTerm = picking ? rows0(list.data?.requests, picking)?.title ?? "" : "";
  const pickList = useQuery({ queryKey: ["request-pick", pickTerm], enabled: !!picking && pickTerm.length >= 2, queryFn: () => api<{ books: Book[] }>(`/api/books?q=${encodeURIComponent(pickTerm)}&limit=6`) });
  const withdraw = useMutation({
    mutationFn: async (v: { ids: string[]; done: string }) => { for (const id of v.ids) await api(`/api/requests/${id}`, { method: "DELETE" }); },
    onMutate: start, onSuccess: (_r, v) => say(v.done), onError: oops,
  });
  const busy = answer.isPending || withdraw.isPending;

  const submit = (e: FormEvent) => { e.preventDefault(); setSent(false); if (title.trim()) create.mutate(); };
  const rows = list.data?.requests ?? [];
  // admin view: filter by status and search, then fold repeats of the same book into one card
  const adminView = view === "all" && isAdmin;
  const count = (st: Req["status"]) => rows.filter((r) => r.status === st).length;
  const q = search.trim().toLowerCase();
  const shown = rows.filter((r) => (!adminView || filter === "all" || (filter === "open" ? r.status === "open" : r.status === filter)) && (!q || `${r.title} ${r.author ?? ""} ${r.requester ?? ""}`.toLowerCase().includes(q)));
  const groups: Req[][] = [];
  if (adminView) { const at = new Map<string, Req[]>(); for (const r of shown) { const k = keyOf(r); const g = at.get(k); if (g) g.push(r); else { const n = [r]; at.set(k, n); groups.push(n); } } }
  else for (const r of shown) groups.push([r]);
  const firstAt = (g: Req[]) => Math.min(...g.map((x) => x.createdAt));
  const lastAt = (g: Req[]) => Math.max(...g.map((x) => x.createdAt));
  if (adminView) groups.sort((a, b) => order === "most" ? b.length - a.length || firstAt(a) - firstAt(b) : order === "oldest" ? firstAt(a) - firstAt(b) : lastAt(b) - lastAt(a));
  const nowSec = Math.floor(Date.now() / 1000);
  const isNew = (r: Req) => !adminView && r.status !== "open" && r.updatedAt > seenBefore.current;
  const isOld = (r: Req) => !adminView && r.status !== "open" && !isNew(r) && nowSec - r.updatedAt > 14 * 86400; // answered a while ago and already seen
  const older = groups.filter((g) => isOld(g[0]!)).length;
  const visible = showOld ? groups : groups.filter((g) => !isOld(g[0]!));
  const oldestOpen = adminView ? Math.max(0, ...groups.filter((g) => g[0]!.status === "open").map((g) => waited({ createdAt: firstAt(g) } as Req, nowSec))) : 0;
  const chosen = groups.filter((g) => sel.has(g[0]!.id));
  const chosenIds = chosen.flatMap((g) => g.map((x) => x.id));
  const people = chosenIds.length;
  const toggleSel = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">{isAdmin ? "Book requests" : "Request a book"}</h1>
        <p className="mt-1 max-w-prose text-sm text-muted">{isAdmin ? "What members have asked for, and your answers. Requests for the same book are grouped together." : "Can’t find your favorite book? Tell us what you’re looking for and the library admins will try to add it."}</p>
        {!isAdmin && <p className="mt-1 max-w-prose text-sm text-muted">The admins see your request here and answer it. When a book is added you’ll get a link to it, and if it can’t be added you’ll see why. You’ll see the answer on this page and on the Home page. You can have up to 20 waiting requests, and you can change or withdraw one while it’s waiting.</p>}
        {isAdmin && !formOpen && <button className="btn-ghost tap mt-2" aria-expanded={false} onClick={() => { setFormOpen(true); focusSoon("req-title"); }}>Ask for a book myself</button>}
      </div>

      {formOpen && <form onSubmit={submit} className="card space-y-3 p-5">
        <label className="block text-sm"><span className="text-muted">Title</span>
          <input id="req-title" className="input mt-1" value={title} maxLength={200} required onChange={(e) => { setTitle(e.target.value); setSent(false); }} /></label>
        <div role="status" className={found.length ? "rounded-md border border-accent/40 bg-accent/10 p-3 text-sm" : "sr-only"}>
          {found.length > 0 && (
            <>
              <p className="font-medium">The library already has {found.length === 1 ? "a book" : "books"} like this. Is it {found.length === 1 ? "it" : "one of these"}?</p>
              <ul className="mt-1 space-y-0.5">{found.map((b) => <li key={b.id}><Link to={`/book/${b.id}`} dir="auto" className="text-link hover:underline">{b.title}</Link><span className="text-muted"> · {b.authors.join(", ") || "Unknown author"}</span></li>)}</ul>
              {moreFound && <p className="mt-1"><Link to={`/books?q=${encodeURIComponent(term)}`} className="text-link underline">See all matches in the library</Link></p>}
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
          {isAdmin && <button type="button" className="btn-ghost ml-auto" onClick={() => setFormOpen(false)}>Hide</button>}
        </div>
      </form>}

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
        {adminView && rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Show requests that are">
              {([["open", `Waiting ${count("open")}`], ["added", `Added ${count("added")}`], ["declined", `Not available ${count("declined")}`], ["all", `All ${rows.length}`]] as const).map(([id, text]) => (
                <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)} className={`tap rounded-full border px-3 py-1 text-sm ${filter === id ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>{text}</button>
              ))}
            </div>
            <input className="input !w-auto min-w-0 flex-1 !py-1.5 text-sm sm:max-w-xs" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search title, author or person" aria-label="Search requests" />
            <label className="flex items-center gap-2 text-sm text-muted">Order
              <select className="input !w-auto !py-1.5" value={order} onChange={(e) => setOrder(e.target.value as typeof order)}>
                <option value="most">Asked by most people</option><option value="oldest">Waiting longest</option><option value="newest">Newest first</option>
              </select>
            </label>
            <span role="status" className="text-sm text-muted">{filter !== "all" || q ? `${groups.length} shown` : ""}</span>
          </div>
        )}
        {adminView && groups.length > 1 && (
          <p className="text-sm"><button className="text-link underline" onClick={() => setSel(chosen.length === groups.length ? new Set() : new Set(groups.map((g) => g[0]!.id)))}>{chosen.length === groups.length ? "Clear selection" : "Select all shown"}</button></p>
        )}
        {adminView && chosen.length > 0 && (
          <div className="sticky top-2 z-10 space-y-2 rounded-lg border border-line bg-surface p-3 text-sm shadow-md" role="group" aria-label="Selected requests">
            <div className="flex flex-wrap items-center gap-2">
              <span aria-live="polite" className="font-medium">{chosen.length} {chosen.length === 1 ? "book" : "books"} selected ({people} {people === 1 ? "request" : "requests"})</span>
              <button className="btn !py-1.5" disabled={busy} onClick={() => confirmThen(`Mark ${chosen.length} ${chosen.length === 1 ? "book" : "books"} as added?\n\n${chosen.slice(0, 8).map((g) => `• ${g[0]!.title}`).join("\n")}${chosen.length > 8 ? `\n…and ${chosen.length - 8} more` : ""}\n\nNo book is linked. To link one, answer each request on its own.`, () => answer.mutate({ ids: chosenIds, status: "added", done: `Marked ${chosen.length} ${chosen.length === 1 ? "book" : "books"} as added.` }), { confirmLabel: "Mark as added" })}>Mark as added</button>
              <button className="btn-ghost !py-1.5" disabled={busy} aria-expanded={bulkDeclining} onClick={() => { setBulkDeclining((v) => !v); setBulkReason(""); }}>Can’t add…</button>
              <button className="btn-ghost !py-1.5" disabled={busy} onClick={() => answer.mutate({ ids: chosenIds, status: "open", done: `Reopened ${chosen.length} ${chosen.length === 1 ? "book" : "books"}.` })}>Reopen</button>
              <button className="btn-ghost !py-1.5" onClick={() => { setSel(new Set()); setBulkDeclining(false); }}>Clear</button>
            </div>
            {bulkDeclining && (
              <div className="space-y-2 rounded-md border border-line bg-sunken/50 p-3">
                <p className="font-medium">Why can’t they be added? <span className="font-normal text-muted">Everyone who asked will see this.</span></p>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Common reasons">
                  {REASONS.map((t) => <button key={t} type="button" aria-pressed={bulkReason === t} className={`tap rounded-full border px-3 py-1 text-left text-sm ${bulkReason === t ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`} onClick={() => setBulkReason(t)}>{t}</button>)}
                </div>
                <textarea className="input" rows={2} value={bulkReason} maxLength={500} aria-label="Reason shown to the requesters (optional)" placeholder="Or write your own (optional)" onChange={(e) => setBulkReason(e.target.value)} />
                <button className="btn !py-1.5" disabled={busy} onClick={() => answer.mutate({ ids: chosenIds, status: "declined", adminNote: bulkReason, done: `Marked ${chosen.length} ${chosen.length === 1 ? "book" : "books"} as not available.` })}>Can’t add these {chosen.length}</button>
              </div>
            )}
          </div>
        )}
        {list.isLoading ? <RowsSkeleton cover={false} /> : list.isError && !list.data ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load the requests. Check your connection. <button className="ml-2 underline" onClick={() => void list.refetch()}>Try again</button></p>
          : rows.length === 0 ? <p className="text-sm text-muted">{view === "all" ? "No requests yet." : "You haven’t asked for any books yet."}</p>
          : visible.length === 0 ? <p className="text-sm text-muted">{older ? "Nothing is waiting and there are no new answers." : "Nothing matches."}{adminView && filter === "open" && !q ? " No requests are waiting." : ""}</p> : (
          <ul aria-label={view === "all" ? "All requests" : "Your requests"} className="divide-y divide-line rounded-lg border border-line bg-surface">
            {visible.map((g) => { const r = g[0]!; const ids = g.map((x) => x.id); const many = g.length > 1; return (
              <li key={r.id} className="space-y-2 p-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  {adminView && <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-[var(--c-accent)]" checked={sel.has(r.id)} onChange={() => toggleSel(r.id)} aria-label={`Select “${r.title}”${many ? ` (${g.length} people)` : ""}`} />}
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{r.title}{r.author ? <span className="font-normal text-muted"> · {r.author}</span> : null}</div>
                    {r.note && <p className="mt-0.5 whitespace-pre-line text-muted">{r.note}</p>}
                    <div className="mt-0.5 text-xs text-muted">{many ? <><strong className="font-medium text-ink">{g.length} people asked for this</strong> · {g.map((x) => x.requester).filter(Boolean).join(", ")} · first on {new Date(Math.min(...g.map((x) => x.createdAt)) * 1000).toLocaleDateString()}{r.status === "open" && <WaitTag d={waited({ createdAt: firstAt(g) } as Req, nowSec)} hot={oldestOpen >= 14 && waited({ createdAt: firstAt(g) } as Req, nowSec) === oldestOpen} />}</> : <>{r.requester ? `${r.requester} · ` : ""}{new Date(r.createdAt * 1000).toLocaleDateString()}{r.status === "open" && <WaitTag d={waited(r, nowSec)} hot={oldestOpen >= 14 && waited(r, nowSec) === oldestOpen} />}</>}</div>
                  </div>
                  <span className="flex shrink-0 items-center gap-1.5">{isNew(r) && <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-on-accent">New</span>}<span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${badge[r.status]}`}>{label[r.status]}</span></span>
                </div>
                {adminView && r.status === "open" && picking !== r.id && !!r.matches?.length && (
                  <div className="rounded-md border border-accent/40 bg-accent/10 p-2">
                    <p className="font-medium">This may already be in the library:</p>
                    <ul className="mt-1 space-y-1">
                      {r.matches.map((m) => (
                        <li key={m.id} className="flex flex-wrap items-center gap-2">
                          <Link to={`/book/${m.id}`} dir="auto" className="text-link hover:underline">{m.title}</Link><span className="text-muted">· {m.authors.join(", ") || "Unknown author"}</span>
                          <button className="btn-ghost !py-1" disabled={busy} aria-label={`Mark “${r.title}” as added and link “${m.title}”`} onClick={() => answer.mutate({ ids, status: "added", bookId: m.id, done: `Marked “${r.title}” as added${many ? ` for ${g.length} people` : ""} and linked “${m.title}”.` })}>It’s this one</button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {r.status === "added" && r.bookId && <p><Link to={`/book/${r.bookId}`} dir="auto" className="font-medium text-link hover:underline">Open “{r.bookTitle}”</Link></p>}
                {!adminView && r.status === "open" && !!r.others && <p className="text-muted">{r.others === 1 ? "1 other person is" : `${r.others} other people are`} also waiting for this book.</p>}
                {r.adminNote && <p className="rounded bg-sunken px-2 py-1 text-muted">{adminView ? "Admin: " : r.status === "declined" ? "Why it wasn’t added: " : "Note from the admins: "}{r.adminNote}</p>}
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
                      <button className="btn !py-1.5" disabled={busy} onClick={() => answer.mutate({ ids, status: "added", bookId: pickBook || undefined, done: `Marked “${r.title}” as added${many ? ` for ${g.length} people` : ""}${pickBook ? " and linked the book" : ""}.` })}>Mark as added{many ? ` for all ${g.length}` : ""}</button>
                      <button className="btn-ghost !py-1.5" onClick={() => setPicking(null)}>Cancel</button>
                      <Link to={`/upload`} className="btn-ghost !py-1.5">Upload it first</Link>
                    </div>
                  </div>
                )}
                {editing === r.id && (
                  <form className="space-y-2 rounded-md border border-line p-3" onSubmit={(e) => { e.preventDefault(); if (draft.title.trim()) answer.mutate({ ids: [r.id], title: draft.title, author: draft.author, note: draft.note, done: "Saved your changes." }); }}>
                    <input className="input" value={draft.title} maxLength={200} required aria-label="Title" onChange={(e) => setDraft({ ...draft, title: e.target.value })} autoFocus />
                    <input className="input" value={draft.author} maxLength={200} aria-label="Author (optional)" placeholder="Author (optional)" onChange={(e) => setDraft({ ...draft, author: e.target.value })} />
                    <textarea className="input" rows={2} value={draft.note} maxLength={1000} aria-label="Anything else (optional)" placeholder="Anything else (optional)" onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
                    <div className="flex gap-2"><button className="btn !py-1.5" disabled={busy || !draft.title.trim()}>Save</button><button type="button" className="btn-ghost !py-1.5" onClick={() => setEditing(null)}>Cancel</button></div>
                  </form>
                )}
                {declining === r.id && (
                  <div className="space-y-2 rounded-md border border-line bg-sunken/50 p-3">
                    <p className="font-medium">Why can’t it be added? <span className="font-normal text-muted">{many ? `All ${g.length} people will see this.` : "The person who asked will see this."}</span></p>
                    <div className="flex flex-wrap gap-2" role="group" aria-label="Common reasons">
                      {REASONS.map((t) => <button key={t} type="button" aria-pressed={reason === t} className={`tap rounded-full border px-3 py-1 text-left text-sm ${reason === t ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`} onClick={() => setReason(t)}>{t}</button>)}
                    </div>
                    <textarea className="input" rows={2} value={reason} maxLength={500} aria-label="Reason shown to the requester (optional)" placeholder="Or write your own (optional)" onChange={(e) => setReason(e.target.value)} />
                    <div className="flex gap-2">
                      <button className="btn !py-1.5" disabled={busy} onClick={() => answer.mutate({ ids, status: "declined", adminNote: reason, done: `Marked “${r.title}” as not available${many ? ` for ${g.length} people` : ""}.` })}>Can’t add{many ? ` for all ${g.length}` : ""}</button>
                      <button className="btn-ghost !py-1.5" onClick={() => setDeclining(null)}>Cancel</button>
                    </div>
                  </div>
                )}
                {view === "all" && isAdmin ? (
                  <div className="flex flex-wrap items-center gap-2 [&>button]:min-h-10 [&>button]:rounded-md [&>button]:border [&>button]:border-line [&>button]:px-3 [&>button]:text-sm">
                    {r.status === "open" && <Link to={`/upload?request=${ids.join(",")}`} className="inline-flex min-h-10 items-center rounded-md border border-line px-3 text-sm text-link hover:underline" aria-label={`Add the book “${r.title}”${many ? ` for all ${g.length} people` : ""}: upload it`}>Add this book</Link>}
                    {!many && <button className="text-link hover:underline" disabled={busy} aria-label={`Edit the wording of “${r.title}”`} aria-expanded={editing === r.id} onClick={() => { setDraft({ title: r.title, author: r.author ?? "", note: r.note ?? "" }); setEditing(editing === r.id ? null : r.id); }}>Edit wording</button>}
                    {r.status !== "added" && <button className="text-link hover:underline" disabled={busy} aria-label={`Mark “${r.title}” as added`} aria-expanded={picking === r.id} onClick={() => { setPickBook(""); setPicking(picking === r.id ? null : r.id); }}>Mark as added…</button>}
                    {r.status !== "declined" && <button className="text-link hover:underline" disabled={busy} aria-label={`Decline “${r.title}”`} aria-expanded={declining === r.id} onClick={() => { setReason(r.adminNote ?? ""); setDeclining(declining === r.id ? null : r.id); }}>Can’t add…</button>}
                    {r.status !== "open" && <button className="text-muted hover:underline" disabled={busy} aria-label={`Reopen “${r.title}”`} onClick={() => answer.mutate({ ids, status: "open", done: `Reopened “${r.title}”${many ? ` for ${g.length} people` : ""}.` })}>Reopen{many ? ` all ${g.length}` : ""}</button>}
                    <button className="text-muted hover:underline" disabled={busy} aria-label={`Delete the request for “${r.title}”`} onClick={() => confirmThen(`Delete ${many ? `all ${g.length} requests` : "the request"} for “${r.title}”${!many && r.requester ? ` from ${r.requester}` : ""}? It disappears for the member too, and it can’t be undone.`, () => withdraw.mutate({ ids, done: `Deleted ${many ? `${g.length} requests` : "the request"} for “${r.title}”.` }), { confirmLabel: "Delete", danger: true })}>Delete{many ? ` all ${g.length}` : ""}</button>
                  </div>
                ) : r.status === "open" && (
                  <div className="flex flex-wrap gap-2">
                  <button className="min-h-10 rounded-md border border-line px-3 text-muted" disabled={busy} aria-label={`Change your request for “${r.title}”`} onClick={() => { setDraft({ title: r.title, author: r.author ?? "", note: r.note ?? "" }); setEditing(editing === r.id ? null : r.id); }}>Edit</button>
                  <button className="min-h-10 rounded-md border border-line px-3 text-muted" disabled={busy} aria-label={`Withdraw (remove) your request for “${r.title}”`} onClick={() => confirmThen(`Withdraw your request for “${r.title}”?`, () => withdraw.mutate({ ids: [r.id], done: `Withdrew your request for “${r.title}”.` }), { confirmLabel: "Withdraw", danger: true })}>Withdraw</button>
                  </div>
                )}
              </li>
            ); })}
          </ul>
        )}
        {older > 0 && <button className="text-sm text-link underline" aria-expanded={showOld} onClick={() => setShowOld((v) => !v)}>{showOld ? "Hide older answers" : `Show older answers (${older})`}</button>}
      </section>
    </div>
  );
}
