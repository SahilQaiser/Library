import { useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { confirmThen, askPrompt } from "../lib/dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Category } from "../lib/api";
import { RowsSkeleton } from "../components/Skeleton";
import Cover from "../components/Cover";

const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 50);
const MANY = 8; // from this many categories on, the list gets a filter box
const books = (n: number) => `${n.toLocaleString()} book${n === 1 ? "" : "s"}`;

type Peek = { total: number; unset: number; onlyHere: number | null; onlyHereTitles: string[]; languages: { label: string; count: number }[]; books: { id: string; title: string; authors: string[]; hasCover: boolean; coverV: number }[] };
/** Names that probably mean the same category: the same letters once punctuation, "&" and a plural ending are ignored. */
const stem = (n: string) => n.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/&/g, "and").replace(/[^\p{L}\p{N}]/gu, "").replace(/ies$/, "y").replace(/s$/, "");
const SHOW = [["all", "All"], ["empty", "Empty"], ["one", "1 book"], ["few", "2–3 books"]] as const;
const inShow = (s: string, n: number) => s === "all" || (s === "empty" && n === 0) || (s === "one" && n === 1) || (s === "few" && n >= 2 && n <= 3);

function Inside({ id, name }: { id: string; name: string }) {
  const p = useQuery({ queryKey: ["categories", "peek", id], queryFn: () => api<Peek>(`/api/categories/${id}/peek`) });
  if (p.isLoading) return <p className="mt-1 rounded-md bg-sunken p-2 text-muted" role="status">Looking inside…</p>;
  if (p.isError || !p.data) return <p role="alert" className="mt-1 rounded-md bg-sunken p-2 text-red-700 dark:text-red-400">Couldn’t look inside. <button className="underline" onClick={() => void p.refetch()}>Try again</button></p>;
  const d = p.data;
  if (!d.total) return <p className="mt-1 rounded-md bg-sunken p-2 text-muted">No books in “{name}”.</p>;
  return (
    <div className="mt-1 space-y-2 rounded-md bg-sunken p-2">
      <p className="text-muted">{d.languages.length ? d.languages.map((l) => `${l.label} ${l.count}`).join(" · ") : "No language set on these books."}{d.unset && d.languages.length ? ` · no language ${d.unset}` : ""}</p>
      <ul className="flex flex-wrap gap-3" aria-label={`Newest books in ${name}`}>
        {d.books.map((b) => (
          <li key={b.id} className="w-16 sm:w-20">
            <Link to={`/book/${b.id}`} className="block" title={`${b.title}${b.authors.length ? ` by ${b.authors.join(", ")}` : ""}`}><Cover book={b} /><span dir="auto" className="mt-1 line-clamp-2 text-xs leading-tight text-link hover:underline">{b.title}</span></Link>
          </li>
        ))}
      </ul>
      {d.total > d.books.length && <p className="text-xs text-muted">The newest {d.books.length} of {d.total}. <Link to={`/books?category=${encodeURIComponent(id)}`} className="text-link hover:underline">See all {d.total}</Link></p>}
    </div>
  );
}

export default function Categories() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["categories"], queryFn: () => api<{ categories: Category[]; uncategorized: number }>("/api/categories") });
  const [name, setName] = useState("");
  const [ok, setOk] = useState("");
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [sortPick, setSort] = useState<"name" | "most" | "fewest" | "order" | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set()); // ticked rows, for acting on several at once
  const [bulkTo, setBulkTo] = useState("");
  const [several, setSeveral] = useState(false);
  const [many, setMany] = useState("");
  const [open, setOpen] = useState<string | null>(null); // the category being looked inside
  const [show, setShow] = useState<(typeof SHOW)[number][0]>("all");
  const [notDupes, setNotDupes] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem("cats-not-dupes") || "[]"); } catch { return []; } });
  const [merging, setMerging] = useState<string | null>(null); // the category whose "merge into" row is open
  const [target, setTarget] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const done = () => { qc.invalidateQueries({ queryKey: ["categories"] }); qc.invalidateQueries({ queryKey: ["books"] }); qc.invalidateQueries({ queryKey: ["book"] }); qc.invalidateQueries({ queryKey: ["health"] }); };
  const start = () => { setOk(""); setError(""); };
  const fail = (e: Error) => { setError(e.message); focusSoon("cat-err"); };

  const add = useMutation({
    mutationFn: (n: string) => api("/api/categories", { method: "POST", json: { name: n } }),
    onMutate: start,
    onSuccess: (_r, n) => { setName(""); setOk(`Added “${n.trim()}”.`); done(); input.current?.focus(); }, // stay in the box: you may want to add more
    onError: fail,
  });
  const rename = useMutation({
    mutationFn: (v: { id: string; from: string; name: string }) => api(`/api/categories/${v.id}`, { method: "PATCH", json: { name: v.name } }),
    onMutate: start,
    onSuccess: (_r, v) => { setOk(`Renamed “${v.from}” to “${v.name.trim()}”.`); done(); focusSoon(`cat-rename-${v.id}`); },
    onError: fail,
  });
  const del = useMutation({
    mutationFn: (v: { id: string; name: string }) => api(`/api/categories/${v.id}`, { method: "DELETE" }),
    onMutate: start,
    onSuccess: (_r, v) => { setOk(`Deleted “${v.name}”.`); done(); focusSoon("cat-msg"); },
    onError: fail,
  });

  const merge = useMutation({
    mutationFn: (v: { id: string; into: string; from: string; to: string }) => api<{ total: number; moved: number }>(`/api/categories/${v.id}/merge`, { method: "POST", json: { into: v.into } }),
    onMutate: start,
    onSuccess: (r, v) => { setOk(`Merged “${v.from}” into “${v.to}”. ${books(r.total)} ${r.total === 1 ? "is" : "are"} now in “${v.to}”.`); setMerging(null); setTarget(""); done(); focusSoon("cat-msg"); },
    onError: fail,
  });
  const clearEmpty = useMutation({
    mutationFn: async (items: Category[]) => { let gone = 0; for (const c of items) { try { await api(`/api/categories/${c.id}`, { method: "DELETE" }); gone++; } catch { /* counted below */ } } return { gone, asked: items.length }; },
    onMutate: start,
    onSuccess: (r) => { if (r.gone < r.asked) { setError(`Deleted ${r.gone}, but ${r.asked - r.gone} couldn’t be deleted.`); focusSoon("cat-err"); } else { setOk(`Deleted ${r.gone} empty categor${r.gone === 1 ? "y" : "ies"}.`); focusSoon("cat-msg"); } done(); },
    onError: fail,
  });

  const reset = () => { setPicked(new Set()); setBulkTo(""); };
  const addMany = useMutation({
    mutationFn: (names: string[]) => api<{ added: string[]; existed: string[]; noRoom: number }>("/api/categories/bulk", { method: "POST", json: { names } }),
    onMutate: start,
    onSuccess: (r) => {
      setOk([r.added.length ? `Added ${r.added.length} categor${r.added.length === 1 ? "y" : "ies"}.` : "Nothing new to add.", r.existed.length ? `Already there: ${r.existed.join(", ")}.` : "", r.noRoom ? `${r.noRoom} not added: the limit is ${200}.` : ""].filter(Boolean).join(" "));
      setMany(""); done(); focusSoon("cat-msg");
    },
    onError: fail,
  });
  const setOrder = useMutation({
    mutationFn: (ids: string[]) => api("/api/categories/order", { method: "PUT", json: { ids } }),
    onMutate: start,
    onSuccess: (_r, ids) => { setOk(ids.length ? "Order saved." : "Back to A to Z."); done(); },
    onError: fail,
  });
  const delMany = useMutation({
    mutationFn: async (items: Category[]) => { let gone = 0; for (const c of items) { try { await api(`/api/categories/${c.id}`, { method: "DELETE" }); gone++; } catch { /* counted below */ } } return { gone, asked: items.length }; },
    onMutate: start,
    onSuccess: (r) => { reset(); if (r.gone < r.asked) { setError(`Deleted ${r.gone}, but ${r.asked - r.gone} couldn’t be deleted.`); focusSoon("cat-err"); } else { setOk(`Deleted ${r.gone} categor${r.gone === 1 ? "y" : "ies"}.`); focusSoon("cat-msg"); } done(); },
    onError: fail,
  });
  const mergeMany = useMutation({
    mutationFn: async (v: { items: Category[]; into: Category }) => { let gone = 0; for (const c of v.items) { try { await api(`/api/categories/${c.id}/merge`, { method: "POST", json: { into: v.into.id } }); gone++; } catch { /* counted below */ } } return { gone, asked: v.items.length, to: v.into.name }; },
    onMutate: start,
    onSuccess: (r) => { reset(); if (r.gone < r.asked) { setError(`Merged ${r.gone}, but ${r.asked - r.gone} couldn’t be merged into “${r.to}”.`); focusSoon("cat-err"); } else { setOk(`Merged ${r.gone} categor${r.gone === 1 ? "y" : "ies"} into “${r.to}”.`); focusSoon("cat-msg"); } done(); },
    onError: fail,
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (name.trim()) add.mutate(name); };
  const all = q.data?.categories ?? [];
  const empty = all.filter((c) => (c.count ?? 0) === 0);
  const similar = useMemo(() => {
    const g = new Map<string, Category[]>();
    for (const c of all) { const k = stem(c.name); if (k) (g.get(k) ?? g.set(k, []).get(k)!).push(c); }
    return [...g.values()].filter((x) => x.length > 1).map((x) => x.sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || a.name.localeCompare(b.name))).filter((x) => !notDupes.includes(x.map((c) => c.id).sort().join("+")));
  }, [all, notDupes]);
  const notThese = (g: Category[]) => { const next = [...notDupes, g.map((c) => c.id).sort().join("+")]; setNotDupes(next); try { localStorage.setItem("cats-not-dupes", JSON.stringify(next)); } catch { /* private mode */ } };
  const top = [...all].sort((a, b) => (b.count ?? 0) - (a.count ?? 0)).filter((c) => (c.count ?? 0) > 0).slice(0, 6);
  const topMax = Math.max(1, ...top.map((c) => c.count ?? 0));
  const shownCount = (s: string) => all.filter((c) => inShow(s, c.count ?? 0)).length;
  const custom = all.some((c) => (c.sortOrder ?? 0) > 0);
  const sort = sortPick ?? (custom ? "order" : "name");
  const list = all
    .filter((c) => inShow(show, c.count ?? 0))
    .filter((c) => !filter.trim() || c.name.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => sort === "order" ? 0 : sort === "most" ? (b.count ?? 0) - (a.count ?? 0) || a.name.localeCompare(b.name) : sort === "fewest" ? (a.count ?? 0) - (b.count ?? 0) || a.name.localeCompare(b.name) : a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const canMove = sort === "order" && !filter.trim() && show === "all";
  const move = (i: number, by: -1 | 1) => { const ids = all.map((c) => c.id); const j = i + by; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j]!, ids[i]!]; setOrder.mutate(ids); };
  const chosen = all.filter((c) => picked.has(c.id));
  const busy = addMany.isPending || setOrder.isPending || delMany.isPending || mergeMany.isPending || add.isPending || rename.isPending || del.isPending || merge.isPending || clearEmpty.isPending;
  const none = q.data?.uncategorized ?? 0;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Categories</h1>
      <p className="text-sm text-muted">Only admins create, rename, merge and delete categories. Admins, and each book’s uploader for their own books, can put a book in categories (on the book’s page or while uploading). Other members can only filter the library by them.</p>
      <form className="space-y-1" onSubmit={submit}>
        <div className="flex gap-2">
          <input ref={input} className="input" value={name} maxLength={50} placeholder="New category, e.g. Science Fiction" aria-label="New category name" aria-describedby="cat-hint" onChange={(e) => setName(e.target.value)} />
          <button className="btn shrink-0" disabled={add.isPending || !name.trim()}>{add.isPending ? "Adding…" : "Add"}</button>
        </div>
        <p id="cat-hint" className="text-xs text-muted">Up to 50 characters. Each name can be used once. {q.data ? `${all.length} of 200 used.` : ""}</p>
      </form>
      <div>
        <button type="button" className="text-sm text-link underline" aria-expanded={several} onClick={() => { setSeveral((v) => !v); focusSoon("cat-many"); }}>{several ? "Hide adding several" : "Add several at once"}</button>
        {several && (
          <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); const names = many.split(/\r?\n/).map((n) => n.trim()).filter(Boolean); if (names.length) addMany.mutate(names); }}>
            <label htmlFor="cat-many" className="block text-sm">One name per line</label>
            <textarea id="cat-many" className="input min-h-32 w-full" value={many} onChange={(e) => setMany(e.target.value)} placeholder={"Fiction\nHistory\nPoetry"} />
            <p className="text-xs text-muted">Names already in use are skipped, and you’ll be told which. Up to 100 at a time.</p>
            <button className="btn" disabled={addMany.isPending || !many.trim()}>{addMany.isPending ? "Adding…" : "Add them"}</button>
          </form>
        )}
      </div>
      <p id="cat-msg" tabIndex={-1} role="status" className={ok ? "rounded-lg bg-green-500/10 p-3 text-sm text-green-800 outline-none dark:text-green-300" : "sr-only"}>{ok}</p>
      {error && <p id="cat-err" tabIndex={-1} role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-800 outline-none dark:text-red-300">{error}</p>}
      {q.isLoading && <RowsSkeleton cover={false} />}
      {q.isError && !q.data && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load categories. Check your connection. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>}
      {q.data && (
        <div className="space-y-2 text-sm">
          <p className="text-muted">
            {all.length} categor{all.length === 1 ? "y" : "ies"}.{" "}
            {none > 0 ? <>{books(none)} {none === 1 ? "is" : "are"} in none: <Link to="/books?category=none" className="text-link hover:underline">see {none === 1 ? "it" : "them"}</Link>, or <Link to="/admin/health" className="text-link hover:underline">fix them in bulk on Library health</Link>.</> : "Every book is in at least one."}
          </p>
          {empty.length > 0 && (
            <p className="flex flex-wrap items-center gap-2 text-muted">
              {empty.length} {empty.length === 1 ? "category is" : "categories are"} empty.
              <button className="btn-ghost !py-1 text-sm" disabled={busy}
                onClick={() => confirmThen(`Delete ${empty.length === 1 ? "this empty category" : `these ${empty.length} empty categories`}?\n\n${empty.map((c) => `• ${c.name}`).join("\n")}\n\nNo books are in ${empty.length === 1 ? "it" : "them"}.`, () => clearEmpty.mutate(empty), { confirmLabel: "Delete empty ones", danger: true })}>{clearEmpty.isPending ? "Deleting…" : `Delete ${empty.length === 1 ? "it" : "all empty"}`}</button>
            </p>
          )}
          {all.length >= 3 && (
            <div className="flex flex-wrap items-center gap-2">
              {all.length >= MANY && <input className="input !w-auto min-w-0 flex-1 sm:max-w-xs" type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a category" aria-label="Find a category" />}
              <label className="flex items-center gap-2 text-muted">Order
                <select className="input !w-auto !py-1.5" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
                  <option value="name">A to Z</option><option value="most">Most books</option><option value="fewest">Fewest books</option><option value="order">My order</option>
                </select>
              </label>
              {sort === "order" && custom && <button className="btn-ghost !py-1" disabled={busy} onClick={() => setOrder.mutate([])}>Back to A to Z</button>}
              <span role="status" className="text-muted">{filter.trim() ? `${list.length} of ${all.length}` : ""}</span>
            </div>
          )}
        </div>
      )}
      {q.data && similar.length > 0 && (
        <section className="space-y-2 rounded-lg border border-line bg-surface p-3 text-sm" aria-labelledby="sim-h">
          <h2 id="sim-h" className="font-semibold">Possibly the same category</h2>
          <p className="text-muted">These names are very alike (capital letters, dashes or a plural ending apart). Merging moves the books into the one you keep. Names that mean the same thing in different words, like “Sci-Fi” and “Science Fiction”, aren’t caught here; use Merge on the list for those.</p>
          <ul className="space-y-2">
            {similar.map((g) => (
              <li key={g.map((c) => c.id).join("+")} className="rounded-md border border-line p-2">
                <p>{g.map((c, i) => <span key={c.id}>{i > 0 && " · "}<strong>{c.name}</strong> <span className="text-muted">({c.count ?? 0})</span></span>)}</p>
                <div className="mt-1 flex flex-wrap gap-2">
                  {g.slice(1).map((o) => (
                    <button key={o.id} className="btn-ghost !py-1" disabled={busy} onClick={() => confirmThen(`Merge “${o.name}” into “${g[0]!.name}”?\n\nEvery book in “${o.name}” (${books(o.count ?? 0)}) is put in “${g[0]!.name}”, and “${o.name}” is deleted. This can’t be undone.`, () => merge.mutate({ id: o.id, into: g[0]!.id, from: o.name, to: g[0]!.name }), { confirmLabel: "Merge", danger: true })}>Merge “{o.name}” into “{g[0]!.name}”</button>
                  ))}
                  <button className="tap text-xs text-muted underline" onClick={() => notThese(g)}>These are different</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {q.data && all.length >= 3 && (
        <section aria-labelledby="shape-h" className="rounded-lg border border-line bg-surface p-3 text-sm">
          <h2 id="shape-h" className="font-semibold">Where the books are</h2>
          {top.length === 0 ? <p className="mt-1 text-muted">No book is in a category yet.</p> : (
            <ul className="mt-2 space-y-1.5">
              {top.map((c) => (
                <li key={c.id} className="flex items-center gap-3">
                  <span className="w-32 shrink-0 truncate sm:w-44" title={c.name}>{c.name}</span>
                  <span aria-hidden className="h-2 flex-1 overflow-hidden rounded bg-line"><span className="block h-2 bg-accent" style={{ width: `${Math.max(3, Math.round(((c.count ?? 0) / topMax) * 100))}%` }} /></span>
                  <span className="w-10 shrink-0 text-right tabular-nums text-muted">{c.count}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-muted">{shownCount("empty")} empty · {shownCount("one")} with one book · {shownCount("few")} with two or three{none > 0 ? ` · ${books(none)} in no category` : ""}.</p>
        </section>
      )}
      {q.data && all.length >= 3 && (
        <div className="flex flex-wrap items-center gap-1.5 text-sm" role="group" aria-label="Show categories with">
          <span className="mr-1 text-muted">Show</span>
          {SHOW.filter(([v]) => v === "all" || v === show || shownCount(v) > 0).map(([v, text]) => (
            <button key={v} aria-pressed={show === v} onClick={() => setShow(v)} className={`tap rounded-full border px-3 py-1 ${show === v ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>{text}{v !== "all" ? ` (${shownCount(v)})` : ""}</button>
          ))}
        </div>
      )}
      {q.data && sort === "order" && (
        <p className="text-sm text-muted">{canMove ? "Use the arrows to put the categories in the order you want. This order is also used in the book filters and when choosing categories for a book. New categories go at the end." : "Clear the filters above to move categories."}</p>
      )}
      {chosen.length > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-3 text-sm shadow-md" role="group" aria-label="Selected categories">
          <span aria-live="polite" className="font-medium">{chosen.length} selected</span>
          <label className="flex min-w-0 items-center gap-2"><span className="shrink-0">Merge into</span>
            <select className="input !py-1.5" value={bulkTo} onChange={(e) => setBulkTo(e.target.value)}>
              <option value="">Choose a category…</option>
              {all.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.count ?? 0}){picked.has(o.id) ? " · selected" : ""}</option>)}
            </select>
          </label>
          <button className="btn !py-1.5" disabled={busy || !bulkTo || chosen.every((c) => c.id === bulkTo)} onClick={() => {
            const to = all.find((o) => o.id === bulkTo)!; const items = chosen.filter((c) => c.id !== to.id);
            const n = items.reduce((s, c) => s + (c.count ?? 0), 0);
            confirmThen(`Merge ${items.length} ${items.length === 1 ? "category" : "categories"} into “${to.name}”?\n\n${items.map((c) => `• ${c.name} (${c.count ?? 0})`).join("\n")}\n\nEvery book in them (${n} in total, some may be in more than one) goes into “${to.name}”, and the merged categories are deleted. This can’t be undone.`, () => mergeMany.mutate({ items, into: to }), { confirmLabel: "Merge", danger: true });
          }}>{mergeMany.isPending ? "Merging…" : "Merge"}</button>
          <button className="btn-ghost !py-1.5 text-red-700 dark:text-red-400" disabled={busy} onClick={() => {
            const n = chosen.reduce((s, c) => s + (c.count ?? 0), 0);
            confirmThen(`Delete ${chosen.length} ${chosen.length === 1 ? "category" : "categories"}?\n\n${chosen.map((c) => `• ${c.name} (${c.count ?? 0})`).join("\n")}\n\n${n ? `Books in them lose these categories (${n} in total). The books themselves are kept.` : "No books are in them."}`, () => delMany.mutate(chosen), { confirmLabel: "Delete categories", danger: true });
          }}>{delMany.isPending ? "Deleting…" : "Delete selected"}</button>
          <button className="btn-ghost !py-1.5" onClick={reset}>Clear</button>
        </div>
      )}
      {q.data && (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface" aria-label="Categories">
          {list.map((c) => (
            <li key={c.id} className="px-3 py-1.5 text-sm">
              <div className="flex items-center justify-between gap-3">
                <input type="checkbox" className="h-4 w-4 shrink-0 accent-[var(--c-accent)]" checked={picked.has(c.id)} aria-label={`Select ${c.name}`}
                  onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })} />
                <span className="min-w-0 flex-1 truncate">
                  {c.name}{" "}
                  {(c.count ?? 0) > 0
                    ? <Link to={`/books?category=${encodeURIComponent(c.id)}`} className="text-link hover:underline" aria-label={`${books(c.count ?? 0)} in ${c.name}`}>({c.count})</Link>
                    : <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-400">empty</span>}
                  {c.count === 1 && <span className="ml-1 text-xs text-muted">only one book</span>}
                </span>
                <span className="flex shrink-0 flex-wrap justify-end gap-1">
                  {canMove && <>
                    <button className="tap rounded px-2 text-link hover:underline disabled:opacity-40" disabled={busy || all[0]?.id === c.id} aria-label={`Move ${c.name} up`} onClick={() => move(all.findIndex((x) => x.id === c.id), -1)}>▲</button>
                    <button className="tap rounded px-2 text-link hover:underline disabled:opacity-40" disabled={busy || all[all.length - 1]?.id === c.id} aria-label={`Move ${c.name} down`} onClick={() => move(all.findIndex((x) => x.id === c.id), 1)}>▼</button>
                  </>}
                  {(c.count ?? 0) > 0 && <button className="tap rounded px-2 text-link hover:underline" aria-expanded={open === c.id} aria-label={`Look inside ${c.name}`} onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? "Hide" : "Look inside"}</button>}
                  <button id={`cat-rename-${c.id}`} className="tap rounded px-2 text-link hover:underline" disabled={busy} aria-label={`Rename ${c.name}`}
                    onClick={async () => { const n = await askPrompt(`Rename “${c.name}” to:`, c.name); if (n?.trim() && n.trim() !== c.name) rename.mutate({ id: c.id, from: c.name, name: n }); }}>Rename</button>
                  {all.length > 1 && <button className="tap rounded px-2 text-link hover:underline" disabled={busy} aria-expanded={merging === c.id} aria-label={`Merge ${c.name} into another category`}
                    onClick={() => { setMerging(merging === c.id ? null : c.id); setTarget(""); focusSoon(`cat-merge-${c.id}`); }}>Merge</button>}
                  <button className="tap rounded px-2 text-red-700 hover:underline dark:text-red-400" disabled={busy} aria-label={`Delete ${c.name}`}
                    onClick={async () => {
                      const go = (msg: string) => confirmThen(msg, () => del.mutate({ id: c.id, name: c.name }), { confirmLabel: "Delete category", danger: true });
                      if (!(c.count ?? 0)) return go(`Delete “${c.name}”? No books are in it.`);
                      // look first: which books would be left with no category at all?
                      const p = await qc.fetchQuery({ queryKey: ["categories", "peek", c.id], queryFn: () => api<Peek>(`/api/categories/${c.id}/peek`), staleTime: 0 }).catch(() => null);
                      const only = p?.onlyHere ?? 0;
                      go(`Delete “${c.name}”? ${books(c.count ?? 0)} will lose this category. The books themselves are kept.${only ? `\n\n${books(only)} ${only === 1 ? "is" : "are"} in no other category and would end up with none: ${p!.onlyHereTitles.map((t) => `“${t}”`).join(", ")}${only > p!.onlyHereTitles.length ? ` and ${only - p!.onlyHereTitles.length} more` : ""}.` : ""}\n\nThe Activity log will list the affected books.`);
                    }}>Delete</button>
                </span>
              </div>
              {open === c.id && (c.count ?? 0) > 0 && <Inside id={c.id} name={c.name} />}
              {merging === c.id && (
                <div className="mt-1 flex flex-wrap items-center gap-2 rounded-md bg-sunken p-2">
                  <label className="flex min-w-0 flex-1 items-center gap-2"><span className="shrink-0">Merge into</span>
                    <select id={`cat-merge-${c.id}`} className="input !py-1.5" value={target} onChange={(e) => setTarget(e.target.value)}>
                      <option value="">Choose a category…</option>
                      {all.filter((o) => o.id !== c.id).map((o) => <option key={o.id} value={o.id}>{o.name} ({o.count ?? 0})</option>)}
                    </select>
                  </label>
                  <button className="btn !py-1.5" disabled={!target || busy}
                    onClick={() => { const to = all.find((o) => o.id === target); if (to) confirmThen(`Merge “${c.name}” into “${to.name}”?\n\nEvery book in “${c.name}” (${books(c.count ?? 0)}) is put in “${to.name}”, and “${c.name}” is deleted. This can’t be undone.`, () => merge.mutate({ id: c.id, into: to.id, from: c.name, to: to.name }), { confirmLabel: "Merge", danger: true }); }}>{merge.isPending ? "Merging…" : "Merge"}</button>
                  <button className="btn-ghost !py-1.5" onClick={() => { setMerging(null); focusSoon(`cat-rename-${c.id}`); }}>Cancel</button>
                </div>
              )}
            </li>
          ))}
          {!list.length && <li className="px-3 py-4 text-sm text-muted">{all.length ? "No category matches." : "No categories yet. Add one above."}</li>}
        </ul>
      )}
    </div>
  );
}
