import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type Book } from "../lib/api";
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
        },
      });
      await api(`/api/books/${book.id}/categories`, { method: "PUT", json: { categoryIds: cats } });
    },
    onSuccess: () => {
      for (const key of ["book", "books", "categories", "bundles", "bundle", "bundle-for", "listBooks", "progress", "lists"]) qc.invalidateQueries({ queryKey: [key] });
      onClose();
    },
  });

  const field = "block space-y-1 text-sm";
  return (
    <form className="card mt-6 max-w-prose space-y-3 p-4" onSubmit={(e) => { e.preventDefault(); if (f.title.trim()) save.mutate(); }}>
      <h2 className="font-serif text-lg font-bold">Edit details</h2>
      <MetadataLookup title={f.title} authors={f.authors} onPick={(d) => setF((x) => ({ ...x, title: d.title || x.title, authors: d.authors.length ? d.authors.join(", ") : x.authors, publisher: d.publisher ?? x.publisher, language: d.language ?? x.language, description: d.description ?? x.description, series: d.series ?? x.series, seriesIndex: d.seriesIndex != null ? String(d.seriesIndex) : x.seriesIndex }))} />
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
      <CategoryPicker value={cats} onChange={setCats} />
      <label className={field}><span className="text-muted">Description</span><textarea className="input min-h-28" value={f.description} onChange={set("description")} /></label>
      {save.isError && <p className="text-sm text-red-700 dark:text-red-400">{(save.error as Error).message}</p>}
      <div className="flex gap-2">
        <button className="btn" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save changes"}</button>
        <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
