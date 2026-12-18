import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { confirmThen } from "../lib/dialog";
import { RowsSkeleton } from "../components/Skeleton";
import { COMMON_LANGUAGES } from "./Upload";

interface Row { id: string; title: string; authors: string[]; format: string; language: string | null; series: string | null }
interface Check { id: string; title: string; hint: string; fix: "authors" | "language" | "category" | null; count: number; books: Row[] }
interface Health { total: number; checks: Check[]; duplicates: number; pending: number; needAttention: number }

const NICE = new Set(["no-cover", "no-description"]); // helpful to fix, but nothing breaks without them
/** A title that came from a file name, tidied: no file ending, underscores and doubled spaces become single spaces. */
const tidyTitle = (t: string) => t.replace(/\.(epub|pdf|mobi|azw3?|txt)$/i, "").replace(/_+/g, " ").replace(/\s+/g, " ").trim();

const books = (n: number) => `${n.toLocaleString()} book${n === 1 ? "" : "s"}`;
const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 50);

function CheckCard({ check, onDone }: { check: Check; onDone: (text: string) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [value, setValue] = useState("");
  const [err, setErr] = useState("");
  const [newCat, setNewCat] = useState<string | null>(null); // the name being typed for a category that is missing, or null when the box is closed
  const [catMsg, setCatMsg] = useState("");
  const fix: Check["fix"] | "title" = check.fix ?? (check.id === "filename-title" ? "title" : null);
  const cats = useQuery({ queryKey: ["categories"], queryFn: () => api<{ categories: { id: string; name: string }[] }>("/api/categories"), enabled: open && fix === "category" });
  const catName = cats.data?.categories.find((c) => c.id === value)?.name ?? "";

  const addCat = useMutation({
    mutationFn: (n: string) => api<{ id: string; name: string }>("/api/categories", { method: "POST", json: { name: n } }),
    onMutate: () => { setErr(""); setCatMsg(""); },
    onSuccess: (r) => { setValue(r.id); setNewCat(null); setCatMsg(`Added “${r.name}” and chose it.`); void qc.invalidateQueries({ queryKey: ["categories"] }); },
    onError: (e: Error) => setErr(e.message),
  });
  const submitCat = () => {
    const n = (newCat ?? "").trim().replace(/\s+/g, " ");
    if (!n) return;
    const have = cats.data?.categories.find((c) => c.name.toLowerCase() === n.toLowerCase()); // already there: just choose it
    if (have) { setValue(have.id); setNewCat(null); setCatMsg(`“${have.name}” already exists. Chose it.`); return; }
    addCat.mutate(n);
  };

  const apply = useMutation({
    mutationFn: async () => {
      const bookIds = [...picked];
      if (fix === "title") { // renamed one by one (there is no bulk title edit), counting what works
        let ok = 0, bad = 0;
        for (const b of check.books.filter((x) => picked.has(x.id))) { try { await api(`/api/books/${b.id}`, { method: "PATCH", json: { title: tidyTitle(b.title) } }); ok++; } catch { bad++; } }
        if (bad) throw new Error(`${ok} renamed, but ${bad} couldn’t be renamed. Check again to see what is left.`);
        return null;
      }
      if (fix === "category") return api("/api/books/bulk-categories", { method: "POST", json: { bookIds, add: [value] } });
      if (fix === "authors") return api("/api/books/bulk-edit", { method: "POST", json: { bookIds, authors: { mode: "set", names: value.split(",").map((a) => a.trim()).filter(Boolean) } } });
      return api("/api/books/bulk-edit", { method: "POST", json: { bookIds, language: value.trim() } });
    },
    onMutate: () => setErr(""),
    onSuccess: () => {
      // The message goes to the page, not this card: when the last book is fixed the card itself disappears.
      onDone(`${fix === "title" ? "Renamed" : "Updated"} ${books(picked.size)}${fix === "authors" ? `: author set to “${value.trim()}”` : fix === "language" ? `: language set to “${value.trim()}”` : catName ? `: added to “${catName}”` : ""}.`);
      setPicked(new Set()); setValue("");
      for (const k of ["health", "books", "categories", "bundles", "duplicates"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: Error) => setErr(e.message),
  });
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const ready = picked.size > 0 && (fix === "title" ? check.books.some((b) => picked.has(b.id) && tidyTitle(b.title) !== b.title) : fix === "category" ? !!value : value.trim() !== "");
  const go = () => {
    // Authors and language replace what is there now, so say exactly what is about to change.
    if (fix === "title") confirmThen(`Rename ${books(picked.size)}? Each title loses its file ending and underscores, as shown in the list.`, () => apply.mutate(), { confirmLabel: "Rename" });
    else if (fix === "authors") confirmThen(`Set the author of ${books(picked.size)} to “${value.trim()}”? This replaces any author they have now.`, () => apply.mutate(), { confirmLabel: "Set author" });
    else if (fix === "language") confirmThen(`Set the language of ${books(picked.size)} to “${value.trim()}”? This replaces any language they have now.`, () => apply.mutate(), { confirmLabel: "Set language" });
    else apply.mutate();
  };
  const panel = `check-${check.id}`;

  return (
    <section className="card overflow-hidden" aria-labelledby={`${panel}-h`}>
      <div className="relative flex items-center gap-3 px-4 py-3 hover:bg-sunken/40">
        <div className="min-w-0 flex-1">
          <h3 id={`${panel}-h`} className="font-medium">
            <button className="text-left after:absolute after:inset-0" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>{check.title}</button>
          </h3>
          <p className="text-xs text-muted">{check.hint}</p>
        </div>
        <span className="shrink-0 rounded-full bg-sunken px-2.5 py-0.5 text-sm font-semibold tabular-nums">{check.count}<span className="sr-only"> {check.count === 1 ? "book" : "books"}</span></span>
        <span className="shrink-0 text-muted" aria-hidden>{open ? "▴" : "▾"}</span>
      </div>
      {open && (
        <div id={panel} className="border-t border-line">
          {fix && (
            <div className="space-y-2 border-b border-line bg-sunken/50 px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <button className="tap rounded px-1 text-link hover:underline" onClick={() => setPicked(new Set(check.books.map((b) => b.id)))}>Select all {check.books.length}</button>
                {picked.size > 0 && <button className="tap rounded px-1 text-muted hover:underline" onClick={() => setPicked(new Set())}>Clear</button>}
                <span className="text-muted" role="status">{picked.size} selected</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {fix === "title" ? (
                  <span className="text-muted">The new title is shown under each one. Nothing else changes.</span>
                ) : fix === "category" ? (
                  <>
                  <select className="input !w-auto !py-1.5" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Category to add">
                    <option value="">Add to category…</option>
                    {cats.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                    {newCat === null
                      ? <button type="button" className="tap rounded px-2 text-link hover:underline" onClick={() => { setNewCat(""); setCatMsg(""); }}>+ New category</button>
                      : (
                        <span className="flex flex-wrap items-center gap-2" role="group" aria-label="Add a category">
                          <input className="input !w-48 !py-1.5" value={newCat} maxLength={50} autoFocus placeholder="New category" aria-label="New category name" onChange={(e) => setNewCat(e.target.value)}
                            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submitCat(); } if (e.key === "Escape") setNewCat(null); }} />
                          <button type="button" className="btn-ghost !py-1.5" disabled={addCat.isPending || !newCat.trim()} onClick={submitCat}>{addCat.isPending ? "Adding…" : "Add and choose"}</button>
                          <button type="button" className="btn-ghost !py-1.5" onClick={() => setNewCat(null)}>Cancel</button>
                        </span>
                      )}
                  </>
                ) : (
                  <>
                    <input className="input !w-56 !py-1.5" value={value} onChange={(e) => setValue(e.target.value)} placeholder={fix === "authors" ? "Author name(s), comma separated" : "Language, e.g. ur or Urdu"}
                      aria-label={fix === "authors" ? "Author names to set" : "Language to set"} list={fix === "language" ? "health-languages" : undefined} maxLength={fix === "language" ? 20 : 200} />
                    {fix === "language" && <datalist id="health-languages">{COMMON_LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</datalist>}
                  </>
                )}
                <button className="btn !py-1.5" disabled={!ready || apply.isPending} onClick={go}>{apply.isPending ? "Saving…" : `Apply to ${picked.size ? books(picked.size) : "selected"}`}</button>
              </div>
              <p role="status" className={catMsg ? "text-green-700 dark:text-green-400" : "sr-only"}>{catMsg}</p>
              {err && <p role="alert" className="text-red-700 dark:text-red-400">{err}</p>}
            </div>
          )}
          <ul className="divide-y divide-line sm:max-h-96 sm:overflow-y-auto" aria-label={check.title}>
            {check.books.map((b) => (
              <li key={b.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                {fix && (
                  <label className="tap -m-2 grid shrink-0 place-items-center p-2">
                    <input type="checkbox" className="h-5 w-5 accent-[var(--c-accent)]" checked={picked.has(b.id)} onChange={() => toggle(b.id)} aria-label={`Select ${b.title}`} />
                  </label>
                )}
                <span className="min-w-0 flex-1">
                  <Link to={`/book/${b.id}`} dir="auto" className="block truncate text-link hover:underline">{b.title}</Link>
                  {fix === "title" && tidyTitle(b.title) !== b.title && <span dir="auto" className="block truncate text-xs text-muted">becomes: {tidyTitle(b.title)}</span>}
                </span>
                <span className="hidden max-w-[10rem] shrink-0 truncate text-xs text-muted sm:block" dir="auto">{b.authors.join(", ")}</span>
                <span className="shrink-0 text-xs uppercase text-muted">{b.format}</span>
                <Link to={`/book/${b.id}?edit=1`} className="tap shrink-0 rounded px-2 text-xs text-link hover:underline" aria-label={`Edit ${b.title}`}>Edit</Link>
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
  const q = useQuery({ queryKey: ["health"], queryFn: () => api<Health>("/api/admin/health"), staleTime: 30_000 }); // checked again when you come back to the tab, so a fix made on a book page shows up
  const [done, setDone] = useState("");
  const h = q.data;
  const qc = useQueryClient();
  const open = h?.checks.filter((c) => c.count > 0) ?? [];
  const important = open.filter((c) => !NICE.has(c.id));
  const nice = open.filter((c) => NICE.has(c.id));
  const purge = useMutation({
    mutationFn: () => api<{ removed: number }>("/api/admin/purge-pending", { method: "POST" }),
    onSuccess: (r) => { setDone(`Cleared ${r.removed} unfinished upload${r.removed === 1 ? "" : "s"}.`); focusSoon("health-msg"); for (const k of ["health", "storage"]) qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e: Error) => { setDone(""); setPurgeErr(e.message); },
  });
  const [purgeErr, setPurgeErr] = useState("");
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
          <div>
            <p className="text-sm text-muted">
              {h.total.toLocaleString()} {h.total === 1 ? "book" : "books"} checked. {attention === 0 ? "Everything important is in place." : `${h.needAttention.toLocaleString()} of them need${h.needAttention === 1 ? "s" : ""} a look.`}
            </p>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-label="Books with nothing to fix" aria-valuemin={0} aria-valuemax={h.total} aria-valuenow={Math.max(0, h.total - h.needAttention)} aria-valuetext={`${Math.max(0, h.total - h.needAttention)} of ${h.total} books have nothing to fix`}>
              <div className="h-full rounded-full bg-accent" style={{ width: `${h.total ? ((h.total - h.needAttention) / h.total) * 100 : 100}%` }} />
            </div>
          </div>

          {(h.duplicates > 0 || h.pending > 0) && (
            <div className="space-y-3">
              {h.duplicates > 0 && (
                <Link to="/admin/duplicates" className="card flex items-center justify-between gap-3 px-4 py-3 hover:bg-sunken">
                  <span><span className="block font-medium">Possible duplicates</span><span className="block text-xs text-muted">The same book uploaded as different files.</span></span>
                  <span className="shrink-0 rounded-full bg-sunken px-2.5 py-0.5 text-sm font-semibold tabular-nums">{h.duplicates} {h.duplicates === 1 ? "group" : "groups"}</span>
                </Link>
              )}
              {h.pending > 0 && (
                <div className="card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1 basis-56"><span className="block font-medium">Unfinished uploads <span className="rounded-full bg-sunken px-2.5 py-0.5 text-sm font-semibold tabular-nums">{h.pending}</span></span><span className="block text-xs text-muted">Using space without appearing in the library. Only ones left untouched for an hour are cleared. <Link to="/admin/storage" className="text-link hover:underline">See storage</Link></span></span>
                  <button className="btn-ghost !py-1.5 text-sm" disabled={purge.isPending}
                    onClick={() => confirmThen(`Clear ${h.pending} unfinished upload${h.pending === 1 ? "" : "s"}? Their partial files are deleted. Finished books are not touched.`, () => { setPurgeErr(""); purge.mutate(); }, { confirmLabel: "Clear", danger: true })}>{purge.isPending ? "Clearing…" : "Clear them"}</button>
                  {purgeErr && <p role="alert" className="basis-full text-sm text-red-700 dark:text-red-400">{purgeErr}</p>}
                </div>
              )}
            </div>
          )}
          {important.length > 0 && (
            <section aria-labelledby="needs-h" className="space-y-3">
              <h2 id="needs-h" className="border-b border-line pb-2 font-serif text-lg font-bold">Needs attention</h2>
              {important.map((c) => <CheckCard key={c.id} check={c} onDone={(t) => { setDone(t); focusSoon("health-msg"); }} />)}
            </section>
          )}
          {nice.length > 0 && (
            <section aria-labelledby="nice-h" className="space-y-3">
              <h2 id="nice-h" className="border-b border-line pb-2 font-serif text-lg font-bold">Nice to have</h2>
              <p className="text-sm text-muted">Nothing breaks without these, but they make the library easier to browse.</p>
              {nice.map((c) => <CheckCard key={c.id} check={c} onDone={(t) => { setDone(t); focusSoon("health-msg"); }} />)}
            </section>
          )}
          {clean.length > 0 && (
            <p className="text-sm text-muted">All fine: {clean.map((c) => c.title.toLowerCase()).join(", ")}.</p>
          )}
        </>
      )}
    </div>
  );
}
