import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";

interface Row { id: string; title: string; authors: string[]; format: string; language: string | null; series: string | null }
interface Check { id: string; title: string; hint: string; fix: "authors" | "language" | "category" | null; count: number; books: Row[] }
interface Health { total: number; checks: Check[]; duplicates: number; pending: number }

function CheckCard({ check }: { check: Check }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [value, setValue] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const cats = useQuery({ queryKey: ["categories"], queryFn: () => api<{ categories: { id: string; name: string }[] }>("/api/categories"), enabled: open && check.fix === "category" });

  const apply = useMutation({
    mutationFn: async () => {
      const bookIds = [...picked];
      if (check.fix === "category") return api("/api/books/bulk-categories", { method: "POST", json: { bookIds, add: [value] } });
      if (check.fix === "authors") return api("/api/books/bulk-edit", { method: "POST", json: { bookIds, authors: { mode: "set", names: value.split(",").map((a) => a.trim()).filter(Boolean) } } });
      return api("/api/books/bulk-edit", { method: "POST", json: { bookIds, language: value.trim() } });
    },
    onSuccess: () => {
      setMsg({ ok: true, text: `Updated ${picked.size} book${picked.size === 1 ? "" : "s"}.` });
      setPicked(new Set()); setValue("");
      for (const k of ["health", "books", "categories", "bundles", "duplicates"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: Error) => setMsg({ ok: false, text: e.message }),
  });
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const ready = picked.size > 0 && (check.fix === "category" ? !!value : value.trim() !== "");

  return (
    <section className="card overflow-hidden">
      <button className="flex w-full items-center gap-3 px-4 py-3 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{check.title}</span>
          <span className="block text-xs text-muted">{check.hint}</span>
        </span>
        <span className="shrink-0 rounded-full bg-sunken px-2.5 py-0.5 text-sm font-semibold tabular-nums">{check.count}</span>
        <span className="shrink-0 text-muted" aria-hidden>{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="border-t border-line">
          {check.fix && (
            <div className="space-y-2 border-b border-line bg-sunken/50 px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-3">
                <button className="text-link hover:underline" onClick={() => setPicked(new Set(check.books.map((b) => b.id)))}>Select all {check.books.length}</button>
                {picked.size > 0 && <button className="text-muted hover:underline" onClick={() => setPicked(new Set())}>Clear</button>}
                <span className="text-muted">{picked.size} selected</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {check.fix === "category" ? (
                  <select className="input !w-auto !py-1.5" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Category to add">
                    <option value="">Add to category…</option>
                    {cats.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                ) : (
                  <input className="input !w-56 !py-1.5" value={value} onChange={(e) => setValue(e.target.value)} placeholder={check.fix === "authors" ? "Author name(s), comma separated" : "Language, e.g. Urdu"} maxLength={check.fix === "language" ? 20 : 200} />
                )}
                <button className="btn !py-1.5" disabled={!ready || apply.isPending} onClick={() => apply.mutate()}>{apply.isPending ? "Saving…" : "Apply to selected"}</button>
              </div>
              {msg && <p role="status" className={msg.ok ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}>{msg.text}</p>}
            </div>
          )}
          <ul className="max-h-96 divide-y divide-line overflow-y-auto">
            {check.books.map((b) => (
              <li key={b.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                {check.fix && <input type="checkbox" className="h-4 w-4 shrink-0 accent-[var(--c-accent)]" checked={picked.has(b.id)} onChange={() => toggle(b.id)} aria-label={`Select ${b.title}`} />}
                <Link to={`/book/${b.id}`} dir="auto" className="min-w-0 flex-1 truncate text-link hover:underline">{b.title}</Link>
                <span className="hidden max-w-[10rem] shrink-0 truncate text-xs text-muted sm:block" dir="auto">{b.authors.join(", ")}</span>
                <span className="shrink-0 text-xs uppercase text-muted">{b.format}</span>
              </li>
            ))}
          </ul>
          {check.count > check.books.length && <p className="px-4 py-2 text-xs text-muted">Showing the first {check.books.length} of {check.count}. Fix some and check again.</p>}
        </div>
      )}
    </section>
  );
}

export default function HealthPage() {
  const q = useQuery({ queryKey: ["health"], queryFn: () => api<Health>("/api/admin/health"), refetchOnWindowFocus: false });
  if (q.isLoading) return <p className="text-muted">Checking the library…</p>;
  if (q.isError || !q.data) return <p role="alert" className="text-red-700 dark:text-red-400">Couldn’t check the library: {(q.error as Error)?.message}</p>;
  const h = q.data;
  const open = h.checks.filter((c) => c.count > 0);
  const clean = h.checks.filter((c) => c.count === 0);
  const attention = open.filter((c) => c.id !== "no-description").length + (h.duplicates ? 1 : 0) + (h.pending ? 1 : 0);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Library health</h1>
        <button className="btn-ghost ml-auto !py-1.5 text-sm" onClick={() => void q.refetch()} disabled={q.isFetching}>{q.isFetching ? "Checking…" : "Check again"}</button>
      </div>
      <p className="text-sm text-muted">
        {h.total.toLocaleString()} {h.total === 1 ? "book" : "books"} checked. {attention === 0 ? "Everything important is in place." : `${attention} ${attention === 1 ? "thing" : "things"} could use a look.`}
      </p>

      {(h.duplicates > 0 || h.pending > 0) && (
        <div className="space-y-3">
          {h.duplicates > 0 && (
            <Link to="/admin/duplicates" className="card flex items-center justify-between gap-3 px-4 py-3 hover:bg-sunken">
              <span><span className="block font-medium">Possible duplicates</span><span className="block text-xs text-muted">The same book uploaded as different files.</span></span>
              <span className="rounded-full bg-sunken px-2.5 py-0.5 text-sm font-semibold tabular-nums">{h.duplicates}</span>
            </Link>
          )}
          {h.pending > 0 && (
            <Link to="/admin/storage" className="card flex items-center justify-between gap-3 px-4 py-3 hover:bg-sunken">
              <span><span className="block font-medium">Unfinished uploads</span><span className="block text-xs text-muted">Using space without appearing in the library. Clear them on the Storage page.</span></span>
              <span className="rounded-full bg-sunken px-2.5 py-0.5 text-sm font-semibold tabular-nums">{h.pending}</span>
            </Link>
          )}
        </div>
      )}
      {open.map((c) => <CheckCard key={c.id} check={c} />)}
      {clean.length > 0 && (
        <p className="text-sm text-muted">All fine: {clean.map((c) => c.title.toLowerCase()).join(", ")}.</p>
      )}
    </div>
  );
}
