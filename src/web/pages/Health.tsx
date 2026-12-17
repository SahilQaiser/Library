import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { confirmThen } from "../lib/dialog";
import { RowsSkeleton } from "../components/Skeleton";
import { COMMON_LANGUAGES } from "./Upload";

interface Row { id: string; title: string; authors: string[]; format: string; language: string | null; series: string | null }
interface Check { id: string; title: string; hint: string; fix: "authors" | "language" | "category" | null; count: number; books: Row[] }
interface Health { total: number; checks: Check[]; duplicates: number; pending: number }

const books = (n: number) => `${n.toLocaleString()} book${n === 1 ? "" : "s"}`;
const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 50);

function CheckCard({ check, onDone }: { check: Check; onDone: (text: string) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [value, setValue] = useState("");
  const [err, setErr] = useState("");
  const cats = useQuery({ queryKey: ["categories"], queryFn: () => api<{ categories: { id: string; name: string }[] }>("/api/categories"), enabled: open && check.fix === "category" });
  const catName = cats.data?.categories.find((c) => c.id === value)?.name ?? "";

  const apply = useMutation({
    mutationFn: async () => {
      const bookIds = [...picked];
      if (check.fix === "category") return api("/api/books/bulk-categories", { method: "POST", json: { bookIds, add: [value] } });
      if (check.fix === "authors") return api("/api/books/bulk-edit", { method: "POST", json: { bookIds, authors: { mode: "set", names: value.split(",").map((a) => a.trim()).filter(Boolean) } } });
      return api("/api/books/bulk-edit", { method: "POST", json: { bookIds, language: value.trim() } });
    },
    onMutate: () => setErr(""),
    onSuccess: () => {
      // The message goes to the page, not this card: when the last book is fixed the card itself disappears.
      onDone(`Updated ${books(picked.size)}${check.fix === "authors" ? `: author set to “${value.trim()}”` : check.fix === "language" ? `: language set to “${value.trim()}”` : catName ? `: added to “${catName}”` : ""}.`);
      setPicked(new Set()); setValue("");
      for (const k of ["health", "books", "categories", "bundles", "duplicates"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: Error) => setErr(e.message),
  });
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const ready = picked.size > 0 && (check.fix === "category" ? !!value : value.trim() !== "");
  const go = () => {
    // Authors and language replace what is there now, so say exactly what is about to change.
    if (check.fix === "authors") confirmThen(`Set the author of ${books(picked.size)} to “${value.trim()}”? This replaces any author they have now.`, () => apply.mutate(), { confirmLabel: "Set author" });
    else if (check.fix === "language") confirmThen(`Set the language of ${books(picked.size)} to “${value.trim()}”? This replaces any language they have now.`, () => apply.mutate(), { confirmLabel: "Set language" });
    else apply.mutate();
  };
  const panel = `check-${check.id}`;

  return (
    <section className="card overflow-hidden" aria-labelledby={`${panel}-h`}>
      <div className="relative flex items-center gap-3 px-4 py-3 hover:bg-sunken/40">
        <div className="min-w-0 flex-1">
          <h2 id={`${panel}-h`} className="font-medium">
            <button className="text-left after:absolute after:inset-0" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>{check.title}</button>
          </h2>
          <p className="text-xs text-muted">{check.hint}</p>
        </div>
        <span className="shrink-0 rounded-full bg-sunken px-2.5 py-0.5 text-sm font-semibold tabular-nums">{check.count}<span className="sr-only"> {check.count === 1 ? "book" : "books"}</span></span>
        <span className="shrink-0 text-muted" aria-hidden>{open ? "▴" : "▾"}</span>
      </div>
      {open && (
        <div id={panel} className="border-t border-line">
          {check.fix && (
            <div className="space-y-2 border-b border-line bg-sunken/50 px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <button className="tap rounded px-1 text-link hover:underline" onClick={() => setPicked(new Set(check.books.map((b) => b.id)))}>Select all {check.books.length}</button>
                {picked.size > 0 && <button className="tap rounded px-1 text-muted hover:underline" onClick={() => setPicked(new Set())}>Clear</button>}
                <span className="text-muted" role="status">{picked.size} selected</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {check.fix === "category" ? (
                  <select className="input !w-auto !py-1.5" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Category to add">
                    <option value="">Add to category…</option>
                    {cats.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                ) : (
                  <>
                    <input className="input !w-56 !py-1.5" value={value} onChange={(e) => setValue(e.target.value)} placeholder={check.fix === "authors" ? "Author name(s), comma separated" : "Language, e.g. ur or Urdu"}
                      aria-label={check.fix === "authors" ? "Author names to set" : "Language to set"} list={check.fix === "language" ? "health-languages" : undefined} maxLength={check.fix === "language" ? 20 : 200} />
                    {check.fix === "language" && <datalist id="health-languages">{COMMON_LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</datalist>}
                  </>
                )}
                <button className="btn !py-1.5" disabled={!ready || apply.isPending} onClick={go}>{apply.isPending ? "Saving…" : `Apply to ${picked.size ? books(picked.size) : "selected"}`}</button>
              </div>
              {err && <p role="alert" className="text-red-700 dark:text-red-400">{err}</p>}
            </div>
          )}
          <ul className="divide-y divide-line sm:max-h-96 sm:overflow-y-auto" aria-label={check.title}>
            {check.books.map((b) => (
              <li key={b.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                {check.fix && (
                  <label className="tap -m-2 grid shrink-0 place-items-center p-2">
                    <input type="checkbox" className="h-5 w-5 accent-[var(--c-accent)]" checked={picked.has(b.id)} onChange={() => toggle(b.id)} aria-label={`Select ${b.title}`} />
                  </label>
                )}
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
  const [done, setDone] = useState("");
  const h = q.data;
  const open = h?.checks.filter((c) => c.count > 0) ?? [];
  const clean = h?.checks.filter((c) => c.count === 0) ?? [];
  const attention = h ? open.filter((c) => c.id !== "no-description").length + (h.duplicates ? 1 : 0) + (h.pending ? 1 : 0) : 0;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Library health</h1>
        <button className="btn-ghost ml-auto !py-1.5 text-sm" onClick={() => { setDone(""); void q.refetch(); }} disabled={q.isFetching}>{q.isFetching ? "Checking…" : "Check again"}</button>
      </div>
      <p id="health-msg" tabIndex={-1} role="status" className={done ? "rounded-lg bg-green-500/10 p-3 text-sm text-green-800 outline-none dark:text-green-300" : "sr-only"}>{done}</p>
      {q.isLoading && <RowsSkeleton cover={false} />}
      {q.isError && !h && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t check the library: {(q.error as Error)?.message}. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>}
      {h && (
        <>
          <p className="text-sm text-muted">
            {h.total.toLocaleString()} {h.total === 1 ? "book" : "books"} checked. {attention === 0 ? "Everything important is in place." : `${attention} ${attention === 1 ? "thing" : "things"} could use a look.`}
          </p>

          {(h.duplicates > 0 || h.pending > 0) && (
            <div className="space-y-3">
              {h.duplicates > 0 && (
                <Link to="/admin/duplicates" className="card flex items-center justify-between gap-3 px-4 py-3 hover:bg-sunken">
                  <span><span className="block font-medium">Possible duplicates</span><span className="block text-xs text-muted">The same book uploaded as different files.</span></span>
                  <span className="shrink-0 rounded-full bg-sunken px-2.5 py-0.5 text-sm font-semibold tabular-nums">{h.duplicates} {h.duplicates === 1 ? "group" : "groups"}</span>
                </Link>
              )}
              {h.pending > 0 && (
                <Link to="/admin/storage" className="card flex items-center justify-between gap-3 px-4 py-3 hover:bg-sunken">
                  <span><span className="block font-medium">Unfinished uploads</span><span className="block text-xs text-muted">Using space without appearing in the library. Clear them on the Storage page.</span></span>
                  <span className="shrink-0 rounded-full bg-sunken px-2.5 py-0.5 text-sm font-semibold tabular-nums">{h.pending}</span>
                </Link>
              )}
            </div>
          )}
          {open.map((c) => <CheckCard key={c.id} check={c} onDone={(t) => { setDone(t); focusSoon("health-msg"); }} />)}
          {clean.length > 0 && (
            <p className="text-sm text-muted">All fine: {clean.map((c) => c.title.toLowerCase()).join(", ")}.</p>
          )}
        </>
      )}
    </div>
  );
}
