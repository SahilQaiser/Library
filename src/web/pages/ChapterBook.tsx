import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { buildBookHtml, PAGE_SIZES, type PageSize } from "../lib/typeset";
import { chaptersToText } from "../lib/chapters";

const isText = (f: File) => /\.(txt|md|markdown)$/i.test(f.name) || f.type.startsWith("text/");
const MAX = 5 * 1048576; // per file; chapters are small, this only stops a wrong file from freezing the page

/** Admin toolkit: many chapter files (.md/.txt) in, ONE typeset book PDF out. Each file is a chapter, numbered from its file name. No AI. */
export default function ChapterBook() {
  const [files, setFiles] = useState<{ name: string; text: string }[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [size, setSize] = useState<PageSize>("Trade");
  const [html, setHtml] = useState("");
  const [busy, setBusy] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);

  const book = useMemo(() => chaptersToText(files), [files]);
  const words = book.chapters.reduce((n, c) => n + c.words, 0);

  const pick = async (list: FileList | null) => {
    setHtml(""); setBusy(true);
    const all = Array.from(list ?? []), ok = all.filter((f) => isText(f) && f.size <= MAX);
    setSkipped(all.filter((f) => !ok.includes(f)).map((f) => f.name));
    setFiles(await Promise.all(ok.map(async (f) => ({ name: f.name, text: await f.text() }))));
    setBusy(false);
  };
  const make = () => setHtml(buildBookHtml({ title, author, subtitle, size, text: book.text }));
  const savePdf = () => { frame.current?.contentWindow?.focus(); frame.current?.contentWindow?.print(); };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/admin/toolkit" className="text-sm text-link hover:underline">← Toolkit</Link>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Chapters to one PDF</h1>
      </div>

      <section className="card space-y-3 p-5">
        <h2 className="font-serif text-lg font-bold">1. Add the chapter files</h2>
        <p className="text-sm text-muted">Choose all your <b>.md</b> and <b>.txt</b> files at once. Each file is one chapter and takes its number from its file name (<b>1.md</b>, <b>chapter12.txt</b>, <b>013-the-rain.md</b>). A first line like <b># The Rain</b> becomes the chapter title. Nothing is uploaded and no AI is used.</p>
        <input type="file" multiple accept=".txt,.md,.markdown,text/plain,text/markdown" className="input" onChange={(e) => void pick(e.target.files)} />
        {skipped.length > 0 && <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-800 dark:text-red-300">Left out (not .txt/.md, or over 5 MB): {skipped.join(", ")}</p>}
      </section>

      {book.chapters.length > 0 && (
        <section className="card space-y-3 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-serif text-lg font-bold">2. Check the order</h2>
            <span className="text-xs text-muted">{book.chapters.length} chapter{book.chapters.length === 1 ? "" : "s"} · {words.toLocaleString()} words</span>
          </div>
          <ol className="divide-y divide-line text-sm">
            {book.chapters.map((c) => (
              <li key={c.file} className="flex flex-wrap items-baseline gap-x-3 py-1.5">
                <b className="w-24 shrink-0">Chapter {c.number}</b>
                <span className="min-w-0 flex-1 truncate">{c.title || c.pov ? <>{c.title}{c.title && c.pov ? " · " : ""}{c.pov && <span className="text-muted">told by {c.pov.charAt(0) + c.pov.slice(1).toLowerCase()}</span>}</> : <span className="text-muted">no title</span>}</span>
                <span className="text-xs text-muted">{c.file} · {c.words.toLocaleString()} words{c.guessed ? " · number not in file name" : ""}</span>
              </li>
            ))}
          </ol>
          {book.chapters.some((c) => c.guessed) && <p className="text-xs text-muted">Files with no number (or a repeated one) get the next free number. Rename them if the order is wrong.</p>}
        </section>
      )}

      <section className="card space-y-4 p-5">
        <h2 className="font-serif text-lg font-bold">3. Name the book and make it</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label htmlFor="cb-title" className="mb-1 block text-sm font-medium">Book name</label><input id="cb-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
          <div><label htmlFor="cb-author" className="mb-1 block text-sm font-medium">Author</label><input id="cb-author" className="input" value={author} onChange={(e) => setAuthor(e.target.value)} /></div>
          <div><label htmlFor="cb-sub" className="mb-1 block text-sm font-medium">Line under the title (optional)</label><input id="cb-sub" className="input" placeholder="e.g. A Novel" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} /></div>
          <div>
            <label htmlFor="cb-size" className="mb-1 block text-sm font-medium">Paper size</label>
            <select id="cb-size" className="input" value={size} onChange={(e) => setSize(e.target.value as PageSize)}>
              {Object.keys(PAGE_SIZES).map((s) => <option key={s} value={s}>{s === "Trade" ? "Trade novel (6 × 9 in)" : s}</option>)}
            </select>
          </div>
        </div>
        <p className="text-xs text-muted">One PDF: title page with the book name, then every chapter on a new page with a drop cap, justified text and page numbers running through the whole book.</p>
        <button className="btn" disabled={!book.chapters.length || !title.trim() || busy} onClick={make}>{html ? "Make it again" : "Make the book"}</button>
        {book.chapters.length > 0 && !title.trim() && <p className="text-xs text-muted">Type the book name to continue.</p>}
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
