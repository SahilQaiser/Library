import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../lib/api";
import { extract, detectFormat } from "../lib/extract";
import { useEffect } from "react";
import CategoryPicker from "../components/CategoryPicker";
import { useAuth } from "../lib/auth";

type Status = "queued" | "reading" | "review" | "uploading" | "done" | "duplicate" | "error";
interface Form { title: string; authors: string; series: string; seriesIndex: string; language: string; publisher: string; description: string }
interface Item { id: number; name: string; status: Status; pct: number; msg?: string; file?: File; form?: Form; cover?: Blob | null; coverUrl?: string; sha256?: string; format?: string; cats?: string[]; }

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
  const [items, setItems] = useState<Item[]>([]);
  const [drag, setDrag] = useState(false);
  const [visibility, setVisibility] = useState("public");
  const visRef = useRef("public"); // read inside the long-running upload loop
  const nextId = useRef(0);
  const reading = useRef(false);
  const uploading = useRef(false);
  const readQ = useRef<{ f: File; id: number }[]>([]);
  const upQ = useRef<{ id: number; file: File; meta: Record<string, unknown>; cover: Blob | null; cats: string[] }[]>([]);
  const itemsRef = useRef<Item[]>([]);
  itemsRef.current = items;
  useEffect(() => () => itemsRef.current.forEach((i) => i.coverUrl && URL.revokeObjectURL(i.coverUrl)), []);

  const patch = (id: number, p: Partial<Item>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const remove = (id: number) => setItems((xs) => { xs.find((x) => x.id === id)?.coverUrl && URL.revokeObjectURL(xs.find((x) => x.id === id)!.coverUrl!); return xs.filter((x) => x.id !== id); });

  // Step 1: read each file in the browser (hash, metadata, cover) and let the person check it.
  async function read(file: File, id: number) {
    try {
      if (!detectFormat(file.name)) throw new Error("Unsupported file type");
      if (file.size > MAX) throw new Error("Larger than 100 MB");
      patch(id, { status: "reading" });
      const ex = await extract(file);
      patch(id, {
        status: "review", cats: [], sha256: ex.sha256, format: ex.format, cover: ex.cover, coverUrl: ex.cover ? URL.createObjectURL(ex.cover) : undefined,
        form: {
          title: ex.title, authors: ex.authors.join(", "), series: ex.series ?? "", seriesIndex: ex.seriesIndex != null ? String(ex.seriesIndex) : "",
          language: ex.language ?? "", publisher: ex.publisher ?? "", description: ex.description ?? "",
        },
      });
    } catch (e: any) {
      patch(id, { status: "error", msg: e.message });
    }
  }

  // Step 2: send the (possibly corrected) details and the file.
  async function send(job: (typeof upQ.current)[number]) {
    const { id, file, meta, cover, cats } = job;
    let bookId: string | null = null; // set once the server knows about this upload
    try {
      patch(id, { status: "uploading", pct: 0 });
      bookId = (await api<{ id: string }>("/api/books", { method: "POST", json: { ...meta, sizeBytes: file.size, visibility: visRef.current } })).id;
      await put(`/api/books/${bookId}/file`, file, (p) => patch(id, { pct: p }));
      // a cover is optional: if it can't be stored, publish the book without one rather than failing the upload
      if (cover) { try { await put(`/api/books/${bookId}/cover`, cover); } catch { /* no cover */ } }
      await api(`/api/books/${bookId}/commit`, { method: "POST" });
      // categories are best effort: the book is already published, and can be categorised from its page
      if (cats.length) { try { await api(`/api/books/${bookId}/categories`, { method: "PUT", json: { categoryIds: cats } }); } catch { /* categorise later */ } }
      patch(id, { status: "done", pct: 1, msg: String(meta.title) });
    } catch (e: any) {
      // don't leave a half-finished entry behind on the server (it would hold space and block a retry)
      if (bookId) void api(`/api/books/${bookId}`, { method: "DELETE" }).catch(() => {});
      // 409 covers two different situations; show the server's own explanation rather than guessing
      if (e instanceof ApiError && e.status === 409) patch(id, { status: "duplicate", msg: e.message });
      else patch(id, { status: "error", msg: e.message });
    }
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

  async function startUploads(ids: number[]) {
    for (const id of ids) {
      const it = itemsRef.current.find((x) => x.id === id);
      if (!it?.file || !it.form || it.status !== "review" || !it.sha256) continue;
      const f = it.form;
      const idx = f.seriesIndex.trim() === "" ? null : Number(f.seriesIndex);
      upQ.current.push({
        id, file: it.file, cover: it.cover ?? null, cats: it.cats ?? [],
        meta: {
          sha256: it.sha256, format: it.format,
          title: f.title.trim() || it.name.replace(/\.[^.]+$/, ""),
          authors: f.authors.split(",").map((a) => a.trim()).filter(Boolean),
          series: f.series.trim() || null, seriesIndex: idx !== null && Number.isFinite(idx) ? idx : null,
          language: f.language.trim() || null, publisher: f.publisher.trim() || null, description: f.description.trim() || null,
        },
      });
      patch(id, { status: "queued" });
    }
    if (uploading.current) return;
    uploading.current = true;
    while (upQ.current.length) await send(upQ.current.shift()!);
    uploading.current = false;
    qc.invalidateQueries({ queryKey: ["books"] });
    qc.invalidateQueries({ queryKey: ["categories"] });
  }

  const setField = (id: number, k: keyof Form, v: string) => setItems((xs) => xs.map((x) => (x.id === id && x.form ? { ...x, form: { ...x.form, [k]: v } } : x)));
  const reviewIds = items.filter((i) => i.status === "review").map((i) => i.id);

  const color: Record<Status, string> = {
    queued: "text-muted", reading: "text-link", review: "text-amber-700 dark:text-amber-400", uploading: "text-link",
    done: "text-green-700 dark:text-green-400", duplicate: "text-amber-700 dark:text-amber-400", error: "text-red-700 dark:text-red-400",
  };

  return (
    <div className="space-y-6">
      <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Upload books</h1>
      {!isAdmin && <p className="max-w-prose text-sm text-muted">Books you upload are visible to everyone in the library. You can edit or delete your own uploads from each book’s page.</p>}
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
        <span className="text-ink">Drop EPUB, MOBI, AZW3 or PDF files here, or tap to choose</span>
        <span className="mt-1 text-xs text-muted">Up to 100 MB each. Details and covers are read in your browser, then you can review them before uploading.</span>
        <input type="file" multiple accept=".epub,.mobi,.azw,.azw3,.pdf" className="sr-only"
          onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ""; }} />
      </label>
      {reviewIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">Check the details below. Fix anything wrong, especially title, series and volume, so books group correctly.</p>
          <button className="btn" onClick={() => void startUploads(reviewIds)}>Upload {reviewIds.length === 1 ? "this book" : `all ${reviewIds.length}`}</button>
        </div>
      )}
      <ul className="space-y-2" aria-live="polite">
        {items.map((i) => (
          <li key={i.id} className="rounded-lg border border-line bg-surface p-3 text-sm">
            <div className="flex justify-between gap-3">
              <span className="truncate">{i.status === "done" && i.msg ? i.msg : i.name}</span>
              <span className={`shrink-0 ${color[i.status]}`}>{i.status === "error" || i.status === "duplicate" ? i.msg : i.status === "review" ? "ready to review" : i.status}</span>
            </div>
            {i.status === "review" && i.form && (
              <div className="mt-3 flex gap-3">
                {i.coverUrl ? <img src={i.coverUrl} alt="" className="h-28 w-20 shrink-0 rounded object-cover" /> : <div className="grid h-28 w-20 shrink-0 place-items-center rounded bg-sunken text-xs text-muted">No cover</div>}
                <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                  <label className="sm:col-span-2"><span className="text-xs text-muted">Title</span><input className="input" value={i.form.title} maxLength={500} onChange={(e) => setField(i.id, "title", e.target.value)} /></label>
                  <label className="sm:col-span-2"><span className="text-xs text-muted">Authors (comma separated)</span><input className="input" value={i.form.authors} onChange={(e) => setField(i.id, "authors", e.target.value)} /></label>
                  <label><span className="text-xs text-muted">Series</span><input className="input" value={i.form.series} maxLength={300} onChange={(e) => setField(i.id, "series", e.target.value)} /></label>
                  <label><span className="text-xs text-muted">Volume number</span><input className="input" inputMode="decimal" value={i.form.seriesIndex} onChange={(e) => setField(i.id, "seriesIndex", e.target.value)} /></label>
                  <label><span className="text-xs text-muted">Language</span><input className="input" value={i.form.language} maxLength={20} onChange={(e) => setField(i.id, "language", e.target.value)} /></label>
                  <label><span className="text-xs text-muted">Publisher</span><input className="input" value={i.form.publisher} maxLength={300} onChange={(e) => setField(i.id, "publisher", e.target.value)} /></label>
                  <div className="sm:col-span-2"><CategoryPicker value={i.cats ?? []} onChange={(ids) => patch(i.id, { cats: ids })} /></div>
                  <label className="sm:col-span-2"><span className="text-xs text-muted">Description</span><textarea className="input" rows={3} value={i.form.description} maxLength={5000} onChange={(e) => setField(i.id, "description", e.target.value)} /></label>
                </div>
              </div>
            )}
            {i.status === "review" && (
              <div className="mt-2 flex gap-4">
                <button className="text-link hover:underline" onClick={() => void startUploads([i.id])}>Upload</button>
                <button className="text-muted hover:underline" onClick={() => remove(i.id)}>Remove</button>
              </div>
            )}
            {i.status === "error" && i.file && (
              <button className="mt-2 text-link hover:underline" onClick={() => { const f = i.file!; remove(i.id); void add([f]); }}>Try again</button>
            )}
            {i.status === "uploading" && (
              <div className="mt-2 h-1 rounded bg-sunken"><div className="h-1 rounded bg-accent" style={{ width: `${i.pct * 100}%` }} /></div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
