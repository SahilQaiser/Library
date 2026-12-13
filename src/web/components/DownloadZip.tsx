import { useRef, useState } from "react";
import { readWithProgress } from "../lib/download";
import { makeZip, zipName } from "../lib/zip";
import type { Book } from "../lib/api";

const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(n >= 10485760 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Download every volume of a bundle or series as one ZIP. Files are fetched and packed in the browser. */
export default function DownloadZip({ title, books }: { title: string; books: (Pick<Book, "id" | "title" | "format" | "sizeBytes"> & { label?: string | null })[] }) {
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [pct, setPct] = useState(0);
  const [err, setErr] = useState("");
  const cancel = useRef(false);
  if (!books.length) return null;
  const total = books.reduce((n, b) => n + b.sizeBytes, 0);

  async function run() {
    setBusy(true); setErr(""); setPct(0); cancel.current = false;
    try {
      const taken = new Set<string>();
      const entries = [];
      let got = 0;
      for (const [i, b] of books.entries()) {
        if (cancel.current) return;
        setText(`Downloading ${i + 1} of ${books.length}…`);
        const res = await fetch(`/files/${b.id}`);
        if (!res.ok) throw new Error(res.status === 401 ? "Please sign in again" : `Couldn’t download “${b.title}”`);
        const blob = await readWithProgress(res, b.sizeBytes, (f) => setPct((got + f * b.sizeBytes) / (total || 1) * 0.9), () => cancel.current);
        if (!blob) return;
        got += b.sizeBytes;
        entries.push({ name: zipName(`${String(i + 1).padStart(2, "0")} - ${b.title}.${b.format}`, taken), data: blob });
      }
      setText("Packing…");
      const zip = await makeZip(entries, (f) => setPct(0.9 + f * 0.1));
      const url = URL.createObjectURL(zip);
      const a = document.createElement("a");
      a.href = url; a.download = `${zipName(title, new Set())}.zip`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setText("");
    } catch (e: any) {
      setErr(e.message || "The download failed. Please try again.");
    } finally { setBusy(false); setPct(0); }
  }

  return (
    <div>
      {busy ? (
        <div className="space-y-1.5">
          <div className="relative overflow-hidden rounded-md border border-line bg-surface px-3 py-3 text-center text-sm font-medium sm:py-2">
            <span className="absolute inset-y-0 left-0 bg-accent/20" style={{ width: `${pct * 100}%` }} />
            <span className="relative">{text} {Math.round(pct * 100)}%</span>
          </div>
          <button className="block w-full text-center text-sm text-muted hover:underline" onClick={() => { cancel.current = true; }}>Cancel</button>
        </div>
      ) : (
        <button className="btn-ghost w-full" onClick={() => void run()}>⤓ Download ZIP · {size(total)}</button>
      )}
      {err && <p role="alert" className="mt-1 text-sm text-red-700 dark:text-red-400">{err}</p>}
    </div>
  );
}
