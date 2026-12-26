import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { confirmThen } from "../lib/dialog";
import type { AiStatus } from "../components/AiLimits";
import { buildBookHtml, parseBook, PAGE_SIZES, type PageSize } from "../lib/typeset";
import { byName, sliceTall } from "../lib/sliceImage";

const KEY = "toolkit.book.v1"; // the draft, kept on this device so a refresh doesn't lose a chapter's text
interface Draft { title: string; author: string; subtitle: string; size: PageSize; text: string }
const load = (): Draft => {
  try { const d = JSON.parse(localStorage.getItem(KEY) ?? "{}"); return { title: d.title ?? "", author: d.author ?? "", subtitle: d.subtitle ?? "", size: d.size in PAGE_SIZES ? d.size : "Trade", text: d.text ?? "" }; }
  catch { return { title: "", author: "", subtitle: "", size: "Trade", text: "" }; }
};
const ACCEPT = ".txt,.md,.markdown,.pdf,.png,.jpg,.jpeg,.webp,.heic,.heif,text/plain,application/pdf,image/*";
const isText = (f: File) => f.type.startsWith("text/") || /\.(txt|md|markdown)$/i.test(f.name);
const mb = (n: number) => (n / 1048576).toFixed(1);

/** Admin toolkit: pictures, a PDF or text in, a typeset book out. AI only reads pictures into text; the layout is ours and free. */
export default function BookMaker() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["ai-cover-status"], queryFn: () => api<AiStatus>("/api/ai-cover/status"), staleTime: 60_000 });
  const [d, setD] = useState<Draft>(load);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [html, setHtml] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* storage full or blocked: just not remembered */ } }, [d]);

  const blocks = useMemo(() => parseBook(d.text), [d.text]);
  const chapters = blocks.filter((b) => b.t === "heading").length;
  const words = useMemo(() => (d.text.match(/\S+/g) ?? []).length, [d.text]);
  const left = status.data ? Math.max(0, status.data.toolkit.cap - status.data.toolkit.used) : null;

  const append = (t: string) => setD((x) => ({ ...x, text: x.text.trim() ? `${x.text.trim()}\n\n${t.trim()}\n` : `${t.trim()}\n` }));

  const read = async () => {
    setErr(""); setHtml("");
    try {
      const sorted = [...files].sort(byName);
      for (const f of sorted.filter(isText)) append(await f.text());
      // pictures and PDFs: cut tall ones at blank gaps, then send in small groups, in order
      const pieces: File[] = [];
      for (const f of sorted.filter((x) => !isText(x))) pieces.push(...(await sliceTall(f)));
      const groups: File[][] = [];
      for (const p of pieces) {
        const g = groups[groups.length - 1];
        if (g && g.length < 6 && g.reduce((n, x) => n + x.size, 0) + p.size < 9 * 1048576 && p.type !== "application/pdf" && g[0]!.type !== "application/pdf") g.push(p); else groups.push([p]);
      }
      for (let i = 0; i < groups.length; i++) {
        setBusy(`Reading part ${i + 1} of ${groups.length}…`);
        const f = new FormData();
        for (const p of groups[i]!) f.append("file", p);
        try { const { text } = await api<{ text: string }>("/api/toolkit/ocr", { method: "POST", body: f }); append(text); }
        catch (e) { throw new Error(`${(e as Error).message}${i ? ` (parts 1 to ${i} were added to the text below.)` : ""}`); }
        finally { void qc.invalidateQueries({ queryKey: ["ai-cover-status"] }); }
      }
      setFiles([]);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(""); }
  };

  const make = () => setHtml(buildBookHtml({ ...d }));
  const savePdf = () => { frame.current?.contentWindow?.focus(); frame.current?.contentWindow?.print(); };
  const needAi = files.some((f) => !isText(f));

  if (status.data && !status.data.enabled && needAi) return <div className="mx-auto max-w-3xl"><p className="card p-4 text-sm">Gemini isn’t set up. Add the GEMINI_API_KEY secret to read pictures.</p></div>;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/admin/toolkit" className="text-sm text-link hover:underline">← Toolkit</Link>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Make a book PDF</h1>
        {left !== null && <span className="ml-auto text-sm text-muted">{left} of {status.data!.toolkit.cap} picture-reading runs left today</span>}
      </div>

      <section className="card space-y-3 p-5">
        <h2 className="font-serif text-lg font-bold">1. Get the text</h2>
        <p className="text-sm text-muted">Add screenshots, scanned pages, a PDF, or a .txt/.md file. Pictures and PDFs are read by Gemini into plain text (cheap: text only comes back). Text files are used as they are. Add several files in one go: they are read in file-name order, so name them 1, 2, 3…</p>
        <input type="file" multiple accept={ACCEPT} className="input" onChange={(e) => { setFiles(Array.from(e.target.files ?? [])); setErr(""); }} />
        {files.length > 0 && <p className="text-xs text-muted">{files.length} file{files.length === 1 ? "" : "s"}, {mb(files.reduce((n, f) => n + f.size, 0))} MB. Tall screenshots are cut between paragraphs automatically.</p>}
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn" disabled={!files.length || !!busy || (needAi && left === 0)} onClick={() => void read()}>{busy || (needAi ? "Read the text" : "Add the text")}</button>
          {busy && <span role="status" className="text-sm text-muted">Please keep this page open.</span>}
        </div>
        {err && <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-800 dark:text-red-300">{err}</p>}
      </section>

      <section className="card space-y-3 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-serif text-lg font-bold">2. Check the text</h2>
          <span className="text-xs text-muted">{words.toLocaleString()} words · {chapters} chapter{chapters === 1 ? "" : "s"}</span>
          {d.text && <button className="btn-ghost ml-auto !py-1 text-sm" onClick={() => confirmThen("Clear all the text?", () => { set("text", ""); setHtml(""); }, { confirmLabel: "Clear it", danger: true })}>Clear</button>}
        </div>
        <p className="text-sm text-muted">Fix anything here, it costs nothing. Put a chapter title on its own line (<b>Chapter 12</b>), and <b>---</b> on its own line for a scene break. <b>*word*</b> makes italics. Straight quotes become curly ones automatically.</p>
        <textarea className="input min-h-72 font-mono text-sm" value={d.text} onChange={(e) => set("text", e.target.value)} spellCheck={false} placeholder={"Chapter 1\n\nThe first paragraph…"} />
      </section>

      <section className="card space-y-4 p-5">
        <h2 className="font-serif text-lg font-bold">3. Make the book</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label htmlFor="bk-title" className="mb-1 block text-sm font-medium">Title</label><input id="bk-title" className="input" value={d.title} onChange={(e) => set("title", e.target.value)} /></div>
          <div><label htmlFor="bk-author" className="mb-1 block text-sm font-medium">Author</label><input id="bk-author" className="input" value={d.author} onChange={(e) => set("author", e.target.value)} /></div>
          <div><label htmlFor="bk-sub" className="mb-1 block text-sm font-medium">Line under the title (optional)</label><input id="bk-sub" className="input" placeholder="e.g. A Novel" value={d.subtitle} onChange={(e) => set("subtitle", e.target.value)} /></div>
          <div>
            <label htmlFor="bk-size" className="mb-1 block text-sm font-medium">Paper size</label>
            <select id="bk-size" className="input" value={d.size} onChange={(e) => set("size", e.target.value as PageSize)}>
              {Object.keys(PAGE_SIZES).map((s) => <option key={s} value={s}>{s === "Trade" ? "Trade novel (6 × 9 in)" : s}</option>)}
            </select>
          </div>
        </div>
        <p className="text-xs text-muted">Classic novel look: title page once, each chapter on a new page with a drop cap, justified text, and page numbers that run through the whole book.</p>
        <button className="btn" disabled={!d.text.trim() || !!busy} onClick={make}>{html ? "Make it again" : "Make the book"}</button>
      </section>

      {html && (
        <section className="card space-y-3 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-serif text-lg font-bold">Preview</h2>
            <button className="btn ml-auto !py-1.5" onClick={savePdf}>Save as PDF</button>
          </div>
          <p className="text-sm text-muted">“Save as PDF” opens your browser’s print window. Choose <b>Save as PDF</b> as the printer, set <b>Margins</b> to <b>Default</b> and turn <b>Headers and footers</b> off. Use a recent Chrome or Edge so the page numbers print. To add the book to the library, save it and then <Link to="/upload" className="text-link hover:underline">upload it</Link>.</p>
          <iframe ref={frame} title="Book preview" sandbox="allow-same-origin allow-modals" srcDoc={html} className="h-[70vh] w-full rounded-md border border-line bg-white" />
        </section>
      )}
    </div>
  );
}
