import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { RowsSkeleton } from "../components/Skeleton";
import { Link, useSearchParams } from "react-router-dom";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { confirmThen } from "../lib/dialog";
import { HL_COLORS, HL_NAMES, type Highlight, type HlColor } from "../lib/highlights";
import QuoteShare from "../components/QuoteShare";
import Menu from "../components/Menu";
import { item as menuItem } from "../components/NavIcon";

type Item = Highlight & { bookTitle: string; bookAuthors: string[] };
interface Page { highlights: Item[]; next: string | null }
type Entry = { id: string; bookId: string; body: string; percent: number | null; createdAt: number; updatedAt: number; bookTitle: string; bookAuthors: string[] };
interface JPage { entries: Entry[]; next: string | null }

const monthOf = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { month: "long", year: "numeric" });
/** Items are already newest first, so a new heading starts whenever the month changes. */
function byMonth<T>(list: T[], at: (x: T) => number): { label: string; rows: T[] }[] {
  const out: { label: string; rows: T[] }[] = [];
  for (const x of list) {
    const label = monthOf(at(x));
    const last = out[out.length - 1];
    if (last && last.label === label) last.rows.push(x); else out.push({ label, rows: [x] });
  }
  return out;
}
const dayOf = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
const actionBtn = "tap rounded px-2 text-link hover:underline";

/** Wraps the search term in <mark> so you can see why a row matched. */
function Hl({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>;
  const re = new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi");
  return <>{text.split(re).map((part, i) => i % 2 ? <mark key={i} className="rounded-sm bg-yellow-200 px-0.5 text-black">{part}</mark> : part)}</>;
}

/** Long text is cut to a few lines; this says whether it was cut, so we only offer "Show more" when it helps. */
function useClamp(dep: string) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => { const el = ref.current; if (el && !open) setCut(el.scrollHeight > el.clientHeight + 1); }, [dep, open]);
  return { ref, open, setOpen, cut };
}
const moreBtn = "tap ml-3 mb-1 rounded px-1 text-xs text-link hover:underline";

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

function HighlightRow({ h, filtered, onlyThisBook, term }: { h: Item; filtered: boolean; onlyThisBook: (id: string) => void; term: string }) {
  const qc = useQueryClient();
  const clamp = useClamp(h.text ?? "");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(h.note ?? "");
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const [pic, setPic] = useState(false);
  const refresh = () => { for (const k of ["notes", "highlights", "highlight-daily"]) void qc.invalidateQueries({ queryKey: [k] }); };
  const patch = useMutation({
    mutationFn: (v: { color?: HlColor; note?: string }) => api(`/api/highlights/${h.id}`, { method: "PATCH", json: v }),
    onSuccess: () => { setEditing(false); setErr(""); refresh(); }, onError: (e: Error) => setErr(e.message),
  });
  const del = useMutation({
    mutationFn: () => api(`/api/highlights/${h.id}`, { method: "DELETE" }),
    onSuccess: refresh, onError: (e: Error) => setErr(e.message),
  });
  const copy = async () => {
    const text = `${h.text ? `“${h.text}”\n` : ""}— ${h.bookTitle}${h.bookAuthors.length ? `, ${h.bookAuthors.join(", ")}` : ""}${h.note ? `\nNote: ${h.note}` : ""}`;
    if (await copyText(text)) { setCopied(true); window.setTimeout(() => setCopied(false), 2000); }
  };
  return (
    <li className="card overflow-hidden">
      <Link to={`/read/${h.bookId}?hl=${h.id}`} className="block border-l-4 px-4 py-3 hover:bg-sunken" style={{ borderColor: HL_COLORS[h.color] }}>
        {h.text && <p ref={clamp.ref} dir="auto" className={`leading-snug ${clamp.open ? "" : "line-clamp-4"}`}><Hl text={h.text} term={term} /></p>}
        {h.note && !editing && <p dir="auto" className="mt-1.5 whitespace-pre-line text-sm italic text-muted"><Hl text={h.note} term={term} /></p>}
      </Link>
      {(clamp.cut || clamp.open) && <button type="button" className={moreBtn} aria-expanded={clamp.open} onClick={() => clamp.setOpen(!clamp.open)}>{clamp.open ? "Show less" : "Show more"}</button>}
      {editing && (
        <form className="space-y-2 border-t border-line px-4 py-3" onSubmit={(e) => { e.preventDefault(); patch.mutate({ note: draft }); }}>
          <textarea className="input min-h-20" dir="auto" maxLength={2000} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Your note on this passage" autoFocus />
          <div className="flex gap-2"><button className="btn !py-1.5" disabled={patch.isPending}>{patch.isPending ? "Saving…" : "Save note"}</button><button type="button" className="btn-ghost !py-1.5" onClick={() => { setEditing(false); setDraft(h.note ?? ""); }}>Cancel</button></div>
        </form>
      )}
      <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2 text-xs text-muted">
        <Link to={`/book/${h.bookId}`} dir="auto" className="min-w-0 truncate font-medium hover:underline"><Hl text={h.bookTitle} term={term} /></Link>
        <span className="flex shrink-0 items-center gap-2"><span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: HL_COLORS[h.color] }} aria-hidden /><span className="capitalize">{h.color}<span className="sr-only"> highlight</span></span></span><span>{dayOf(h.updatedAt)}</span></span>
      </div>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1 border-t border-line px-2 py-1 text-xs">
        {!editing && <button className={actionBtn} onClick={() => { setDraft(h.note ?? ""); setEditing(true); }}>{h.note ? "Edit note" : "Add note"}</button>}
        <span className="flex items-center gap-1 px-1" role="group" aria-label="Highlight colour">
          {HL_NAMES.map((c) => (
            <button key={c} type="button" className="tap grid place-items-center rounded-full" aria-label={`Change colour to ${c}`} aria-pressed={h.color === c} disabled={patch.isPending} onClick={() => h.color !== c && patch.mutate({ color: c })}>
              <span className={`h-4 w-4 rounded-full ${h.color === c ? "ring-2 ring-ink ring-offset-1 ring-offset-surface" : ""}`} style={{ background: HL_COLORS[c] }} />
            </button>
          ))}
        </span>
        <button className={actionBtn} onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</button>
        {h.text && <button className={actionBtn} onClick={() => setPic(true)}>Share picture</button>}
        {!filtered && <button className={actionBtn} onClick={() => onlyThisBook(h.bookId)}>Only this book</button>}
        <button className="tap rounded px-2 text-red-700 hover:underline dark:text-red-400" disabled={del.isPending}
          onClick={() => confirmThen("Delete this highlight and its note? This can’t be undone.", () => del.mutate())}>Delete</button>
      </div>
      {err && <p role="alert" className="px-4 pb-2 text-xs text-red-700 dark:text-red-400">{err}</p>}
      {pic && h.text && <QuoteShare quote={{ text: h.text, title: h.bookTitle, authors: h.bookAuthors }} onClose={() => setPic(false)} />}
    </li>
  );
}

function JournalRow({ e, filtered, onlyThisBook, term }: { e: Entry; filtered: boolean; onlyThisBook: (id: string) => void; term: string }) {
  const qc = useQueryClient();
  const clamp = useClamp(e.body);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(e.body);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const refresh = () => { for (const k of ["journal-all", "journal"]) void qc.invalidateQueries({ queryKey: [k] }); };
  const save = useMutation({
    mutationFn: () => api(`/api/journal/${e.id}`, { method: "PATCH", json: { body: draft } }),
    onSuccess: () => { setEditing(false); setErr(""); refresh(); }, onError: (x: Error) => setErr(x.message),
  });
  const del = useMutation({ mutationFn: () => api(`/api/journal/${e.id}`, { method: "DELETE" }), onSuccess: refresh, onError: (x: Error) => setErr(x.message) });
  const copy = async () => {
    if (await copyText(`${e.body}\n— ${e.bookTitle}, ${dayOf(e.createdAt)}${e.percent !== null ? `, at ${Math.round(e.percent * 100)}%` : ""}`)) { setCopied(true); window.setTimeout(() => setCopied(false), 2000); }
  };
  return (
    <li className="card overflow-hidden">
      {editing ? (
        <form className="space-y-2 px-4 py-3" onSubmit={(ev) => { ev.preventDefault(); if (draft.trim()) save.mutate(); }}>
          <textarea className="input min-h-24" dir="auto" maxLength={5000} value={draft} onChange={(ev) => setDraft(ev.target.value)} aria-label="Edit journal entry" autoFocus />
          <div className="flex gap-2"><button className="btn !py-1.5" disabled={save.isPending || !draft.trim()}>{save.isPending ? "Saving…" : "Save"}</button><button type="button" className="btn-ghost !py-1.5" onClick={() => { setEditing(false); setDraft(e.body); }}>Cancel</button></div>
        </form>
      ) : (
        <>
          <Link to={`/book/${e.bookId}`} className="block px-4 py-3 hover:bg-sunken">
            <p ref={clamp.ref} dir="auto" className={`whitespace-pre-line leading-relaxed ${clamp.open ? "" : "line-clamp-6"}`}><Hl text={e.body} term={term} /></p>
          </Link>
          {(clamp.cut || clamp.open) && <button type="button" className={moreBtn} aria-expanded={clamp.open} onClick={() => clamp.setOpen(!clamp.open)}>{clamp.open ? "Show less" : "Show more"}</button>}
        </>
      )}
      <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2 text-xs text-muted">
        <Link to={`/book/${e.bookId}`} dir="auto" className="min-w-0 truncate font-medium hover:underline"><Hl text={e.bookTitle} term={term} /></Link>
        <span className="shrink-0">{e.percent !== null ? `${Math.round(e.percent * 100)}% · ` : ""}{dayOf(e.createdAt)}{e.updatedAt > e.createdAt ? " · edited" : ""}</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1 border-t border-line px-2 py-1 text-xs">
        {!editing && <button className={actionBtn} onClick={() => { setDraft(e.body); setEditing(true); }}>Edit</button>}
        <button className={actionBtn} onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</button>
        {!filtered && <button className={actionBtn} onClick={() => onlyThisBook(e.bookId)}>Only this book</button>}
        <button className="tap rounded px-2 text-red-700 hover:underline dark:text-red-400" disabled={del.isPending}
          onClick={() => confirmThen("Delete this journal entry? This can’t be undone.", () => del.mutate())}>Delete</button>
      </div>
      {err && <p role="alert" className="px-4 pb-2 text-xs text-red-700 dark:text-red-400">{err}</p>}
    </li>
  );
}

/** Every highlight and note you've made, across all your books, in one searchable list. */
export default function Notes() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "journal" ? "journal" : "highlights";
  const bookId = params.get("book") ?? "";
  const [q, setQ] = useState("");
  const [term, setTerm] = useState(""); // what has actually been searched (after a short pause)
  const [color, setColor] = useState("");
  const [notesOnly, setNotesOnly] = useState(false);
  const [exportMsg, setExportMsg] = useState("");
  const [exporting, setExporting] = useState(false);
  useEffect(() => { const h = window.setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(h); }, [q]);

  const route = (t: "highlights" | "journal", book: string) => {
    const n = new URLSearchParams();
    if (t === "journal") n.set("tab", "journal");
    if (book) n.set("book", book);
    setParams(n, { replace: true });
  };
  const book = bookId ? `&bookId=${encodeURIComponent(bookId)}` : "";

  const list = useInfiniteQuery({
    queryKey: ["notes", term, color, notesOnly, bookId], initialPageParam: "",
    queryFn: ({ pageParam }) => api<Page>(`/api/highlights/all?q=${encodeURIComponent(term)}&color=${color}&notes=${notesOnly ? 1 : 0}&before=${encodeURIComponent(pageParam)}${book}`),
    getNextPageParam: (p) => p.next ?? undefined,
  });
  const jlist = useInfiniteQuery({
    queryKey: ["journal-all", term, bookId], initialPageParam: "", enabled: tab === "journal",
    queryFn: ({ pageParam }) => api<JPage>(`/api/journal/all?q=${encodeURIComponent(term)}&before=${encodeURIComponent(pageParam)}${book}`),
    getNextPageParam: (p) => p.next ?? undefined,
  });
  const entries = jlist.data?.pages.flatMap((p) => p.entries) ?? [];
  const items = list.data?.pages.flatMap((p) => p.highlights) ?? [];
  const chip = (on: boolean) => `tap rounded-full border px-3 py-1 text-sm ${on ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`;
  const onlyThisBook = (id: string) => route(tab, id);
  const bookName = (tab === "journal" ? entries[0]?.bookTitle : items[0]?.bookTitle) ?? "this book";
  const tabKeys = (e: React.KeyboardEvent) => { // Left/Right/Home/End switch tabs (one tab stop for the pair)
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const next = e.key === "Home" ? "highlights" : e.key === "End" ? "journal" : tab === "highlights" ? "journal" : "highlights";
    route(next, bookId);
    window.setTimeout(() => document.getElementById(`tab-${next}`)?.focus(), 0);
  };

  /** Fetch everything that matches the filters on this tab (all pages), then turn it into a file or text for the clipboard. */
  async function exportNotes(how: "md" | "txt" | "copy") {
    setExporting(true); setExportMsg("");
    try {
      const rows: (Item | Entry)[] = [];
      let before = "";
      for (let n = 0; n < 60; n++) {
        if (tab === "journal") {
          const p = await api<JPage>(`/api/journal/all?q=${encodeURIComponent(term)}&before=${encodeURIComponent(before)}${book}`);
          rows.push(...p.entries); if (!p.next) break; before = p.next;
        } else {
          const p = await api<Page>(`/api/highlights/all?q=${encodeURIComponent(term)}&color=${color}&notes=${notesOnly ? 1 : 0}&before=${encodeURIComponent(before)}${book}`);
          rows.push(...p.highlights); if (!p.next) break; before = p.next;
        }
      }
      if (!rows.length) { setExportMsg("Nothing to export."); return; }
      const md = how === "md";
      const groups = new Map<string, { title: string; authors: string[]; rows: (Item | Entry)[] }>();
      for (const r of rows) { const g = groups.get(r.bookId) ?? { title: r.bookTitle, authors: r.bookAuthors, rows: [] }; g.rows.push(r); groups.set(r.bookId, g); }
      const lines: string[] = [md ? `# ${tab === "journal" ? "Reading journal" : "Notes and highlights"}` : tab === "journal" ? "READING JOURNAL" : "NOTES AND HIGHLIGHTS", md ? `_Exported ${new Date().toLocaleDateString()}_` : `Exported ${new Date().toLocaleDateString()}`, ""];
      for (const g of [...groups.values()].sort((a, b) => a.title.localeCompare(b.title))) {
        lines.push(md ? `## ${g.title}` : g.title.toUpperCase());
        if (g.authors.length) lines.push(md ? `_${g.authors.join(", ")}_` : g.authors.join(", "));
        lines.push("");
        const ordered = [...g.rows].sort((a, b) => ("createdAt" in a ? a.createdAt : 0) - ("createdAt" in b ? b.createdAt : 0));
        for (const r of ordered) {
          if ("body" in r) {
            lines.push(md ? `### ${dayOf(r.createdAt)}${r.percent !== null ? ` · at ${Math.round(r.percent * 100)}%` : ""}` : `${dayOf(r.createdAt)}${r.percent !== null ? ` (at ${Math.round(r.percent * 100)}%)` : ""}`, r.body, "");
          } else {
            if (r.text) lines.push(md ? `> ${r.text.replace(/\n+/g, "\n> ")}` : `“${r.text}”`);
            if (r.note) lines.push(md ? `**Note:** ${r.note}` : `Note: ${r.note}`);
            lines.push(md ? `_${r.color} · ${dayOf(r.createdAt)}_` : `(${r.color}, ${dayOf(r.createdAt)})`, "");
          }
        }
      }
      const text = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
      const what = tab === "journal" ? "journal entr" + (rows.length === 1 ? "y" : "ies") : "highlight" + (rows.length === 1 ? "" : "s");
      if (how === "copy") {
        setExportMsg((await copyText(text)) ? `Copied ${rows.length} ${what} to the clipboard.` : "Couldn’t copy. Try downloading instead.");
      } else {
        const url = URL.createObjectURL(new Blob([text], { type: md ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8" }));
        const a = document.createElement("a");
        a.href = url; a.download = `${tab === "journal" ? "journal" : "notes"}-${new Date().toISOString().slice(0, 10)}.${md ? "md" : "txt"}`;
        (document.body as any).append(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setExportMsg(`Downloaded ${rows.length} ${what}.`);
      }
    } catch (e: any) {
      setExportMsg(e?.message || "Couldn’t export. Please try again.");
    } finally { setExporting(false); }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Notes &amp; highlights</h1>
        <p className="mt-1 text-sm text-muted">{tab === "journal" ? "Your reading journal entries from every book. Only you can see this. Add them from a book’s page." : "Everything you’ve highlighted or noted, from every book. Only you can see this. Tap a passage to open it in the book."}</p>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex overflow-hidden rounded-md border border-line text-sm" role="tablist" aria-label="What to show" onKeyDown={tabKeys}>
            <button role="tab" id="tab-highlights" aria-selected={tab === "highlights"} aria-controls="notes-panel" tabIndex={tab === "highlights" ? 0 : -1} className={`tap px-4 py-1.5 ${tab === "highlights" ? "bg-sunken font-semibold" : "bg-surface hover:bg-sunken"}`} onClick={() => route("highlights", bookId)}>Highlights</button>
            <button role="tab" id="tab-journal" aria-selected={tab === "journal"} aria-controls="notes-panel" tabIndex={tab === "journal" ? 0 : -1} className={`tap border-l border-line px-4 py-1.5 ${tab === "journal" ? "bg-sunken font-semibold" : "bg-surface hover:bg-sunken"}`} onClick={() => route("journal", bookId)}>Journal</button>
          </div>
          <Menu align="right" ariaLabel="Export your notes" buttonClass="btn-ghost !py-1.5 text-sm" label={<>{exporting ? "Preparing…" : "Export"} <span aria-hidden className="ml-1 text-xs">▾</span></>}>
            {(close) => (
              <>
                <button className={menuItem} disabled={exporting} onClick={() => { close(); void exportNotes("md"); }}>Download as Markdown (.md)</button>
                <button className={menuItem} disabled={exporting} onClick={() => { close(); void exportNotes("txt"); }}>Download as plain text (.txt)</button>
                <button className={menuItem} disabled={exporting} onClick={() => { close(); void exportNotes("copy"); }}>Copy to the clipboard</button>
                <p className="px-5 pb-2 pt-1 text-xs text-muted sm:px-4">Exports what the search and filters show, grouped by book.</p>
              </>
            )}
          </Menu>
        </div>
        <p role="status" className={exportMsg ? "mt-2 text-sm text-muted" : "sr-only"}>{exportMsg}</p>
      </div>
      <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tab === "journal" ? "Search your journal and book titles" : "Search your highlights, notes and book titles"} aria-label="Search notes" />
      {bookId && (
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted">Showing only</span>
          <button className="tap inline-flex max-w-full items-center gap-1.5 rounded-full border border-accent bg-accent/10 px-3 py-1 text-accent" onClick={() => route(tab, "")} aria-label={`Show all books, not only ${bookName}`}><span className="truncate" dir="auto">{bookName}</span><span aria-hidden>✕</span></button>
        </div>
      )}
      {tab === "highlights" && (
        <div role="tabpanel" id="notes-panel" aria-labelledby="tab-highlights" className="space-y-5">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter">
            <button className={chip(!color && !notesOnly)} aria-pressed={!color && !notesOnly} onClick={() => { setColor(""); setNotesOnly(false); }}>All</button>
            <button className={chip(notesOnly)} aria-pressed={notesOnly} onClick={() => setNotesOnly(!notesOnly)}>With a note</button>
            {HL_NAMES.map((c) => (
              <button key={c} className={`${chip(color === c)} inline-flex items-center gap-1.5`} aria-pressed={color === c} onClick={() => setColor(color === c ? "" : c)}>
                <span className="h-3 w-3 rounded-full" style={{ background: HL_COLORS[c] }} aria-hidden />{c}
              </button>
            ))}
          </div>
          <p role="status" className={items.length > 0 ? "text-sm text-muted" : "sr-only"}>{!list.isLoading && !list.isError && items.length > 0 ? `${items.length}${list.hasNextPage ? "+" : ""} highlight${items.length === 1 && !list.hasNextPage ? "" : "s"}${term ? ` matching “${term}”` : ""}` : ""}</p>
          {list.isLoading && <RowsSkeleton cover={false} />}
          {list.isError && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load your notes. Check your connection. <button className="ml-2 underline" onClick={() => void list.refetch()}>Try again</button></p>}
          {!list.isLoading && !list.isError && items.length === 0 && (
            <div className="card px-6 py-12 text-center text-muted">
              {term || color || notesOnly || bookId ? "Nothing matches." : <>No highlights yet. Select some text while reading to highlight it or add a note.<div className="mt-4"><Link to="/books" className="btn">Choose a book to read</Link></div></>}
            </div>
          )}
          {byMonth(items, (h) => h.updatedAt).map((g) => (
            <section key={g.label} aria-label={g.label}>
              <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">{g.label}</h2>
              <ul className="space-y-3">{g.rows.map((h) => <HighlightRow key={h.id} h={h} filtered={!!bookId} onlyThisBook={onlyThisBook} term={term} />)}</ul>
            </section>
          ))}
          {list.hasNextPage && <button className="btn-ghost w-full" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? "Loading…" : "Show more"}</button>}
        </div>
      )}
      {tab === "journal" && (
        <div role="tabpanel" id="notes-panel" aria-labelledby="tab-journal" className="space-y-5">
          <p role="status" className={entries.length > 0 ? "text-sm text-muted" : "sr-only"}>{!jlist.isLoading && !jlist.isError && entries.length > 0 ? `${entries.length}${jlist.hasNextPage ? "+" : ""} journal entr${entries.length === 1 && !jlist.hasNextPage ? "y" : "ies"}${term ? ` matching “${term}”` : ""}` : ""}</p>
          {jlist.isLoading && <RowsSkeleton cover={false} />}
          {jlist.isError && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load your journal. Check your connection. <button className="ml-2 underline" onClick={() => void jlist.refetch()}>Try again</button></p>}
          {!jlist.isLoading && !jlist.isError && entries.length === 0 && (
            <div className="card px-6 py-12 text-center text-muted">{term || bookId ? "Nothing matches." : <>No journal entries yet. Open any book and write one under “Reading journal”.<div className="mt-4"><Link to="/books" className="btn">Choose a book</Link></div></>}</div>
          )}
          {byMonth(entries, (e) => e.createdAt).map((g) => (
            <section key={g.label} aria-label={g.label}>
              <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">{g.label}</h2>
              <ul className="space-y-3">{g.rows.map((e) => <JournalRow key={e.id} e={e} filtered={!!bookId} onlyThisBook={onlyThisBook} term={term} />)}</ul>
            </section>
          ))}
          {jlist.hasNextPage && <button className="btn-ghost w-full" disabled={jlist.isFetchingNextPage} onClick={() => void jlist.fetchNextPage()}>{jlist.isFetchingNextPage ? "Loading…" : "Show more"}</button>}
        </div>
      )}
    </div>
  );
}
