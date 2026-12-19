import { useState } from "react";
import { confirmThen } from "../lib/dialog";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, putCover, type Book } from "../lib/api";
import { toWebp } from "../lib/extract";
import { refreshOfflineCover } from "../lib/offline";
import Cover from "./Cover";
import AiCover from "./AiCover";
import AiDescribe from "./AiDescribe";
import ReplaceFile from "./ReplaceFile";
import MetadataLookup from "./MetadataLookup";
import CategoryPicker from "./CategoryPicker";

/** Admin-only form to fix a book's details, e.g. series name and volume number so volumes group correctly. */
export default function BookEditor({ book, onClose }: { book: Book; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    title: book.title,
    authors: book.authors.join(", "),
    series: book.series ?? "",
    seriesIndex: book.seriesIndex != null ? String(book.seriesIndex) : "",
    language: book.language ?? "",
    publisher: book.publisher ?? "",
    description: book.description ?? "",
  });
  const [twoPage, setTwoPage] = useState(!!book.twoPage);
  const [aiDesc, setAiDesc] = useState(!!book.descriptionAi); // the description is still an AI draft
  const [cats, setCats] = useState<string[]>(() => (book.categories ?? []).map((c) => c.id));
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  const save = useMutation({
    mutationFn: async () => {
      const idx = f.seriesIndex.trim() === "" ? null : Number(f.seriesIndex);
      await api(`/api/books/${book.id}`, {
        method: "PATCH",
        json: {
          title: f.title,
          authors: f.authors.split(",").map((a) => a.trim()).filter(Boolean),
          series: f.series.trim() || null,
          seriesIndex: idx !== null && Number.isFinite(idx) ? idx : null,
          language: f.language.trim() || null,
          publisher: f.publisher.trim() || null,
          description: f.description.trim() || null,
          descriptionAi: aiDesc,
          ...(book.format === "pdf" ? { twoPage } : {}),
        },
      });
      await api(`/api/books/${book.id}/categories`, { method: "PUT", json: { categoryIds: cats } });
    },
    onSuccess: () => {
      for (const key of ["book", "books", "categories", "bundles", "bundle", "bundle-for", "listBooks", "progress", "lists"]) qc.invalidateQueries({ queryKey: [key] });
      onClose();
    },
  });

  // the cover saves on its own (not with "Save changes"): pick an image, it is shrunk here and only the small copy is sent
  const [coverMsg, setCoverMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const refreshAll = () => { for (const key of ["book", "books", "bundles", "bundle", "listBooks", "progress", "lists", "duplicates"]) qc.invalidateQueries({ queryKey: [key] }); };
  const setCover = useMutation({
    mutationFn: async (file: File) => {
      const small = await toWebp(file);
      if (!small) throw new Error("Couldn’t read that image. Try a JPEG, PNG or WebP.");
      await putCover(book.id, small);
    },
    onSuccess: () => { setCoverMsg({ ok: true, text: "Cover updated." }); refreshAll(); void refreshOfflineCover(book.id, true); },
    onError: (e: Error) => setCoverMsg({ ok: false, text: e.message }),
  });
  const dropCover = useMutation({
    mutationFn: () => api(`/api/books/${book.id}/cover`, { method: "DELETE" }),
    onSuccess: () => { setCoverMsg({ ok: true, text: "Cover removed." }); refreshAll(); void refreshOfflineCover(book.id, false); },
    onError: (e: Error) => setCoverMsg({ ok: false, text: e.message }),
  });
  const busy = setCover.isPending || dropCover.isPending;

  const field = "block space-y-1 text-sm";
  return (
    <form className="card mt-6 max-w-prose space-y-3 p-4" onSubmit={(e) => { e.preventDefault(); if (f.title.trim()) save.mutate(); }}>
      <h2 className="font-serif text-lg font-bold">Edit details</h2>
      <div className="flex items-start gap-4">
        <Cover book={book} className="w-20 shrink-0" />
        <div className="min-w-0 space-y-2 text-sm">
          <span className="text-muted">Cover</span>
          <div className="flex flex-wrap gap-2">
            <label className={`btn-ghost cursor-pointer !py-1.5 ${busy ? "pointer-events-none opacity-50" : ""}`}>
              {setCover.isPending ? "Uploading…" : book.hasCover ? "Replace cover…" : "Add cover…"}
              <input type="file" accept="image/*" className="sr-only" disabled={busy}
                     onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) { setCoverMsg(null); setCover.mutate(file); } }} />
            </label>
            {book.hasCover && <button type="button" className="btn-ghost !py-1.5" disabled={busy} onClick={() => confirmThen("Remove this cover? The book will show a plain title card instead.", () => dropCover.mutate())}>Remove</button>}
          </div>
          <AiCover title={f.title} authors={f.authors} description={f.description} onUse={async (blob) => { setCoverMsg(null); try { await setCover.mutateAsync(new File([blob], "cover", { type: blob.type })); } catch { /* shown by the mutation */ } }} />
          <p className="text-xs text-muted">Any picture works. It’s shrunk on your device before it’s sent, and your original isn’t kept.</p>
          {coverMsg && <p role="status" className={`text-xs ${coverMsg.ok ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>{coverMsg.text}</p>}
        </div>
      </div>
      <ReplaceFile book={book} />
      <MetadataLookup title={f.title} authors={f.authors} onPick={(d) => { if (d.description) setAiDesc(false); setF((x) => ({ ...x, title: d.title || x.title, authors: d.authors.length ? d.authors.join(", ") : x.authors, publisher: d.publisher ?? x.publisher, language: d.language ?? x.language, description: d.description ?? x.description, series: d.series ?? x.series, seriesIndex: d.seriesIndex != null ? String(d.seriesIndex) : x.seriesIndex })); }} />
      <label className={field}><span className="text-muted">Title</span><input className="input" value={f.title} onChange={set("title")} maxLength={500} required /></label>
      <label className={field}><span className="text-muted">Authors (comma separated)</span><input className="input" value={f.authors} onChange={set("authors")} /></label>
      <div className="grid grid-cols-3 gap-3">
        <label className={`${field} col-span-2`}><span className="text-muted">Series</span><input className="input" value={f.series} onChange={set("series")} placeholder="e.g. The Saga" /></label>
        <label className={field}><span className="text-muted">Volume no.</span><input className="input" type="number" step="any" value={f.seriesIndex} onChange={set("seriesIndex")} placeholder="1" /></label>
      </div>
      <p className="-mt-1 text-xs text-muted">Books with the same series name are grouped automatically, in volume-number order.</p>
      <div className="grid grid-cols-2 gap-3">
        <label className={field}><span className="text-muted">Language</span><input className="input" value={f.language} onChange={set("language")} /></label>
        <label className={field}><span className="text-muted">Publisher</span><input className="input" value={f.publisher} onChange={set("publisher")} /></label>
      </div>
      {book.format === "pdf" && (
        <label className="flex cursor-pointer items-start gap-2.5 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--c-accent)]" checked={twoPage} onChange={(e) => setTwoPage(e.target.checked)} />
          <span><span className="font-medium">Two-page scan</span><span className="block text-xs text-muted">Each sheet holds two book pages. Readers see it split into single pages by default, and can switch back in the reader’s Aa menu.</span></span>
        </label>
      )}
      <CategoryPicker value={cats} onChange={setCats} />
      <label className={field}><span className="flex flex-wrap items-center justify-between gap-2"><span className="text-muted">Description</span>
        <AiDescribe kind="book" name={f.title} current={f.description} facts={[f.authors && `Author: ${f.authors}`, f.series && `Series: ${f.series}`, f.publisher && `Publisher: ${f.publisher}`, f.language && `Language: ${f.language}`, f.description && `Existing text: ${f.description}`].filter(Boolean).join(". ")} onText={(t) => { setAiDesc(true); setF((x) => ({ ...x, description: t })); }} /></span>
        <textarea className="input min-h-28" value={f.description} onChange={set("description")} />{aiDesc && f.description.trim() && <span className="block text-xs text-muted">Marked “written with AI” for readers. <button type="button" className="underline" onClick={() => setAiDesc(false)}>Remove the mark</button> if you rewrote it yourself.</span>}</label>
      {save.isError && <p className="text-sm text-red-700 dark:text-red-400">{(save.error as Error).message}</p>}
      <div className="flex gap-2">
        <button className="btn" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save changes"}</button>
        <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
