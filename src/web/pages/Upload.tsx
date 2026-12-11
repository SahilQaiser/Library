import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../lib/api";
import { extract, detectFormat } from "../lib/extract";
import { useAuth } from "../lib/auth";

type Status = "queued" | "reading" | "uploading" | "done" | "duplicate" | "error";
interface Item { id: number; name: string; status: Status; pct: number; msg?: string; file?: File; }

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
  const running = useRef(false);
  const nextId = useRef(0);
  const queue = useRef<{ f: File; id: number }[]>([]);

  const patch = (id: number, p: Partial<Item>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));

  async function process(file: File, id: number) {
    let bookId: string | null = null; // set once the server knows about this upload
    try {
      if (!detectFormat(file.name)) throw new Error("Unsupported file type");
      if (file.size > MAX) throw new Error("Larger than 100 MB");
      patch(id, { status: "reading" });
      const { cover, ...meta } = await extract(file);
      patch(id, { status: "uploading", pct: 0 });
      bookId = (await api<{ id: string }>("/api/books", { method: "POST", json: { ...meta, sizeBytes: file.size, visibility: visRef.current } })).id;
      await put(`/api/books/${bookId}/file`, file, (p) => patch(id, { pct: p }));
      // a cover is optional: if it can't be stored, publish the book without one rather than failing the upload
      if (cover) { try { await put(`/api/books/${bookId}/cover`, cover); } catch { /* no cover */ } }
      await api(`/api/books/${bookId}/commit`, { method: "POST" });
      patch(id, { status: "done", pct: 1, msg: meta.title });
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
    queue.current.push(...list);
    if (running.current) return; // the active loop will pick these up
    running.current = true;
    while (queue.current.length) {
      const n = queue.current.shift()!;
      await process(n.f, n.id);
    }
    running.current = false;
    qc.invalidateQueries({ queryKey: ["books"] });
  }

  const color: Record<Status, string> = {
    queued: "text-muted", reading: "text-link", uploading: "text-link",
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
        <span className="mt-1 text-xs text-muted">Up to 100 MB each. Metadata and covers are extracted in your browser.</span>
        <input type="file" multiple accept=".epub,.mobi,.azw,.azw3,.pdf" className="sr-only"
          onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ""; }} />
      </label>
      <ul className="space-y-2" aria-live="polite">
        {items.map((i) => (
          <li key={i.id} className="rounded-lg border border-line bg-surface p-3 text-sm">
            <div className="flex justify-between gap-3">
              <span className="truncate">{i.status === "done" && i.msg ? i.msg : i.name}</span>
              <span className={`shrink-0 ${color[i.status]}`}>{i.status === "error" || i.status === "duplicate" ? i.msg : i.status}</span>
            </div>
            {i.status === "error" && i.file && (
              <button className="mt-2 text-link hover:underline" onClick={() => { const f = i.file!; setItems((xs) => xs.filter((x) => x.id !== i.id)); void add([f]); }}>Try again</button>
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
