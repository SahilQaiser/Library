import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { confirmThen } from "../lib/dialog";
import type { AiStatus } from "../components/AiLimits";
import { byName, sliceTall } from "../lib/sliceImage";
import { buildBookMd, chapterMeta, mergeText, needsText, parseBookMd, splitBody, type ChapterStatus } from "../lib/fixchapter";

interface BookRow { id: string; title: string; author: string; at: number; total: number; gaps: number; words: number }
interface ChapterRow { n: number; status: ChapterStatus; words: number; pov: string | null }
interface ChapterFull extends ChapterRow { body: string; hasPrev: boolean; at: number }

const KEY = "toolkit.fix.book";
const LABEL: Record<ChapterStatus, string> = { full: "Complete", "cut-off": "Missing the rest", "preview-only": "First paragraph only", damaged: "Damaged text", note: "Author's note" };
const CHIP: Record<ChapterStatus, string> = {
  full: "bg-green-500/15 text-green-800 dark:text-green-300", "cut-off": "bg-amber-500/20 text-amber-900 dark:text-amber-200",
  "preview-only": "bg-red-500/15 text-red-800 dark:text-red-300", damaged: "bg-orange-500/20 text-orange-900 dark:text-orange-200", note: "bg-sunken text-muted",
};
const mb = (n: number) => (n / 1048576).toFixed(1);
const IMG = "image/*,.png,.jpg,.jpeg,.webp,.heic,.heif";
const errText = (e: unknown) => (e as Error).message || "Something went wrong.";

/** Admin toolkit: pick a partly finished book and a chapter, then add the missing text by pasting it or reading screenshots. */
export default function BookFixer() {
  const qc = useQueryClient();
  const books = useQuery({ queryKey: ["fix-books"], queryFn: () => api<{ books: BookRow[] }>("/api/toolkit/books") });
  const [bookId, setBookId] = useState(() => localStorage.getItem(KEY) ?? "");
  const [n, setN] = useState<number | null>(null);
  const [filter, setFilter] = useState<"gaps" | "all">("gaps");
  const list = useQuery({ queryKey: ["fix-chapters", bookId], enabled: !!bookId, queryFn: () => api<{ chapters: ChapterRow[] }>(`/api/toolkit/books/${bookId}/chapters`) });
  const chapters = list.data?.chapters ?? [];
  const book = books.data?.books.find((b) => b.id === bookId);

  useEffect(() => { if (books.data && bookId && !books.data.books.some((b) => b.id === bookId)) setBookId(""); }, [books.data, bookId]);
  const pick = (id: string) => { setBookId(id); setN(null); try { localStorage.setItem(KEY, id); } catch { /* not remembered */ } };
  const shown = filter === "gaps" ? chapters.filter((c) => needsText(c.status)) : chapters;
  const counts = useMemo(() => { const o: Partial<Record<ChapterStatus, number>> = {}; for (const c of chapters) o[c.status] = (o[c.status] ?? 0) + 1; return o; }, [chapters]);
  const nextGap = (from: number | null) => (chapters.find((c) => needsText(c.status) && c.n > (from ?? 0)) ?? chapters.find((c) => needsText(c.status)))?.n ?? null;
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["fix-books"] }); void qc.invalidateQueries({ queryKey: ["fix-chapters", bookId] }); void qc.invalidateQueries({ queryKey: ["fix-chapter", bookId] }); };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/admin/toolkit" className="text-sm text-link hover:underline">← Toolkit</Link>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Fix a partial book</h1>
      </div>

      <section className="card space-y-3 p-5">
        <h2 className="font-serif text-lg font-bold">1. Choose the book</h2>
        {books.isLoading ? <p className="text-sm text-muted">Loading…</p> : books.data?.books.length ? (
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Book" className="input !w-auto min-w-56 flex-1" value={bookId} onChange={(e) => pick(e.target.value)}>
              <option value="">Choose a book…</option>
              {books.data.books.map((b) => <option key={b.id} value={b.id}>{b.title}{b.author ? ` · ${b.author}` : ""} ({b.gaps} to fix)</option>)}
            </select>
            {book && <Export book={book} last={chapters.length ? chapters[chapters.length - 1]!.n : 0} />}
            {book && <button className="btn-ghost !py-1 text-sm text-red-700 dark:text-red-300" onClick={() => confirmThen(`Delete “${book.title}” and all its chapters from here? Your own copy of the file is not touched.`, async () => { await api(`/api/toolkit/books/${book.id}`, { method: "DELETE" }); pick(""); refresh(); }, { confirmLabel: "Delete it", danger: true })}>Delete</button>}
          </div>
        ) : <p className="text-sm text-muted">No book yet. Import one below.</p>}
        <Import onDone={(id) => { refresh(); pick(id); }} />
      </section>

      {bookId && book && (
        <section className="card space-y-3 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-serif text-lg font-bold">2. Choose a chapter</h2>
            <span className="text-xs text-muted">{book.total} chapters · {book.words.toLocaleString()} words · {book.gaps} still need text</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <select aria-label="Show" className="input !w-auto" value={filter} onChange={(e) => setFilter(e.target.value as "gaps" | "all")}>
              <option value="gaps">Only chapters that need text ({shown.length})</option>
              <option value="all">All chapters</option>
            </select>
            <label className="flex items-center gap-1">Go to <input aria-label="Chapter number" inputMode="numeric" className="input !w-20" placeholder="No." onKeyDown={(e) => { if (e.key === "Enter") { const v = Number((e.target as HTMLInputElement).value); if (chapters.some((c) => c.n === v)) setN(v); } }} /></label>
            <button className="btn-ghost !py-1" disabled={nextGap(n) === null} onClick={() => setN(nextGap(n))}>Next one that needs text →</button>
          </div>
          <p className="flex flex-wrap gap-1.5 text-xs">{(Object.keys(LABEL) as ChapterStatus[]).filter((s) => counts[s]).map((s) => <span key={s} className={`rounded-full px-2 py-0.5 ${CHIP[s]}`}>{LABEL[s]} {counts[s]}</span>)}</p>
          <div role="list" className="grid max-h-56 grid-cols-[repeat(auto-fill,minmax(3.25rem,1fr))] gap-1.5 overflow-auto rounded-md border border-line p-2">
            {shown.map((c) => (
              <button key={c.n} role="listitem" onClick={() => setN(c.n)} title={LABEL[c.status]} className={`rounded px-1 py-1 text-sm ${CHIP[c.status]} ${n === c.n ? "ring-2 ring-link" : ""}`}>{c.n}</button>
            ))}
            {!shown.length && <p className="col-span-full text-sm text-muted">{list.isLoading ? "Loading…" : "Nothing here: every chapter has its text."}</p>}
          </div>
        </section>
      )}

      {bookId && n !== null && <ChapterPanel key={`${bookId}-${n}`} bookId={bookId} n={n} onSaved={(go) => { refresh(); if (go) { const nx = nextGap(n); setN(nx); } }} />}
    </div>
  );
}

/** Download the book as one .md file (the chapters come in slices of 100). */
function Export({ book, last }: { book: BookRow; last: number }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const all: { n: number; body: string }[] = []; let head = { title: book.title, author: book.author, intro: "" };
      for (let from = 1; from <= last; from += 100) {
        const r = await api<{ book: typeof head; chapters: { n: number; body: string }[] }>(`/api/toolkit/books/${book.id}/export?from=${from}&to=${from + 99}`);
        head = r.book; all.push(...r.chapters);
      }
      const url = URL.createObjectURL(new Blob([buildBookMd(head, all)], { type: "text/markdown" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: `${book.title.replace(/[^\w -]+/g, "").trim() || "book"}.md` });
      a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    } finally { setBusy(false); }
  };
  return <button className="btn-ghost !py-1 text-sm" disabled={busy || !last} onClick={() => void go()}>{busy ? "Preparing…" : "Download .md"}</button>;
}

/** Bring a book in from a .md file whose chapters are headed "## Chapter 12". */
function Import({ onDone }: { onDone: (id: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const run = async () => {
    if (!file) return;
    setErr(""); setBusy("Reading the file…");
    try {
      const { intro, chapters } = parseBookMd(await file.text());
      if (!chapters.length) throw new Error("No “## Chapter 1” style headings were found in that file.");
      const t = title.trim() || (intro.match(/^#\s+(.+)$/m)?.[1] ?? file.name.replace(/\.[^.]+$/, ""));
      const { id } = await api<{ id: string }>("/api/toolkit/books", { method: "POST", json: { title: t, author: author.trim() || (intro.match(/^\*\*(.+)\*\*$/m)?.[1] ?? ""), intro } });
      for (let i = 0; i < chapters.length; i += 25) {
        setBusy(`Saving chapters ${i + 1} to ${Math.min(i + 25, chapters.length)} of ${chapters.length}…`);
        await api(`/api/toolkit/books/${id}/chapters`, { method: "PUT", json: { chapters: chapters.slice(i, i + 25) } });
      }
      setFile(null); onDone(id);
    } catch (e) { setErr(errText(e)); } finally { setBusy(""); }
  };
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-link">Import a book from a .md file</summary>
      <div className="mt-3 space-y-3">
        <p className="text-muted">One file with each chapter under a heading like <b>## Chapter 12</b>. A note in a chapter such as <b>[MISSING TEXT]</b> marks it as needing text. Chapters without a note count as complete.</p>
        <input type="file" accept=".md,.markdown,.txt,text/*" className="input" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <div className="grid gap-3 sm:grid-cols-2">
          <input aria-label="Title" className="input" placeholder="Title (optional, taken from the file)" value={title} onChange={(e) => setTitle(e.target.value)} />
          <input aria-label="Author" className="input" placeholder="Author (optional)" value={author} onChange={(e) => setAuthor(e.target.value)} />
        </div>
        <button className="btn" disabled={!file || !!busy} onClick={() => void run()}>{busy || "Import the book"}</button>
        {busy && <p role="status" className="text-muted">Please keep this page open.</p>}
        {err && <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-red-800 dark:text-red-300">{err}</p>}
      </div>
    </details>
  );
}

/** One chapter: what it ends with now, the place to add text or screenshots, how it would fit, and a save button. */
function ChapterPanel({ bookId, n, onSaved }: { bookId: string; n: number; onSaved: (goNext: boolean) => void }) {
  const qc = useQueryClient();
  const ch = useQuery({ queryKey: ["fix-chapter", bookId, n], queryFn: () => api<ChapterFull>(`/api/toolkit/books/${bookId}/chapters/${n}`) });
  const status = useQuery({ queryKey: ["ai-cover-status"], queryFn: () => api<AiStatus>("/api/ai-cover/status"), staleTime: 60_000 });
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [force, setForce] = useState<"append" | "replace" | undefined>();
  const [cutOff, setCutOff] = useState<boolean | undefined>();
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [edit, setEdit] = useState<string | null>(null);
  const left = status.data ? Math.max(0, status.data.toolkit.cap - status.data.toolkit.used) : null;

  const body = ch.data?.body ?? "";
  const meta = useMemo(() => chapterMeta(body), [body]);
  const tail = useMemo(() => { const s = splitBody(body).story.join("\n\n"); return s.length > 700 ? "…" + s.slice(-700) : s; }, [body]);
  const merge = useMemo(() => (text.trim() && ch.data ? mergeText(body, text, { force, cutOff }) : null), [text, body, force, cutOff, ch.data]);

  const read = async () => {
    setErr("");
    try {
      const pieces: File[] = [];
      for (const f of [...files].sort(byName)) pieces.push(...(await sliceTall(f)));
      const groups: File[][] = [];
      for (const p of pieces) {
        const g = groups[groups.length - 1];
        if (g && g.length < 6 && g.reduce((s, x) => s + x.size, 0) + p.size < 9 * 1048576) g.push(p); else groups.push([p]);
      }
      let got = "";
      for (let i = 0; i < groups.length; i++) {
        setBusy(`Reading part ${i + 1} of ${groups.length}…`);
        const f = new FormData();
        for (const p of groups[i]!) f.append("file", p);
        try { const r = await api<{ text: string }>("/api/toolkit/ocr", { method: "POST", body: f }); got += (got ? "\n\n" : "") + r.text.trim(); setText((t) => (t.trim() ? t.trim() + "\n\n" : "") + r.text.trim()); }
        catch (e) { throw new Error(`${errText(e)}${i ? ` (parts 1 to ${i} were added to the text below.)` : ""}`); }
        finally { void qc.invalidateQueries({ queryKey: ["ai-cover-status"] }); }
      }
      setFiles([]);
    } catch (e) { setErr(errText(e)); } finally { setBusy(""); }
  };

  const save = async (newBody: string, goNext: boolean) => {
    setBusy("Saving…"); setErr("");
    try { await api(`/api/toolkit/books/${bookId}/chapters`, { method: "PUT", json: { chapters: [{ n, body: newBody }] } }); setText(""); setForce(undefined); setCutOff(undefined); setEdit(null); onSaved(goNext); }
    catch (e) { setErr(errText(e)); } finally { setBusy(""); }
  };
  const undo = async () => {
    setBusy("Going back…"); setErr("");
    try { await api(`/api/toolkit/books/${bookId}/chapters/${n}/undo`, { method: "POST", json: {} }); onSaved(false); }
    catch (e) { setErr(errText(e)); } finally { setBusy(""); }
  };

  if (ch.isLoading) return <section className="card p-5 text-sm text-muted">Loading chapter {n}…</section>;
  if (!ch.data) return <section className="card p-5 text-sm text-red-700">Couldn’t open chapter {n}.</section>;
  const needAi = files.length > 0;

  return (
    <section className="card space-y-4 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-serif text-lg font-bold">3. Chapter {n}</h2>
        <span className={`rounded-full px-2 py-0.5 text-xs ${CHIP[meta.status]}`}>{LABEL[meta.status]}</span>
        <span className="text-xs text-muted">{meta.words.toLocaleString()} words{meta.pov ? ` · ${meta.pov}` : ""}</span>
        {ch.data.hasPrev && <button className="btn-ghost ml-auto !py-1 text-sm" disabled={!!busy} onClick={() => void undo()}>Undo last save</button>}
      </div>

      <div>
        <p className="mb-1 text-sm font-medium">The chapter now ends like this</p>
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-sunken p-3 font-sans text-sm">{tail || "(no text yet)"}</pre>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">Add the missing text</p>
        <p className="text-sm text-muted">Paste it below, or add screenshots and press <b>Read the screenshots</b>. It can include the last lines you already have, they are matched up and not repeated.</p>
        <input type="file" multiple accept={IMG} className="input" onChange={(e) => { setFiles(Array.from(e.target.files ?? [])); setErr(""); }} />
        {files.length > 0 && <p className="text-xs text-muted">{files.length} picture{files.length === 1 ? "" : "s"}, {mb(files.reduce((s, f) => s + f.size, 0))} MB. Tall screenshots are cut between paragraphs automatically. {left !== null && `${left} of ${status.data!.toolkit.cap} picture-reading runs left today.`}</p>}
        {needAi && status.data && !status.data.enabled && <p className="text-sm text-red-700">Gemini isn’t set up. Add the GEMINI_API_KEY secret to read pictures.</p>}
        <button className="btn" disabled={!files.length || !!busy || left === 0} onClick={() => void read()}>{busy.startsWith("Reading") ? busy : "Read the screenshots"}</button>
        <textarea aria-label="Text to add" className="input min-h-40 font-mono text-sm" value={text} onChange={(e) => { setText(e.target.value); setForce(undefined); }} spellCheck={false} placeholder="The text to add to this chapter…" />
      </div>

      {merge && !merge.ok && (
        <div role="alert" className="space-y-2 rounded-lg bg-amber-500/10 p-3 text-sm">
          <p>{merge.message}</p>
          {merge.reason === "no-overlap" && <div className="flex flex-wrap gap-2">
            <button className="btn-ghost !py-1" onClick={() => setForce("append")}>Add it after the end anyway</button>
            <button className="btn-ghost !py-1" onClick={() => setForce("replace")}>Replace the chapter’s text with it</button>
          </div>}
        </div>
      )}
      {merge?.ok && (
        <div className="space-y-3">
          <p className="text-sm"><b>{merge.how === "append" ? `Adds ${merge.added.toLocaleString()} words after the end.` : `Replaces the chapter’s text (${merge.added >= 0 ? "+" : ""}${merge.added.toLocaleString()} words).`}</b> The new part is shown below.</p>
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-md border border-green-500/40 bg-green-500/5 p-3 font-sans text-sm">{merge.newText}</pre>
          {merge.spots.length > 0 && <div className="rounded-lg bg-amber-500/10 p-3 text-sm">
            <p className="font-medium">{merge.spots.length} spot{merge.spots.length === 1 ? "" : "s"} to look at (screenshots are sometimes misread). Fix them in the box above.</p>
            <ul className="mt-1 list-disc pl-5 text-muted">{merge.spots.slice(0, 12).map((s, i) => <li key={i}><span className="font-medium text-ink">{s.kind}:</span> …{s.text}…</li>)}</ul>
          </div>}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={merge.cutOff} onChange={(e) => setCutOff(e.target.checked)} /> The text still stops short: keep the “missing text” note on this chapter</label>
          <div className="flex flex-wrap gap-2">
            <button className="btn" disabled={!!busy} onClick={() => void save(merge.body, true)}>{busy === "Saving…" ? busy : "Save, then the next chapter"}</button>
            <button className="btn-ghost" disabled={!!busy} onClick={() => void save(merge.body, false)}>Save and stay here</button>
          </div>
        </div>
      )}
      {err && <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-800 dark:text-red-300">{err}</p>}
      {busy && !busy.startsWith("Saving") && <p role="status" className="text-sm text-muted">{busy} Please keep this page open.</p>}

      <details className="text-sm" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && edit === null) setEdit(body); }}>
        <summary className="cursor-pointer text-link">Edit the whole chapter by hand</summary>
        {edit !== null && <div className="mt-3 space-y-2">
          <textarea aria-label="Chapter text" className="input min-h-72 font-mono text-sm" value={edit} onChange={(e) => setEdit(e.target.value)} spellCheck={false} />
          <button className="btn" disabled={!!busy || edit.trim() === body.trim()} onClick={() => void save(edit, false)}>Save these changes</button>
        </div>}
      </details>
    </section>
  );
}
