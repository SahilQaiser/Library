import { useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { askConfirm } from "../lib/dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, putCover } from "../lib/api";
import { extract, detectFormat, toWebp } from "../lib/extract";
import { txtToEpub, SECTION_LENGTHS, type SectionLength } from "../lib/txt";
import { useEffect } from "react";
import MetadataLookup from "../components/MetadataLookup";
import CategoryPicker from "../components/CategoryPicker";
import { useAuth } from "../lib/auth";
import { setPref } from "../lib/prefs";
import { languageKey } from "../../worker/lang";

type Status = "queued" | "reading" | "review" | "uploading" | "done" | "duplicate" | "error";
interface Form { title: string; authors: string; series: string; seriesIndex: string; language: string; publisher: string; description: string }
interface Item { id: number; name: string; status: Status; pct: number; msg?: string; file?: File; form?: Form; cover?: Blob | null; coverUrl?: string; coverEdited?: boolean; twoPage?: boolean; note?: string; sha256?: string; format?: string; cats?: string[]; bookId?: string; open?: boolean; dupId?: string; }

// languages offered as suggestions (the code is what gets stored; the name is shown beside it)
export const COMMON_LANGUAGES: [string, string][] = [["en", "English"], ["ur", "Urdu"], ["ar", "Arabic"], ["fa", "Persian"], ["ks", "Kashmiri"], ["ps", "Pashto"], ["sd", "Sindhi"], ["pa", "Punjabi"], ["hi", "Hindi"], ["bn", "Bengali"], ["tr", "Turkish"], ["fr", "French"], ["de", "German"], ["es", "Spanish"], ["ru", "Russian"], ["zh", "Chinese"]];
const LOOKS_LIKE_FILENAME = /_|\.(epub|pdf|mobi|azw3?|txt)$/i; // the same test Library health uses

/** Things worth fixing before a book is published (the same ones Library health would flag later). */
function hintsOf(f: Form): string[] {
  const out: string[] = [];
  if (!f.authors.trim()) out.push("No author found. Add one, so search and duplicate checks work.");
  if (!f.language.trim()) out.push("No language set. Right-to-left books need it to turn pages the right way.");
  else if ((languageKey(f.language) ?? "").startsWith("x:")) out.push(`“${f.language.trim()}” isn’t a language the library recognises. Pick one from the suggestions.`);
  if (LOOKS_LIKE_FILENAME.test(f.title)) out.push("The title looks like a file name. Type the book’s real title.");
  if (f.series.trim() && !f.seriesIndex.trim()) out.push("It is in a series but has no volume number, so volumes can’t be put in order.");
  return out;
}

import QuotaBar from "../components/QuotaBar";
import AiCover from "../components/AiCover";

const MAX = 100 * 1024 * 1024; // Workers free-plan request body limit

function put(url: string, body: Blob, onProgress?: (p: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => {
      if (x.status < 300) return resolve();
      let msg = x.statusText;
      try { msg = JSON.parse(x.responseText).error ?? msg; } catch { /* keep statusText */ }
      reject(new Error(msg));
    };
    x.onerror = () => reject(new Error("Network error"));
    x.send(body);
  });
}

export default function Upload() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [items, setItems] = useState<Item[]>([]);
  // "Add this book" from the Requests page: ?request=<id>[,<id>...] means these waiting requests are what this upload answers
  const reqIds = isAdmin ? (params.get("request") ?? "").split(",").filter(Boolean).slice(0, 50) : [];
  const reqQ = useQuery({ queryKey: ["upload-request", reqIds[0]], enabled: reqIds.length > 0, retry: false, queryFn: () => api<{ request: { id: string; title: string; author: string | null; requester?: string; status: string } }>(`/api/requests/${reqIds[0]}`) });
  const reqInfo = reqQ.data?.request ?? null;
  const reqRef = useRef<typeof reqInfo>(null);
  reqRef.current = reqInfo;
  const reqFilled = useRef(false); // the details are filled in for the first file only
  const reqLinked = useRef(false); // and the first book that is published answers the request
  const [reqNote, setReqNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [drag, setDrag] = useState(false);
  const [visibility, setVisibility] = useState("public");
  const [length, setLength] = useState<SectionLength>(() => { const v = localStorage.getItem("upload.txtLength"); return v === "short" || v === "long" ? v : "medium"; });
  const lengthRef = useRef<SectionLength>(length); // read inside the reading loop
  const visRef = useRef("public"); // read inside the long-running upload loop
  const nextId = useRef(0);
  const reading = useRef(false);
  const readQ = useRef<{ f: File; id: number }[]>([]);
  const xfers = useRef(new Map<number, Promise<string | null>>()); // item id -> its background transfer (resolves to the pending book's id)
  const xferChain = useRef<Promise<unknown>>(Promise.resolve()); // transfers go one at a time
  const cancelled = useRef(new Set<number>());
  const itemsRef = useRef<Item[]>([]);
  itemsRef.current = items;
  useEffect(() => () => itemsRef.current.forEach((i) => i.coverUrl && URL.revokeObjectURL(i.coverUrl)), []);

  // ---- don't lose work by accident ----
  // Anything not yet published (still being read, waiting for review, or being sent) disappears if you leave this page,
  // and files already sent would sit on the server as unfinished uploads. So: warn before leaving, and clear those copies if you do.
  const pendingCount = items.filter((i) => i.status === "queued" || i.status === "reading" || i.status === "review" || i.status === "uploading").length;
  const pendingRef = useRef(0);
  pendingRef.current = pendingCount;
  useEffect(() => {
    const dropServerCopies = () => {
      for (const i of itemsRef.current) {
        if (i.bookId && (i.status === "review" || i.status === "uploading")) void fetch(`/api/books/${i.bookId}`, { method: "DELETE", credentials: "same-origin", keepalive: true }).catch(() => {});
      }
    };
    const warn = (e: BeforeUnloadEvent) => { if (pendingRef.current) { e.preventDefault(); e.returnValue = ""; } }; // closing the tab or reloading
    const leave = () => { if (pendingRef.current) dropServerCopies(); };
    const click = (e: MouseEvent) => { // following a link inside the app
      if (!pendingRef.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement).closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.origin !== location.origin || a.hasAttribute("download")) return;
      e.preventDefault(); e.stopPropagation();
      const to = a.pathname + a.search + a.hash, n = pendingRef.current;
      void askConfirm(`Leave this page? ${n} book${n === 1 ? " hasn’t" : "s haven’t"} been uploaded yet, and leaving discards ${n === 1 ? "it" : "them"}.`, { confirmLabel: "Leave and discard", danger: true }).then((ok) => { if (ok) nav(to); });
    };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("pagehide", leave);
    document.addEventListener("click", click, true);
    return () => { window.removeEventListener("beforeunload", warn); window.removeEventListener("pagehide", leave); document.removeEventListener("click", click, true); leave(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- one calm status line for screen readers (the list itself is not a live region: typing in a form would be read out) ----
  const nReady = items.filter((i) => i.status === "review").length, nSending = items.filter((i) => i.status === "uploading").length;
  const nDone = items.filter((i) => i.status === "done").length, nFailed = items.filter((i) => i.status === "error" || i.status === "duplicate").length;
  const tracked = items.filter((i) => i.status === "review" || i.status === "uploading" || i.status === "done");
  const sentOf = tracked.filter((i) => i.status === "done" || i.pct >= 1).length, sentTotal = tracked.length;
  const sentFraction = sentTotal ? tracked.reduce((a, i) => a + (i.status === "done" ? 1 : i.pct), 0) / sentTotal : 0;
  const [announce, setAnnounce] = useState("");
  useEffect(() => {
    const parts: string[] = [];
    if (nReady) parts.push(`${nReady} ready to review`);
    if (nSending) parts.push(`${nSending} uploading`);
    if (nDone) parts.push(`${nDone} uploaded`);
    if (nFailed) parts.push(`${nFailed} need${nFailed === 1 ? "s" : ""} attention`);
    setAnnounce(parts.join(", "));
  }, [nReady, nSending, nDone, nFailed]);

  const patch = (id: number, p: Partial<Item>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const remove = (id: number) => setItems((xs) => { xs.find((x) => x.id === id)?.coverUrl && URL.revokeObjectURL(xs.find((x) => x.id === id)!.coverUrl!); return xs.filter((x) => x.id !== id); });

  /** The details to register / publish a book with, from the (possibly edited) form. */
  function metaOf(f: Form, name: string) {
    const idx = f.seriesIndex.trim() === "" ? null : Number(f.seriesIndex);
    return {
      title: f.title.trim() || name.replace(/\.[^.]+$/, ""),
      authors: f.authors.split(",").map((a) => a.trim()).filter(Boolean),
      series: f.series.trim() || null, seriesIndex: idx !== null && Number.isFinite(idx) ? idx : null,
      language: f.language.trim() || null, publisher: f.publisher.trim() || null, description: f.description.trim() || null,
    };
  }

  // Step 1: read each file in the browser (hash, metadata, cover); the transfer starts straight away
  // while the person checks the details.
  async function read(original: File, id: number) {
    try {
      let file = original, note: string | undefined;
      if (/\.txt$/i.test(original.name)) {
        // plain text: turn it into an EPUB here, then it goes through the same steps as any other book
        if (original.size > MAX) throw new Error("Larger than 100 MB");
        patch(id, { status: "reading", msg: "converting text" });
        const c = await txtToEpub(original, lengthRef.current);
        file = c.file;
        note = `Converted from text into ${c.plan.sections.length} ${c.plan.sections.length === 1 ? "part" : "parts"} (about ${c.plan.words.toLocaleString()} words, ${c.plan.mode === "headings" ? "split at its own chapter headings" : "split into even parts"}).${c.plan.warning ? ` ${c.plan.warning}` : ""}`;
      }
      if (!detectFormat(file.name)) throw new Error("Unsupported file type");
      if (file.size > MAX) throw new Error("Larger than 100 MB");
      patch(id, { status: "reading", note });
      const ex = await extract(file);
      const form: Form = {
        title: ex.title, authors: ex.authors.join(", "), series: ex.series ?? "", seriesIndex: ex.seriesIndex != null ? String(ex.seriesIndex) : "",
        language: ex.language ?? "", publisher: ex.publisher ?? "", description: ex.description ?? "",
      };
      if (reqRef.current && !reqFilled.current) { // the file's own details win; the request fills what the file left blank
        reqFilled.current = true;
        if (!form.title.trim()) form.title = reqRef.current.title;
        if (!form.authors.trim() && reqRef.current.author) form.authors = reqRef.current.author;
      }
      patch(id, { status: "review", pct: 0, cats: [], sha256: ex.sha256, format: ex.format, cover: ex.cover, coverUrl: ex.cover ? URL.createObjectURL(ex.cover) : undefined, form });
      const job = xferChain.current.then(() => transfer(id, file, ex.cover, { sha256: ex.sha256, format: ex.format, ...metaOf(form, file.name) }));
      xferChain.current = job;
      xfers.current.set(id, job);
    } catch (e: any) {
      patch(id, { status: "error", msg: e.message });
    }
  }

  // Step 2 (in the background): register a pending book and send its file and cover. It stays unpublished.
  async function transfer(id: number, file: File, cover: Blob | null, meta: Record<string, unknown>): Promise<string | null> {
    let bookId: string | null = null;
    try {
      if (cancelled.current.has(id)) return null;
      bookId = (await api<{ id: string }>("/api/books", { method: "POST", json: { ...meta, sizeBytes: file.size, visibility: visRef.current } })).id;
      patch(id, { bookId });
      await put(`/api/books/${bookId}/file`, file, (p) => patch(id, { pct: p }));
      // a cover is optional: if it can't be stored, publish the book without one rather than failing the upload
      if (cover) { try { await put(`/api/books/${bookId}/cover`, cover); } catch { /* no cover */ } }
      patch(id, { pct: 1 });
      if (cancelled.current.has(id)) { void api(`/api/books/${bookId}`, { method: "DELETE" }).catch(() => {}); return null; }
      return bookId;
    } catch (e: any) {
      // don't leave a half-finished entry behind on the server (it would hold space and block a retry)
      if (bookId) void api(`/api/books/${bookId}`, { method: "DELETE" }).catch(() => {});
      // 409 covers two different situations; show the server's own explanation rather than guessing
      if (e instanceof ApiError && e.status === 409) patch(id, { status: "duplicate", msg: e.message, dupId: typeof e.data?.id === "string" ? e.data.id : undefined });
      else patch(id, { status: "error", msg: e.message });
      return null;
    }
  }

  // Step 3: publish with the final details, once the transfer is complete.
  async function publish(id: number) {
    const it = itemsRef.current.find((x) => x.id === id);
    if (!it?.form || it.status !== "review") return;
    const meta = metaOf(it.form, it.name), cats = it.cats ?? [];
    patch(id, { status: "uploading" });
    const bookId = await xfers.current.get(id);
    if (!bookId) return; // the transfer failed and has already said so
    // a cover chosen during review replaces the extracted one (sent now, once the background transfer is finished)
    if (it.coverEdited && it.cover) { try { await putCover(bookId, it.cover); } catch { /* publish with the extracted cover */ } }
    try {
      await api(`/api/books/${bookId}/commit`, { method: "POST", json: { ...meta, ...(it.format === "pdf" ? { twoPage: !!it.twoPage } : {}), visibility: visRef.current } });
      void qc.invalidateQueries({ queryKey: ["quota"] });
    } catch (e: any) {
      void api(`/api/books/${bookId}`, { method: "DELETE" }).catch(() => {});
      patch(id, { status: "error", msg: e.message });
      return;
    }
    // categories are best effort: the book is already published, and can be categorised from its page
    if (cats.length) { try { await api(`/api/books/${bookId}/categories`, { method: "PUT", json: { categoryIds: cats } }); } catch { /* categorise later */ } }
    patch(id, { status: "done", pct: 1, msg: meta.title });
    if (reqRef.current && reqIds.length && !reqLinked.current) {
      reqLinked.current = true;
      try {
        const r = await api<{ marked: number }>("/api/requests/fulfil", { method: "POST", json: { bookId, requestIds: reqIds } });
        setReqNote({ ok: true, text: r.marked ? `“${meta.title}” is uploaded, and ${r.marked === 1 ? "the request" : `${r.marked} requests`} for it ${r.marked === 1 ? "is" : "are"} now marked as added, with a link to the book.` : `“${meta.title}” is uploaded. The request was already answered.` });
        qc.invalidateQueries({ queryKey: ["requests"] }); qc.invalidateQueries({ queryKey: ["requests-open"] });
      } catch { setReqNote({ ok: false, text: `“${meta.title}” is uploaded, but the request couldn’t be updated. Mark it as added from the Requests page.` }); }
    }
    qc.invalidateQueries({ queryKey: ["books"] });
    qc.invalidateQueries({ queryKey: ["categories"] });
  }

  function discard(id: number) {
    cancelled.current.add(id);
    const bookId = itemsRef.current.find((x) => x.id === id)?.bookId;
    if (bookId) void api(`/api/books/${bookId}`, { method: "DELETE" }).catch(() => {});
    remove(id);
  }

  async function add(files: FileList | File[]) {
    const list = [...files].map((f) => ({ f, id: nextId.current++ }));
    setItems((xs) => [...xs, ...list.map(({ f, id }) => ({ id, name: f.name, status: "queued" as Status, pct: 0, file: f }))]);
    readQ.current.push(...list);
    if (reading.current) return;
    reading.current = true;
    while (readQ.current.length) { const n = readQ.current.shift()!; await read(n.f, n.id); }
    reading.current = false;
  }

  /** Try a failed book again, keeping what you typed. (Only a book that was not yet read, or a converted text file, starts over.) */
  function retry(i: Item) {
    const f = i.file;
    if (!f) return;
    if (!i.form || !i.sha256 || !i.format || /\.txt$/i.test(f.name)) { remove(i.id); void add([f]); return; }
    cancelled.current.delete(i.id);
    patch(i.id, { status: "review", pct: 0, msg: undefined, bookId: undefined });
    const job = xferChain.current.then(() => transfer(i.id, f, i.cover ?? null, { sha256: i.sha256, format: i.format, ...metaOf(i.form!, f.name) }));
    xferChain.current = job;
    xfers.current.set(i.id, job);
  }

  async function startUploads(ids: number[]) { await Promise.all(ids.map(publish)); }

  const setField = (id: number, k: keyof Form, v: string) => setItems((xs) => xs.map((x) => (x.id === id && x.form ? { ...x, form: { ...x.form, [k]: v } } : x)));
  const reviewIds = items.filter((i) => i.status === "review").map((i) => i.id);

  const color: Record<Status, string> = {
    queued: "text-muted", reading: "text-link", review: "text-amber-700 dark:text-amber-400", uploading: "text-link",
    done: "text-green-700 dark:text-green-400", duplicate: "text-amber-700 dark:text-amber-400", error: "text-red-700 dark:text-red-400",
  };

  return (
    <div className="space-y-6">
      <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Upload books</h1>
      {reqIds.length > 0 && (
        <div className="space-y-1 rounded-lg border border-accent/40 bg-accent/10 p-3 text-sm">
          {reqQ.isLoading ? <p className="text-muted">Loading the request…</p> : reqInfo ? (
            <>
              <p><strong>Adding a book for a request:</strong> <span dir="auto">“{reqInfo.title}”{reqInfo.author ? ` by ${reqInfo.author}` : ""}</span>{reqInfo.requester ? ` from ${reqInfo.requester}` : ""}{reqIds.length > 1 ? ` and ${reqIds.length - 1} other ${reqIds.length === 2 ? "person" : "people"}` : ""}.</p>
              <p className="text-muted">Drop the file below. Details the file doesn’t have are filled in from the request. When the first book is published, {reqIds.length === 1 ? "the request is" : "these requests are"} marked as added and linked to it, and the person is told on their Home page.</p>
              {reqInfo.status !== "open" && <p className="font-medium text-amber-800 dark:text-amber-300">This request has already been answered, so nothing will change on it.</p>}
            </>
          ) : <p role="alert" className="text-red-700 dark:text-red-400">That request wasn’t found. You can still upload as usual.</p>}
          <p><button className="text-link hover:underline" onClick={() => { const n = new URLSearchParams(params); n.delete("request"); setParams(n, { replace: true }); }}>Not for a request</button></p>
        </div>
      )}
      <p role="status" className={reqNote ? `rounded-lg p-3 text-sm ${reqNote.ok ? "bg-green-500/10 text-green-800 dark:text-green-300" : "bg-red-500/10 text-red-800 dark:text-red-300"}` : "sr-only"}>{reqNote?.text ?? ""}</p>
      {!isAdmin && !user?.globalUploads && <p className="max-w-prose text-sm text-muted">An admin checks each book you upload before it is published. Until then only you and the admins can see it. You can edit or delete your own uploads from each book’s page.</p>}
      {!isAdmin && <QuotaBar />}
      {!isAdmin && user?.globalUploads && <label className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-muted">Who can see these books</span>
        <select className="input !w-auto" value={visibility} onChange={(e) => { setVisibility(e.target.value); visRef.current = e.target.value; }}>
          <option value="public">Everyone</option>
          <option value="private">🔒 Only me</option>
        </select>
      </label>}
      {isAdmin && <label className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-muted">Who can see these books</span>
        <select className="input !w-auto" value={visibility} onChange={(e) => { setVisibility(e.target.value); visRef.current = e.target.value; }}>
          <option value="public">Everyone</option>
          <option value="premium">⭐ Premium members only</option>
          <option value="private">🔒 Admins only (share with people later)</option>
        </select>
      </label>}
      <label
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-12 text-center focus-within:border-link focus-within:ring-2 focus-within:ring-link/40 ${drag ? "border-link bg-accent/10" : "border-line"}`}
      >
        <span className="text-ink">Drop EPUB, MOBI, AZW3, PDF or text (.txt) files here, or tap to choose</span>
        <span className="mt-1 text-xs text-muted">Up to 100 MB each. Details are read in your browser and the file starts sending while you review them; nothing is published until you confirm.</span>
        <input type="file" multiple accept=".epub,.mobi,.azw,.azw3,.pdf,.txt,text/plain" className="sr-only"
          onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ""; }} />
      </label>
      <label className="flex flex-wrap items-center gap-2 text-sm text-muted">
        <span>Text (.txt) files are turned into an EPUB in your browser. Part length:</span>
        <select className="input !w-auto !py-1 text-sm" value={length} onChange={(e) => { const v = e.target.value as SectionLength; setLength(v); lengthRef.current = v; setPref("upload.txtLength", v); }}>
          <option value="short">Short (about {SECTION_LENGTHS.short.toLocaleString()} words)</option>
          <option value="medium">Medium (about {SECTION_LENGTHS.medium.toLocaleString()} words)</option>
          <option value="long">Long (about {SECTION_LENGTHS.long.toLocaleString()} words)</option>
        </select>
      </label>
      <p role="status" className="sr-only">{announce}</p>
      <datalist id="upload-languages">{COMMON_LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</datalist>
      {items.length > 1 && (
        <section aria-label="Upload progress" className="card space-y-2 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <strong>{items.length} books</strong>
            {nReady > 0 && <span className="text-amber-700 dark:text-amber-400">{nReady} ready to review</span>}
            {nSending > 0 && <span className="text-link">{nSending} uploading</span>}
            {nDone > 0 && <span className="text-green-700 dark:text-green-400">✓ {nDone} uploaded</span>}
            {nFailed > 0 && <span className="text-red-700 dark:text-red-400">⚠ {nFailed} need{nFailed === 1 ? "s" : ""} attention</span>}
          </div>
          {sentOf < sentTotal && (
            <div className="flex items-center gap-3">
              <div className="h-1.5 flex-1 overflow-hidden rounded bg-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(sentFraction * 100)} aria-label="Files sent"><div className="h-1.5 bg-accent transition-[width]" style={{ width: `${sentFraction * 100}%` }} /></div>
              <span className="shrink-0 text-xs tabular-nums text-muted">Files sent: {sentOf} of {sentTotal}</span>
            </div>
          )}
          {nDone > 0 && nReady === 0 && nSending === 0 && (
            <div className="flex flex-wrap items-center gap-4">
              <Link to="/books" className="text-link hover:underline">View in the library</Link>
              <button className="text-muted hover:underline" onClick={() => setItems((xs) => xs.filter((x) => x.status !== "done"))}>Clear finished</button>
            </div>
          )}
        </section>
      )}
      <ul className="space-y-2">
        {items.map((i) => {
          const isOpen = i.open ?? items.length === 1; // a single book opens its details at once; with several, you open the ones you want to change
          const title = i.status === "done" && i.msg ? i.msg : i.status === "review" && i.form?.title.trim() ? i.form.title : i.name;
          const what: Record<Status, [string, string]> = {
            queued: ["○", "Waiting its turn"],
            reading: ["◔", `Reading the file${i.msg ? ` (${i.msg})` : ""}…`],
            review: ["●", i.pct < 1 ? `Ready to review · sending the file ${Math.round(i.pct * 100)}%` : "Ready to review · file sent"],
            uploading: ["↑", "Uploading…"],
            done: ["✓", isAdmin ? "Uploaded" : "Uploaded, waiting for an admin to approve it"],
            duplicate: ["⚠", i.msg ?? "Already in the library"],
            error: ["✕", i.msg ?? "Something went wrong"],
          };
          const sending = (i.status === "review" && i.pct < 1) || i.status === "uploading";
          const hints = i.status === "review" && i.form ? hintsOf(i.form) : [];
          return (
          <li key={i.id} className="rounded-lg border border-line bg-surface p-3 text-sm">
            <div className="flex items-start gap-3">
              {i.status === "review" && !isOpen && (i.coverUrl ? <img src={i.coverUrl} alt="" className="h-14 w-10 shrink-0 rounded object-cover" /> : <div className="grid h-14 w-10 shrink-0 place-items-center rounded bg-sunken text-xs text-muted" aria-hidden>No cover</div>)}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium" dir="auto" title={title}>{title}</div>
                {i.status === "review" && !isOpen && i.form && <div className="truncate text-xs text-muted" dir="auto">{i.form.authors || "No author yet"}{i.form.series ? ` · ${i.form.series}${i.form.seriesIndex ? ` #${i.form.seriesIndex}` : ""}` : ""}</div>}
                {i.status === "review" && !isOpen && hints.length > 0 && <p className="mt-0.5 flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400"><span aria-hidden className="w-4 shrink-0 text-center">⚠</span><span>{hints.length === 1 ? hints[0] : `${hints.length} things to check: ${hints.map((h) => h.split(/[.:]/)[0]!.toLowerCase()).join(", ")}`}</span></p>}
                <p className={`mt-0.5 flex items-start gap-1.5 ${color[i.status]}`}><span aria-hidden className="w-4 shrink-0 text-center">{what[i.status][0]}</span><span className="min-w-0 break-words">{what[i.status][1]}</span></p>
              </div>
              {i.status === "done" && i.bookId && <Link to={`/book/${i.bookId}`} className="shrink-0 text-link hover:underline">Open book</Link>}
              {i.status === "duplicate" && i.dupId && <Link to={`/book/${i.dupId}`} className="shrink-0 text-link hover:underline">Open the existing book</Link>}
            </div>
            {sending && (
              <div className="mt-2 h-1 overflow-hidden rounded bg-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(i.pct * 100)} aria-label={`Sending ${title}`}><div className="h-1 rounded bg-accent transition-[width]" style={{ width: `${i.pct * 100}%` }} /></div>
            )}
            {i.status === "review" && i.note && <p className="mt-1 text-xs text-muted">{i.note}</p>}
            {i.status === "review" && isOpen && hints.length > 0 && (
              <ul className="mt-2 space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                {hints.map((h) => <li key={h} className="flex gap-1.5"><span aria-hidden>⚠</span><span>{h}</span></li>)}
              </ul>
            )}
            {i.status === "review" && i.msg && <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">{i.msg}</p>}
            {i.status === "review" && i.form && isOpen && (
              <div className="mt-3 flex flex-col gap-3 sm:flex-row">
                <div className="flex shrink-0 items-center gap-3 sm:w-20 sm:flex-col sm:items-stretch sm:gap-1.5">
                  {i.coverUrl ? <img src={i.coverUrl} alt="" className="h-28 w-20 shrink-0 rounded object-cover" /> : <div className="grid h-16 w-24 shrink-0 place-items-center rounded bg-sunken text-xs text-muted sm:h-28 sm:w-20">No cover</div>}
                  <label className="cursor-pointer text-center text-xs text-link hover:underline">
                    {i.coverUrl ? "Change cover" : "Add cover"}
                    <input type="file" accept="image/*" className="sr-only" onChange={async (e) => {
                      const file = e.target.files?.[0]; e.target.value = "";
                      if (!file) return;
                      const small = await toWebp(file);
                      if (!small) { setItems((xs) => xs.map((x) => (x.id === i.id ? { ...x, msg: "Couldn’t read that image" } : x))); return; }
                      setItems((xs) => xs.map((x) => { if (x.id !== i.id) return x; if (x.coverUrl) URL.revokeObjectURL(x.coverUrl); return { ...x, cover: small, coverUrl: URL.createObjectURL(small), coverEdited: true, msg: undefined }; }));
                    }} />
                  </label>
                  {isAdmin && <AiCover title={i.form.title} authors={i.form.authors} description={i.form.description} onUse={async (blob) => {
                    const small = await toWebp(blob);
                    if (!small) { setItems((xs) => xs.map((x) => (x.id === i.id ? { ...x, msg: "Couldn’t read that image" } : x))); return; }
                    setItems((xs) => xs.map((x) => { if (x.id !== i.id) return x; if (x.coverUrl) URL.revokeObjectURL(x.coverUrl); return { ...x, cover: small, coverUrl: URL.createObjectURL(small), coverEdited: true, msg: undefined }; }));
                  }} />}
                </div>
                <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                  <div className="sm:col-span-2"><MetadataLookup title={i.form.title} authors={i.form.authors} onPick={(d) => setItems((xs) => xs.map((x) => (x.id === i.id && x.form ? { ...x, form: { ...x.form, title: d.title || x.form.title, authors: d.authors.length ? d.authors.join(", ") : x.form.authors, publisher: d.publisher ?? x.form.publisher, language: d.language ?? x.form.language, description: d.description ?? x.form.description, series: d.series ?? x.form.series, seriesIndex: d.seriesIndex != null ? String(d.seriesIndex) : x.form.seriesIndex } } : x)))} /></div>
                  <label className="sm:col-span-2"><span className="text-xs text-muted">Title</span><input className="input" value={i.form.title} maxLength={500} onChange={(e) => setField(i.id, "title", e.target.value)} /></label>
                  <label className="sm:col-span-2"><span className="text-xs text-muted">Authors (comma separated)</span><input className="input" value={i.form.authors} onChange={(e) => setField(i.id, "authors", e.target.value)} /></label>
                  <label><span className="text-xs text-muted">Series</span><input className="input" value={i.form.series} maxLength={300} onChange={(e) => setField(i.id, "series", e.target.value)} /></label>
                  <label><span className="text-xs text-muted">Volume number</span><input className="input" inputMode="decimal" value={i.form.seriesIndex} onChange={(e) => setField(i.id, "seriesIndex", e.target.value)} /></label>
                  <label><span className="text-xs text-muted">Language</span><input className="input" list="upload-languages" placeholder="e.g. ur or Urdu" value={i.form.language} maxLength={20} onChange={(e) => setField(i.id, "language", e.target.value)} /></label>
                  <label><span className="text-xs text-muted">Publisher</span><input className="input" value={i.form.publisher} maxLength={300} onChange={(e) => setField(i.id, "publisher", e.target.value)} /></label>
                  {i.format === "pdf" && (
                    <label className="flex cursor-pointer items-start gap-2 text-sm sm:col-span-2">
                      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--c-accent)]" checked={!!i.twoPage} onChange={(e) => patch(i.id, { twoPage: e.target.checked })} />
                      <span><span className="font-medium">Two-page scan</span><span className="block text-xs text-muted">Each sheet holds two book pages: readers see single pages by default.</span></span>
                    </label>
                  )}
                  <div className="sm:col-span-2"><CategoryPicker value={i.cats ?? []} onChange={(ids) => patch(i.id, { cats: ids })} /></div>
                  <label className="sm:col-span-2"><span className="text-xs text-muted">Description</span><textarea className="input" rows={3} value={i.form.description} maxLength={5000} onChange={(e) => setField(i.id, "description", e.target.value)} /></label>
                </div>
              </div>
            )}
            {i.status === "review" && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button className="btn !py-2.5 sm:!py-1.5" onClick={() => void startUploads([i.id])}>Upload</button>
                <button className="btn-ghost !py-2.5 sm:!py-1.5" aria-expanded={isOpen} onClick={() => patch(i.id, { open: !isOpen })}>{isOpen ? "Hide details" : "Edit details"}</button>
                <button className="btn-ghost !py-2.5 sm:!py-1.5" onClick={() => discard(i.id)}>Remove</button>
              </div>
            )}
            {(i.status === "error" || i.status === "duplicate") && (
              <div className="mt-2 flex flex-wrap gap-4">
                {i.status === "error" && i.file && <button className="text-link hover:underline" onClick={() => retry(i)}>Try again</button>}
                <button className="text-muted hover:underline" onClick={() => remove(i.id)}>Dismiss</button>
              </div>
            )}
          </li>
          );
        })}
      </ul>
      {reviewIds.length > 0 && (
        <div className="sticky bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-20 -mx-5 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-page/95 px-5 py-3 backdrop-blur sm:bottom-0 sm:mx-0 sm:rounded-lg sm:border sm:px-4">
          <p className="min-w-0 flex-1 text-sm text-muted"><span className="hidden sm:inline">Check the details. Fix anything wrong, especially title, series and volume, so books group correctly. </span><strong className="text-ink">{reviewIds.length} ready</strong></p>
          <button className="btn" onClick={() => void startUploads(reviewIds)}>Upload {reviewIds.length === 1 ? "this book" : `all ${reviewIds.length}`}</button>
        </div>
      )}
    </div>
  );
}
