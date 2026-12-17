import { useEffect, useState } from "react";
import Menu from "../components/Menu";
import { item as menuItem } from "../components/NavIcon";
import { openSearchAll } from "../lib/searchAll";
import { CoverGridSkeleton, RowsSkeleton, EmptyState } from "../components/Skeleton";
import { confirmThen, askPrompt } from "../lib/dialog";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Book, type BundleEntry, type Category } from "../lib/api";
import { BundleCard, BundleRow } from "../components/BundleCard";
import BookCard from "../components/BookCard";
import Cover from "../components/Cover";
import BulkEdit from "../components/BulkEdit";
import Sheet from "../components/Sheet";
import ListPeople from "../components/ListPeople";
import { PREFS_CHANGED, setPref } from "../lib/prefs";
import BookRow from "../components/BookRow";
import type { ListInfo } from "../components/ListPicker";
import { useAuth } from "../lib/auth";
import { forgetQueuedProgress } from "../lib/offline";
import LangChip from "../components/LangChip";

type Audience = "private" | "public" | "premium";
const AUD_ICON: Record<Audience, string> = { private: "", public: "🌐 ", premium: "⭐ " };
interface ListDetail { id: string; name: string; count: number; isPublic: boolean; audience: Audience; mine: boolean; owner: string; people?: number; canEdit?: boolean }
interface PublicList { id: string; name: string; count: number; owner: string; withMe?: boolean }

type Item = { type: "book"; book: Book } | { type: "bundle"; entry: BundleEntry };
const sortName = (t: string) => t.toLowerCase().replace(/^(the|a|an)\s+/, "").trim();

type Shelf = { kind: "all" } | { kind: "reading" } | { kind: "read" } | { kind: "list"; id: string };

/** Page numbers to show: first, last, and a window around the current page; 0 marks a gap. */
function pageList(page: number, pages: number): number[] {
  const keep = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
  const out: number[] = [];
  let prev = 0;
  for (const n of [...keep].sort((a, b) => a - b)) { if (n - prev > 1) out.push(0); out.push(n); prev = n; }
  return out;
}


/** A sidebar section whose heading folds it away (remembered, and shared across your devices). */
function SideSection({ id, title, hint, fold, toggle, action, children }: {
  id: string; title: string; hint?: string; fold: Record<string, boolean>; toggle: (id: string) => void; action?: React.ReactNode; children: React.ReactNode;
}) {
  const closed = !!fold[id];
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1">
        <button className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-2 py-1 text-left hover:bg-sunken" aria-expanded={!closed} aria-label={`${closed ? "Show" : "Hide"} ${title}`} onClick={() => toggle(id)}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`shrink-0 text-muted transition-transform ${closed ? "-rotate-90" : ""}`}><path d="M2 4l4 4 4-4" /></svg>
          <span className="font-serif text-xs font-bold uppercase tracking-wider text-muted">{title}</span>
          {closed && hint && <span className="min-w-0 truncate text-xs text-ink">· {hint}</span>}
        </button>
        {action}
      </div>
      {!closed && children}
    </div>
  );
}
const STATES = [{ id: "unread", label: "Unread" }, { id: "reading", label: "Started" }, { id: "finished", label: "Finished" }];
interface Smart { id: string; name: string; filters: { category?: string; language?: string; rating?: number; state?: string }; count: number }
const FOLD_KEY = "library.sidebar";
const readFold = (): Record<string, boolean> => { try { return JSON.parse(localStorage.getItem(FOLD_KEY) || "{}"); } catch { return {}; } };

export default function Library() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const status = params.get("status");
  const wantMode = params.get("status") === "want" && !params.get("list"); // "Want to read" is a built-in shelf backed by the user's list of that name
  const uploader = params.get("uploader");
  const category = params.get("category");
  const language = params.get("language");
  const rating = Math.floor(Number(params.get("rating"))) || 0; // minimum of my own stars
  const stateParam = params.get("state");
  const state = STATES.some((s) => s.id === stateParam) ? stateParam : null; // my own reading state: unread, reading or finished
  const lists = useQuery({ queryKey: ["lists", "all"], queryFn: () => api<{ lists: ListInfo[] }>("/api/lists") });
  const wantList = lists.data?.lists.find((l) => l.name.toLowerCase() === "want to read");
  const listId = params.get("list") ?? (wantMode ? wantList?.id ?? null : null);
  const shelf: Shelf = listId ? { kind: "list", id: listId } : wantMode ? { kind: "list", id: "" } : status === "reading" ? { kind: "reading" } : status === "read" ? { kind: "read" } : { kind: "all" };

  const [sort, setSort] = useState<"title" | "added" | "rating">("added");
  const [shelfSort, setShelfSort] = useState<"default" | "title" | "added" | "rating">("default"); // sorting for Reading, Read and lists (done here; "All books" sorts on the server)
  const [view, setView] = useState<"grid" | "list">(() => (localStorage.getItem("library.view") as "grid" | "list") || "grid");
  const [error, setError] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const [bulkEditing, setBulkEditing] = useState(false);
  const [fold, setFold] = useState<Record<string, boolean>>(readFold); // sidebar sections folded away
  const toggleFold = (id: string) => setFold((f) => { const n = { ...f, [id]: !f[id] }; if (!n[id]) delete n[id]; setPref(FOLD_KEY, JSON.stringify(n)); return n; });
  useEffect(() => { const on = () => setFold(readFold()); window.addEventListener(PREFS_CHANGED, on); return () => window.removeEventListener(PREFS_CHANGED, on); }, []);
  const [peopleOpen, setPeopleOpen] = useState(false); // owner: pick who a list is shared with
  const [listsOpen, setListsOpen] = useState(false); // phone: the lists sheet
  const [filtersOpen, setFiltersOpen] = useState(false); // phone: the category and language sheet
  useEffect(() => { setError(""); setShelfSort("default"); }, [listId, status]); // a message about one shelf shouldn't follow you to another
  const [group, setGroup] = useState(() => localStorage.getItem("library.group") !== "off");
  useEffect(() => { // another device changed these
    const on = () => { setView((localStorage.getItem("library.view") as "grid" | "list") || "grid"); setGroup(localStorage.getItem("library.group") !== "off"); };
    window.addEventListener(PREFS_CHANGED, on);
    return () => window.removeEventListener(PREFS_CHANGED, on);
  }, []);
  const setGroupPersist = (v: boolean) => { setGroup(v); setPref("library.group", v ? "on" : "off"); };
  const setViewPersist = (v: "grid" | "list") => { setView(v); setPref("library.view", v); };
  // switching shelf/category is not a new page: replace, so Back leaves the library instead of stepping through filters
  const go = (p: Record<string, string>) => setParams(q ? { ...p, q } : p, { replace: true });
  // changing one filter keeps the others (uploader, category, language)
  const keep = (extra: Record<string, string> = {}, drop: "category" | "language" | "rating" | "state" | null = null, dropBoth = false) => ({
    ...(uploader ? { uploader } : {}), ...(state && drop !== "state" && !dropBoth ? { state } : {}), ...(category && drop !== "category" && !dropBoth ? { category } : {}), ...(language && drop !== "language" && !dropBoth ? { language } : {}), ...(rating && drop !== "rating" && !dropBoth ? { rating: String(rating) } : {}), ...extra,
  });

  const one = useQuery({
    queryKey: ["lists", "one", listId], queryFn: () => api<{ list: ListDetail }>(`/api/lists/${listId}`),
    enabled: shelf.kind === "list" && !!listId, retry: false,
  });
  const current = shelf.kind === "list" ? one.data?.list : undefined;
  const smartQ = useQuery({ queryKey: ["smart"], queryFn: () => api<{ collections: Smart[] }>("/api/smart") });
  const smartList = smartQ.data?.collections ?? [];
  const current4 = { category: category ?? undefined, language: language ?? undefined, rating: rating || undefined, state: state ?? undefined };
  const sameFilters = (f: Smart["filters"]) => f.category === current4.category && f.language === current4.language && f.rating === current4.rating && f.state === current4.state;
  const activeSmart = shelf.kind === "all" && !uploader ? smartList.find((x) => sameFilters(x.filters)) : undefined;
  const saveSmart = useMutation({
    mutationFn: (name: string) => api("/api/smart", { method: "POST", json: { name, filters: current4 } }),
    onSuccess: () => { setError(""); qc.invalidateQueries({ queryKey: ["smart"] }); },
    onError: (e: any) => setError(e.message),
  });
  const dropSmart = useMutation({
    mutationFn: (id: string) => api(`/api/smart/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["smart"] }),
    onError: (e: any) => setError(e.message),
  });
  const openSmart = (f: Smart["filters"]) => go({ ...(f.category ? { category: f.category } : {}), ...(f.language ? { language: f.language } : {}), ...(f.rating ? { rating: String(f.rating) } : {}), ...(f.state ? { state: f.state } : {}) });
  const askSaveSmart = async () => { const n = await askPrompt("Name for this smart collection (it keeps showing the books that match these filters)", title === "All books" ? "" : title.replace(" · ", ", ")); if (n?.trim()) saveSmart.mutate(n); };
  const publicLists = useQuery({ queryKey: ["lists", "public"], queryFn: () => api<{ lists: PublicList[] }>("/api/lists/public") });

  const reading = useQuery({ queryKey: ["progress", "reading"], queryFn: () => api<{ books: Book[] }>("/api/progress") });
  const finished = useQuery({
    queryKey: ["progress", "finished"], queryFn: () => api<{ books: Book[] }>("/api/progress?status=finished"), enabled: shelf.kind === "read",
  });
  const all = useQuery({
    queryKey: ["books", q, sort, uploader, category, language, rating, state],
    queryFn: () => api<{ books: Book[] }>(`/api/books?q=${encodeURIComponent(q)}&sort=${sort}&limit=1000${uploader ? `&uploader=${encodeURIComponent(uploader)}` : ""}${category ? `&category=${encodeURIComponent(category)}` : ""}${language ? `&language=${encodeURIComponent(language)}` : ""}${rating ? `&rating=${rating}` : ""}${state ? `&state=${state}` : ""}`),
    placeholderData: (prev) => prev,
    enabled: shelf.kind === "all",
  });
  const langs = useQuery({ queryKey: ["books", "languages"], queryFn: () => api<{ languages: { code: string; label: string; count: number }[]; unset: number }>("/api/books/languages") });
  // books added since you last looked: fetched once per visit and then left alone (marking them seen must not make the row vanish)
  const fresh = useQuery({ queryKey: ["new-books"], queryFn: () => api<{ books: Book[]; count: number }>("/api/books/new"), staleTime: Infinity, gcTime: Infinity, refetchOnWindowFocus: false, retry: false });
  const [freshHidden, setFreshHidden] = useState(false);
  const markSeen = () => { void api("/api/books/new/seen", { method: "POST" }).catch(() => {}); };
  useEffect(() => { // having had it in front of you for a few seconds counts as seeing it
    if (!fresh.data?.books.length) return;
    const h = window.setTimeout(markSeen, 8000);
    return () => clearTimeout(h);
  }, [fresh.data]);
  const recommended = useQuery({ queryKey: ["books", "recommended"], queryFn: () => api<{ books: Book[] }>("/api/books?recommended=1&limit=20&sort=added") });
  const cats = useQuery({ queryKey: ["categories"], queryFn: () => api<{ categories: Category[]; uncategorized: number }>("/api/categories") });
  const bundlesQ = useQuery({ queryKey: ["bundles"], queryFn: () => api<{ bundles: BundleEntry[] }>("/api/bundles") });
  const inList = useQuery({
    queryKey: ["listBooks", listId], queryFn: () => api<{ books: Book[]; bundles?: BundleEntry[] }>(`/api/lists/${listId}/books`), enabled: shelf.kind === "list" && !!listId,
  });

  const fail = (e: any) => setError(e.message);
  const create = useMutation({
    mutationFn: (name: string) => api<{ id: string }>("/api/lists", { method: "POST", json: { name } }),
    onSuccess: ({ id }) => { setError(""); qc.invalidateQueries({ queryKey: ["lists"] }); go({ list: id }); },
    onError: fail,
  });
  const rename = useMutation({
    mutationFn: (name: string) => api(`/api/lists/${listId}`, { method: "PATCH", json: { name } }),
    onSuccess: () => { setError(""); qc.invalidateQueries({ queryKey: ["lists"] }); },
    onError: fail,
  });
  const setAudience = useMutation({
    mutationFn: (audience: Audience) => api(`/api/lists/${listId}`, { method: "PATCH", json: { audience } }),
    onSuccess: () => { setError(""); qc.invalidateQueries({ queryKey: ["lists"] }); },
    onError: fail,
  });
  const copy = useMutation({
    mutationFn: () => api<{ id: string; name: string }>(`/api/lists/${listId}/copy`, { method: "POST" }),
    onSuccess: ({ id }) => { setError(""); qc.invalidateQueries({ queryKey: ["lists"] }); go({ list: id }); },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/lists/${listId}`, { method: "DELETE" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["lists"] }); go({}); },
    onError: fail,
  });

  const needle = q.trim().toLowerCase();
  const match = (b: Book) => !needle || b.title.toLowerCase().includes(needle) || b.authors.join(" ").toLowerCase().includes(needle) || (b.series ?? "").toLowerCase().includes(needle);
  const source = shelf.kind === "all" ? all : shelf.kind === "reading" ? reading : shelf.kind === "read" ? finished : inList;
  const books = shelf.kind === "all" ? source.data?.books : source.data?.books.filter(match);
  // worth showing when there is a choice to make (or a language is already picked)
  const showLangs = !!langs.data && (langs.data.languages.length + (langs.data.unset > 0 ? 1 : 0) >= 2 || !!language);
  const shelfName = shelf.kind === "reading" ? "Currently reading" : shelf.kind === "read" ? "Read" : wantMode ? "Want to read" : shelf.kind === "all" ? "All books" : "";
  const categoryLabel = category === "none" ? "Uncategorized" : cats.data?.categories.find((c) => c.id === category)?.name ?? "Category";
  const hasFilters = !!cats.data?.categories.some((c) => c.count) || showLangs || !!all.data?.books.some((b) => b.myRating) || !!rating || true; // the reading-state filter is always available
  const hasRatings = !!all.data?.books.some((b) => b.myRating); // false until you have rated something
  const activeFilters = (category ? 1 : 0) + (language ? 1 : 0) + (rating ? 1 : 0) + (state ? 1 : 0);
  const langLabel = language === "none" ? "No language set" : langs.data?.languages.find((l) => l.code === language)?.label ?? language ?? "";
  const title = shelf.kind === "all" ? (category === "none" ? "Uncategorized" : category ? (cats.data?.categories.find((c) => c.id === category)?.name ?? "All books") : "All books") + (language ? ` · ${langLabel}` : "") + (rating ? ` · ${rating}★ and up` : "") + (state ? ` · ${STATES.find((x) => x.id === state)!.label}` : "") : shelf.kind === "reading" ? "Currently reading" : shelf.kind === "read" ? "Read" : wantMode ? "Want to read" : (current?.name ?? "List");
  // volumes of a bundle/series are shown as one card (unless searching, or grouping is switched off)
  const bundleList = bundlesQ.data?.bundles ?? [];
  const grouped = shelf.kind === "all" && !q && group && bundleList.length > 0 && !selecting;
  const uploaderName = useQuery({
    queryKey: ["users"], queryFn: () => api<{ users: { id: string; email: string; name: string | null }[] }>("/api/admin/users"),
    enabled: !!uploader && user?.role === "admin",
  }).data?.users.find((u) => u.id === uploader);
  const matching = new Set((all.data?.books ?? []).map((b) => b.id));
  const shownOf = (e: BundleEntry) => (category || uploader || language || rating || state ? e.memberIds.filter((id) => matching.has(id)).length : undefined);
  let items: Item[] | undefined;
  if (grouped) {
    const covered = new Set(bundleList.flatMap((b) => b.memberIds));
    const key = (i: Item) => (i.type === "book" ? i.book.title : i.entry.title);
    const added = (i: Item) => (i.type === "book" ? i.book.addedAt : i.entry.addedAt);
    // with a category or uploader filter, show a bundle when any of its volumes matches, and its other matching books loose
    const filtered = !!category || !!uploader || !!language || !!rating || !!state;
    items = all.data
      ? [...bundleList.filter((e) => !filtered || e.memberIds.some((id) => matching.has(id))).map((entry): Item => ({ type: "bundle", entry })), ...all.data.books.filter((b) => !covered.has(b.id)).map((book): Item => ({ type: "book", book }))]
          .sort((a, b) => (sort === "added" ? added(b) - added(a) : sortName(key(a)).localeCompare(sortName(key(b)))))
      : undefined;
  } else if (shelf.kind === "list") {
    // a list can hold whole bundles as well as single books
    const inB = (inList.data?.bundles ?? []).filter((e) => !needle || e.title.toLowerCase().includes(needle));
    items = wantMode && !listId ? (lists.isSuccess ? [] : undefined) : inList.data ? [...inB.map((entry): Item => ({ type: "bundle", entry })), ...(books ?? []).map((book): Item => ({ type: "book", book }))] : undefined;
  } else items = books?.map((book): Item => ({ type: "book", book }));
  if (shelf.kind !== "all" && items && shelfSort !== "default") {
    const name = (i: Item) => sortName(i.type === "book" ? i.book.title : i.entry.title);
    const added = (i: Item) => (i.type === "book" ? i.book.addedAt : i.entry.addedAt);
    const stars = (i: Item) => (i.type === "book" ? i.book.myRating ?? 0 : 0);
    items = [...items].sort((a, b) => shelfSort === "added" ? added(b) - added(a) : shelfSort === "rating" ? stars(b) - stars(a) || name(a).localeCompare(name(b)) : name(a).localeCompare(name(b)));
  }
  // Title A–Z: one order everywhere (leading "The/A/An" ignored), so "jump to letter" lands where the list really starts that letter
  const titleSorted = shelf.kind === "all" ? sort === "title" : shelfSort === "title";
  const titleOf = (i: Item) => sortName(i.type === "book" ? i.book.title : i.entry.title);
  if (shelf.kind === "all" && sort === "title" && items) items = [...items].sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
  const letterOf = (i: Item) => { const c = titleOf(i).normalize("NFD").replace(/\p{M}/gu, "").charAt(0); return /\p{L}/u.test(c) ? c.toUpperCase() : "#"; };
  const firstIndexOf = new Map<string, number>(); // letter -> where it first appears, in list order
  if (titleSorted && items) items.forEach((i, n) => { const l = letterOf(i); if (!firstIndexOf.has(l)) firstIndexOf.set(l, n); });
  const loading = source.isLoading || (wantMode && lists.isLoading) || (shelf.kind === "all" && group && bundlesQ.isLoading);
  // a failed request is not an empty library: say so, and let the user retry
  const failedLoad = !loading && source.isError && !items?.length && !(shelf.kind === "list" && one.isError);
  const canBulk = (user?.role === "admin" || user?.canUpload) && shelf.kind === "all"; // categories: admins and uploaders
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const pickFor = (b: Book) => (selecting ? { on: picked.has(b.id), toggle: () => toggle(b.id) } : undefined);
  const PAGE = 48;
  const pages = Math.max(1, Math.ceil((items?.length ?? 0) / PAGE));
  const page = Math.min(Math.max(Math.floor(Number(params.get("page"))) || 1, 1), pages);
  const shown = items && items.length > PAGE ? items.slice((page - 1) * PAGE, page * PAGE) : items;
  const lettersHere = new Set((shown ?? []).map(letterOf));
  const goPage = (n: number) => {
    const next = new URLSearchParams(params);
    if (n <= 1) next.delete("page"); else next.set("page", String(n));
    setParams(next, { replace: true });
    window.scrollTo({ top: 0 });
  };
  const visibleIds = (shown ?? []).flatMap((i) => (i.type === "book" ? [i.book.id] : []));
  const bulk = useMutation({
    mutationFn: (v: { add?: string[]; remove?: string[] }) => api<{ updated: number; skipped: number }>("/api/books/bulk-categories", { method: "POST", json: { bookIds: [...picked], ...v } }),
    onSuccess: (r, v) => {
      const name = (cats.data?.categories ?? []).find((c) => c.id === (v.add ?? v.remove)![0])?.name ?? "the category";
      setNote(`${v.add ? "Added to" : "Removed from"} “${name}”: ${r.updated} book${r.updated === 1 ? "" : "s"}${r.skipped ? ` (${r.skipped} skipped, not yours to change)` : ""}.`);
      for (const k of ["books", "categories", "book"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: any) => setNote(e.message),
  });
  const dropFromList = useMutation({
    mutationFn: async () => {
      const ids = [...picked];
      const r = await Promise.allSettled(ids.map((id) => api(`/api/lists/${listId}/books/${id}`, { method: "DELETE" })));
      const failed = r.filter((x) => x.status === "rejected").length;
      if (failed === ids.length) throw new Error("Couldn’t remove them. Please try again.");
      return { removed: ids.length - failed, failed };
    },
    onSuccess: (r) => {
      setNote(`Removed ${r.removed} book${r.removed === 1 ? "" : "s"} from “${current?.name ?? "the list"}”${r.failed ? ` (${r.failed} failed)` : ""}.`);
      setPicked(new Set());
      for (const k of ["listBooks", "lists"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: any) => setNote(e.message),
  });
  const resetMany = useMutation({
    mutationFn: () => api<{ reset: number }>("/api/progress/reset", { method: "POST", json: { bookIds: [...picked] } }),
    onSuccess: (r) => {
      for (const id of picked) forgetQueuedProgress(id);
      setNote(`Progress reset on ${r.reset} book${r.reset === 1 ? "" : "s"}${picked.size > r.reset ? ` (${picked.size - r.reset} had none)` : ""}.`);
      setPicked(new Set());
      for (const k of ["progress", "bundles", "bundle", "books"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: any) => setNote(e.message),
  });
  const markRead = useMutation({
    mutationFn: () => api<{ marked: number }>("/api/progress/mark-read", { method: "POST", json: { bookIds: [...picked] } }),
    onSuccess: (r) => {
      setNote(`Marked ${r.marked} book${r.marked === 1 ? "" : "s"} as read.`);
      setPicked(new Set());
      for (const k of ["progress", "bundles", "bundle", "books", "listBooks", "lists", "stats"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: any) => setNote(e.message),
  });
  const stopSelecting = () => { setSelecting(false); setPicked(new Set()); setNote(""); };
  const newBundle = async () => {
    const t = await askPrompt("Title for the new bundle (e.g. the name of the whole work)");
    if (!t?.trim()) return;
    try { const { id } = await api<{ id: string }>("/api/bundles", { method: "POST", json: { title: t } }); qc.invalidateQueries({ queryKey: ["bundles"] }); nav(`/bundle/${id}?edit=1`); }
    catch (e: any) { setError(e.message); }
  };
  const grid = "grid grid-cols-2 gap-x-5 gap-y-10 sm:grid-cols-3 sm:gap-x-4 sm:gap-y-7 md:grid-cols-4 lg:grid-cols-5";

  const side = (active: boolean) =>
    `flex w-full items-center justify-between rounded-md px-3 py-1.5 text-left text-sm ${active ? "bg-sunken font-semibold text-ink" : "text-muted hover:bg-sunken hover:text-ink"}`;
  const chip = (active: boolean) =>
    `shrink-0 rounded-full border px-4 py-2 text-sm sm:px-3 sm:py-1 ${active ? "border-accent bg-accent text-on-accent" : "border-line bg-surface text-ink hover:bg-sunken"}`;
  const newList = async () => { const n = await askPrompt("Name for the new list"); if (n?.trim()) create.mutate(n); };

  return (
    <div className="lg:grid lg:grid-cols-[13rem_1fr] lg:gap-10">
      {/* shelves: sidebar on desktop, chips on mobile */}
      <aside className="mb-10 lg:mb-0">
        <div className="no-scrollbar -mx-5 flex gap-2.5 overflow-x-auto px-5 pb-1 sm:-mx-4 sm:gap-2 sm:px-4 lg:hidden">
          <button className={chip(shelf.kind === "all")} onClick={() => go({})}>All</button>
          <button className={chip(shelf.kind === "reading")} onClick={() => go({ status: "reading" })}>Currently reading</button>
          <button className={chip(shelf.kind === "read")} onClick={() => go({ status: "read" })}>Read</button>
          <button className={chip(wantMode)} onClick={() => go({ status: "want" })}>Want to read{wantList ? ` (${wantList.count})` : ""}</button>
          <button className={chip(shelf.kind === "list" && !wantMode)} aria-haspopup="dialog" onClick={() => setListsOpen(true)}>
            {shelf.kind === "list" && !wantMode ? (current?.name ?? "List") : "Lists"} ▾
          </button>
        </div>
        <nav className="no-scrollbar sticky top-20 hidden max-h-[calc(100vh-6rem)] space-y-5 overflow-y-auto lg:block">
          <SideSection id="shelves" title="Bookshelves" hint={shelfName} fold={fold} toggle={toggleFold}>
            <button className={side(shelf.kind === "all" && state !== "unread")} onClick={() => go({})}>All books</button>
            <button className={side(shelf.kind === "reading")} onClick={() => go({ status: "reading" })}>Currently reading</button>
            <button className={side(shelf.kind === "read")} onClick={() => go({ status: "read" })}>Read</button>
            <button className={side(wantMode)} onClick={() => go({ status: "want" })}><span>Want to read</span>{!!wantList?.count && <span className="ml-2 text-xs text-muted">{wantList.count}</span>}</button>
            <button className={side(shelf.kind === "all" && state === "unread")} aria-pressed={state === "unread"} onClick={() => go(keep({ state: "unread" }, "state"))} title="Books you haven't started">Unread</button>
          </SideSection>
          {(smartList.length > 0 || (shelf.kind === "all" && activeFilters > 0)) && (
            <SideSection id="smart" title="Smart collections" hint={activeSmart?.name ?? ""} fold={fold} toggle={toggleFold}
              action={shelf.kind === "all" && activeFilters > 0 && !activeSmart ? <button className="px-2 text-sm text-link hover:underline" onClick={askSaveSmart} disabled={saveSmart.isPending}>＋ Save view</button> : undefined}>
              {smartList.map((x) => (
                <div key={x.id} className="group relative">
                  <button className={side(activeSmart?.id === x.id)} aria-pressed={activeSmart?.id === x.id} onClick={() => openSmart(x.filters)}>
                    <span className="truncate">{x.name}</span><span className="ml-2 text-xs text-muted">{x.count}</span>
                  </button>
                  <button className="absolute right-1 top-1/2 hidden -translate-y-1/2 rounded bg-sunken px-1.5 text-xs text-muted hover:text-red-700 group-hover:block group-focus-within:block dark:hover:text-red-400" aria-label={`Delete smart collection ${x.name}`} title="Delete (the books are kept)"
                    onClick={() => confirmThen(`Delete the smart collection “${x.name}”? The books themselves are kept.`, () => dropSmart.mutate(x.id))}>✕</button>
                </div>
              ))}
              {smartList.length === 0 && <p className="px-3 text-sm text-muted">Pick some filters, then save the view to keep it here with a live count.</p>}
            </SideSection>
          )}
          {!!cats.data?.categories.some((c) => c.count) && (
            <SideSection id="categories" title="Categories" hint={category ? categoryLabel : ""} fold={fold} toggle={toggleFold}>
              <button className={side(shelf.kind === "all" && !category)} onClick={() => go(keep({}, "category"))}>All categories</button>
              {(cats.data.uncategorized > 0 || category === "none") && (
                <button className={side(shelf.kind === "all" && category === "none")} onClick={() => go(keep({ category: "none" }, "category"))}>
                  <span className="truncate">Uncategorized</span><span className="ml-2 text-xs text-muted">{cats.data.uncategorized}</span>
                </button>
              )}
              {cats.data.categories.filter((c) => c.count || c.id === category).map((c) => (
                <button key={c.id} className={side(shelf.kind === "all" && category === c.id)} aria-pressed={category === c.id} onClick={() => go(keep({ category: c.id }, "category"))}>
                  <span className="truncate">{c.name}</span><span className="ml-2 text-xs text-muted">{c.count}</span>
                </button>
              ))}
            </SideSection>
          )}
          <SideSection id="rating" title="My rating" hint={rating ? `${rating}★ and up` : ""} fold={fold} toggle={toggleFold}>
            {rating > 0 || hasRatings ? (
              <>
                <button className={side(shelf.kind === "all" && !rating)} onClick={() => go(keep({}, "rating"))}>Any</button>
                {[3, 4, 5].map((n) => <button key={n} className={side(shelf.kind === "all" && rating === n)} aria-pressed={rating === n} onClick={() => go(keep({ rating: String(n) }, "rating"))}>{n}★{n < 5 ? " and up" : ""}</button>)}
              </>
            ) : <p className="px-3 text-sm text-muted">Give a book stars on its page and you can filter by them here.</p>}
          </SideSection>
          <SideSection id="lists" title="My lists" hint={shelf.kind === "list" && !wantMode && current?.mine ? current.name : ""} fold={fold} toggle={toggleFold}
            action={<button className="px-2 text-sm text-link hover:underline" onClick={newList}>＋ Add</button>}>
            {lists.data?.lists.filter((l) => l.id !== wantList?.id).map((l) => (
              <button key={l.id} className={side(!wantMode && shelf.kind === "list" && shelf.id === l.id)} onClick={() => go({ list: l.id })}>
                <span className="truncate">{l.audience && l.audience !== "private" && <span title={l.audience === "premium" ? "Shared with premium members" : "Public"} className="mr-1">{AUD_ICON[l.audience].trim()}</span>}{l.name}</span><span className="ml-2 text-xs text-muted">{l.count}</span>
              </button>
            ))}
            {lists.data?.lists.filter((l) => l.id !== wantList?.id).length === 0 && <p className="px-3 text-sm text-muted">Make lists like “Favourites” or “Book club”.</p>}
          </SideSection>
          {!!publicLists.data?.lists.length && (
            <SideSection id="shared" title="Shared lists" hint={shelf.kind === "list" && !wantMode && current && !current.mine ? current.name : ""} fold={fold} toggle={toggleFold}>
              {publicLists.data.lists.map((l) => (
                <button key={l.id} className={side(shelf.kind === "list" && shelf.id === l.id)} onClick={() => go({ list: l.id })} title={`by ${l.owner}`}>
                  <span className="min-w-0 text-left"><span className="block truncate">{l.name}</span><span className="block truncate text-xs font-normal text-muted">{l.withMe ? "👥 " : ""}by {l.owner}</span></span>
                  <span className="ml-2 text-xs text-muted">{l.count}</span>
                </button>
              ))}
            </SideSection>
          )}
          {showLangs && (
            <SideSection id="languages" title="Languages" hint={language ? langLabel : ""} fold={fold} toggle={toggleFold}>
              <button className={side(shelf.kind === "all" && !language)} onClick={() => go(keep({}, "language"))}>All languages</button>
              {langs.data!.languages.map((l) => (
                <button key={l.code} className={side(shelf.kind === "all" && language === l.code)} aria-pressed={language === l.code} onClick={() => go(keep({ language: l.code }, "language"))}>
                  <span className="truncate">{l.label}</span><span className="ml-2 text-xs text-muted">{l.count}</span>
                </button>
              ))}
              {(langs.data!.unset > 0 || language === "none") && (
                <button className={side(shelf.kind === "all" && language === "none")} onClick={() => go(keep({ language: "none" }, "language"))}>
                  <span className="truncate">No language set</span><span className="ml-2 text-xs text-muted">{langs.data!.unset}</span>
                </button>
              )}
            </SideSection>
          )}
        </nav>
      </aside>

      <div className="min-w-0 space-y-14 sm:space-y-8">
        {error && <p className="rounded-md bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-300">{error}</p>}

        <section>
          {shelf.kind === "all" && !q && !category && !language && !uploader && !rating && !freshHidden && !!fresh.data?.books.length && (
            <div className="mb-8" aria-label="New since your last visit">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="font-serif text-lg font-bold">New since your last visit <span className="text-sm font-normal text-muted">({fresh.data.count})</span></h2>
                <button className="text-sm text-muted hover:underline" onClick={() => { markSeen(); setFreshHidden(true); }}>Dismiss ✕</button>
              </div>
              <div className="no-scrollbar -mx-5 flex gap-4 overflow-x-auto px-5 pb-1 sm:-mx-0 sm:px-0">
                {fresh.data.books.map((b) => (
                  <Link key={b.id} to={`/book/${b.id}`} className="block w-24 shrink-0 sm:w-28" title={b.title}>
                    <div className="relative"><Cover book={b} /><LangChip language={b.language} /><span className="absolute left-1.5 top-1.5 rounded bg-accent px-1.5 py-0.5 text-xs font-bold uppercase tracking-wide text-on-accent">New</span></div>
                    <div className="mt-1.5 line-clamp-2 text-xs font-medium leading-snug" dir="auto">{b.title}</div>
                  </Link>
                ))}
              </div>
            </div>
          )}
          {shelf.kind === "all" && !q && !category && !language && !uploader && !rating && !!recommended.data?.books.length && (
            <div className="mb-8" aria-label="Recommended">
              <h2 className="mb-3 font-serif text-lg font-bold">Recommended</h2>
              <div className="no-scrollbar -mx-5 flex gap-4 overflow-x-auto px-5 pb-1 sm:-mx-0 sm:px-0">
                {recommended.data.books.map((b) => (
                  <Link key={b.id} to={`/book/${b.id}`} className="block w-24 shrink-0 sm:w-28" title={b.title}>
                    <div className="relative"><Cover book={b} /><LangChip language={b.language} /></div>
                    <div className="mt-1.5 line-clamp-2 text-xs font-medium leading-snug" dir="auto">{b.title}</div>
                  </Link>
                ))}
              </div>
            </div>
          )}
          {shelf.kind === "all" && hasFilters && (
            <div className={`mb-5 flex flex-wrap items-center gap-2 ${activeFilters ? "" : "lg:hidden"}`} role="group" aria-label="Filters">
              <button className={`${chip(false)} inline-flex items-center gap-1.5 font-medium lg:hidden`} aria-haspopup="dialog" onClick={() => setFiltersOpen(true)}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M3 5h18M6 12h12M10 19h4" /></svg>
                Filters{activeFilters ? ` · ${activeFilters}` : ""}
              </button>
              {category && <button className="tap rounded-full border border-accent bg-accent/10 px-3 py-1.5 text-sm text-accent" onClick={() => go(keep({}, "category"))} aria-label={`Remove filter: ${categoryLabel}`}>{categoryLabel} ✕</button>}
              {language && <button className="tap rounded-full border border-accent bg-accent/10 px-3 py-1.5 text-sm text-accent" onClick={() => go(keep({}, "language"))} aria-label={`Remove filter: ${langLabel}`}>{langLabel} ✕</button>}
              {rating > 0 && <button className="tap rounded-full border border-accent bg-accent/10 px-3 py-1.5 text-sm text-accent" onClick={() => go(keep({}, "rating"))} aria-label={`Remove filter: ${rating} stars and up`}>{rating}★ and up ✕</button>}
              {state && <button className="tap rounded-full border border-accent bg-accent/10 px-3 py-1.5 text-sm text-accent" onClick={() => go(keep({}, "state"))} aria-label={`Remove filter: ${STATES.find((x) => x.id === state)!.label}`}>{STATES.find((x) => x.id === state)!.label} ✕</button>}
            {activeFilters > 1 && <button className="px-2 py-1.5 text-sm text-link hover:underline" onClick={() => go(keep({}, "category", true))}>Clear all filters</button>}
            </div>
          )}
          <div className="mb-7 flex flex-wrap items-center gap-x-3 gap-y-4 border-b border-line pb-5 sm:mb-4 sm:pb-2">
            <h2 className="font-serif text-2xl font-bold sm:text-xl">{title}</h2>
            {items && <span className="text-sm text-muted">{items.length} {grouped ? (items.length === 1 ? "title" : "titles") : shelf.kind === "list" ? (items.length === 1 ? "item" : "items") : items.length === 1 ? "book" : "books"}{q ? ` matching “${q}”` : ""}{grouped ? " · series shown as one" : ""}</span>}
            {q && <button className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs hover:bg-sunken sm:hidden" onClick={() => setParams((p) => { const n = new URLSearchParams(p); n.delete("q"); return n; }, { replace: true })}>Clear search ✕</button>}
            {uploader && (
              <button className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs hover:bg-sunken" onClick={() => go({})} title="Show everything again">
                Uploaded by {uploaderName ? uploaderName.name || uploaderName.email : "one person"} ✕
              </button>
            )}
            {current?.mine && !wantMode && (
              <>
                <select className="rounded-full border border-line bg-surface px-2 py-0.5 text-xs" aria-label="Who can see this list"
                  title="Who can see this list. Books you can't share (restricted ones) are always hidden from other people."
                  value={current.audience} disabled={setAudience.isPending} onChange={(e) => setAudience.mutate(e.target.value as Audience)}>
                  <option value="private">{current.people ? "👥 Only chosen people" : "🔒 Only me"}</option>
                  <option value="public">🌐 Everyone</option>
                  {(user?.role === "admin" || user?.premium) && <option value="premium">⭐ Premium members</option>}
                </select>
                <button className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs hover:bg-sunken" onClick={() => setPeopleOpen(true)}
                  title="Pick the members who can open this list and add books to it">👥 Share with people{current.people ? ` (${current.people})` : ""}</button>
                <Menu align="left" ariaLabel="More list actions" buttonClass="tap rounded-full border border-line bg-surface px-3 py-0.5 text-base leading-none hover:bg-sunken" label={<span aria-hidden>⋯</span>}>
                  {(close) => (
                    <>
                      <button className={menuItem} onClick={async () => { close(); const n = await askPrompt("Rename list", current.name); if (n?.trim() && n.trim() !== current.name) rename.mutate(n); }}>Rename list</button>
                      <button className={`${menuItem} text-red-700 dark:text-red-400`} onClick={() => { close(); confirmThen(`Delete the list “${current.name}”? The books themselves are kept.`, () => remove.mutate()); }}>Delete list…</button>
                    </>
                  )}
                </Menu>
              </>
            )}
            {current && !current.mine && (
              <>
                <span className="rounded-full border border-line px-2.5 py-0.5 text-xs text-muted">{current.canEdit ? "👥 Shared with you" : current.audience === "premium" ? "⭐ Premium list" : "🌐 Public list"} by {current.owner}{current.canEdit ? " · you can add books" : ""}</span>
                <button className="btn !px-3 !py-1 text-sm" disabled={copy.isPending} onClick={() => copy.mutate()}>Save a copy</button>
              </>
            )}
            <div className="flex w-full flex-wrap items-center gap-3 sm:ml-auto sm:w-auto sm:gap-2">
              <div className="order-last flex w-full items-center justify-between gap-3 sm:order-none sm:w-auto sm:justify-start sm:gap-2">
                {shelf.kind === "all" && !q && bundleList.length > 0 ? (
                  <label className="flex cursor-pointer items-center gap-2 py-1 text-sm text-muted" title="Show the volumes of a series or bundle as a single card">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--c-accent)]" checked={group} onChange={(e) => { setGroupPersist(e.target.checked); if (params.has("page")) goPage(1); }} /> Group volumes
                  </label>
                ) : null}
                {<button className={`btn-ghost !py-2 text-sm sm:!py-1 ${selecting ? "!border-accent" : ""}`} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>{selecting ? "Done" : "☑ Select"}</button>}
                {shelf.kind === "all" && user?.role === "admin" && <button className="btn-ghost !py-2 text-sm sm:!py-1" onClick={newBundle}>＋ Bundle</button>}
              </div>
              {shelf.kind !== "all" && !!items?.length && (
                <select className="input !w-auto min-w-0 flex-1 !py-2 text-sm sm:flex-none sm:!py-1" value={shelfSort} onChange={(e) => setShelfSort(e.target.value as typeof shelfSort)} aria-label="Sort">
                  <option value="default">{shelf.kind === "reading" || shelf.kind === "read" ? "Most recent" : "List order"}</option>
                  <option value="title">Title A–Z</option>
                  <option value="added">Recently added</option>
                  <option value="rating">My rating</option>
                </select>
              )}
              {shelf.kind === "all" && (
                <select className="input !w-auto min-w-0 flex-1 !py-2 text-sm sm:flex-none sm:!py-1" value={sort} onChange={(e) => { setSort(e.target.value as any); if (params.has("page")) goPage(1); }} aria-label="Sort">
                  <option value="title">Title A–Z</option>
                  <option value="added">Recently added</option>
                  <option value="rating">My rating</option>
                </select>
              )}
              <div className="flex overflow-hidden rounded-md border border-line text-sm" role="group" aria-label="View">
                <button className={`px-4 py-2 sm:px-2.5 sm:py-1 ${view === "grid" ? "bg-sunken font-semibold" : "bg-surface hover:bg-sunken"}`} onClick={() => setViewPersist("grid")} aria-label="Cover view" title="Covers">▦</button>
                <button className={`border-l border-line px-4 py-2 sm:px-2.5 sm:py-1 ${view === "list" ? "bg-sunken font-semibold" : "bg-surface hover:bg-sunken"}`} onClick={() => setViewPersist("list")} aria-label="List view" title="List">☰</button>
              </div>
            </div>
          </div>

          {shelf.kind === "all" && !q && (all.data?.books.length ?? 0) >= 1000 && <p className="mb-4 text-sm text-muted">Showing the first 1,000 books. Use search to find the others.</p>}
          {q && !loading && !!items?.length && <p className="mb-4 text-sm text-muted">Books matching “{q}”. <button type="button" className="text-link hover:underline" onClick={() => openSearchAll(q)}>Search notes, lists and pages too</button></p>}
          {!loading && titleSorted && pages > 1 && firstIndexOf.size > 1 && (
            <nav aria-label="Jump to letter" className="mb-5 flex flex-wrap gap-1">
              {[...firstIndexOf].map(([letter, at]) => (
                <button key={letter} type="button" aria-label={letter === "#" ? "Jump to numbers and symbols" : `Jump to ${letter}`} aria-current={lettersHere.has(letter) ? "true" : undefined}
                  onClick={() => goPage(Math.floor(at / PAGE) + 1)}
                  className={`tap min-w-9 rounded-md border px-2 py-1 text-sm ${lettersHere.has(letter) ? "border-accent bg-accent/10 font-semibold text-accent" : "border-line bg-surface text-muted hover:bg-sunken hover:text-ink"}`}>{letter}</button>
              ))}
            </nav>
          )}
          {loading ? (view === "grid" ? <CoverGridSkeleton count={10} className={grid} /> : <RowsSkeleton rows={8} cover />)
            : items?.length ? (
              view === "grid"
                ? <div className={grid}>{shown!.map((i) => (i.type === "book" ? <BookCard key={i.book.id} book={i.book} pick={pickFor(i.book)} /> : <BundleCard key={i.entry.ref} entry={i.entry} shown={shownOf(i.entry)} />))}</div>
                : <div className="card overflow-hidden">{shown!.map((i) => (i.type === "book" ? <BookRow key={i.book.id} book={i.book} pick={pickFor(i.book)} /> : <BundleRow key={i.entry.ref} entry={i.entry} shown={shownOf(i.entry)} />))}</div>
            ) : failedLoad ? (
              <div role="alert" className="card px-6 py-12 text-center">
                <p className="font-serif text-lg font-bold">We couldn’t load this just now</p>
                <p className="mt-1 text-sm text-muted">Check your connection and try again.</p>
                <button className="btn mt-5" onClick={() => void source.refetch()}>Try again</button>
              </div>
            ) : (
              q ? <EmptyState title={`No books match “${q}”`} hint="Check the spelling, or try the title or author only." actions={[
                  { label: "Search notes, lists and pages too", onClick: () => openSearchAll(q), primary: true },
                  { label: `Request “${q}”`, to: `/requests?title=${encodeURIComponent(q)}` },
                ]} />
              : shelf.kind === "reading" ? <EmptyState title="Nothing in progress" hint="Open a book and it will show up here." actions={[{ label: "Browse all books", to: "/books", primary: true }]} />
              : shelf.kind === "read" ? <EmptyState title="No finished books yet" hint="Books you finish will appear here. Read one in the past? Use “Mark as read” on its page." actions={[{ label: "Browse all books", to: "/books", primary: true }]} />
              : wantMode ? <EmptyState title="Your Want to read shelf is empty" hint="Tap “Want to Read” on any book to save it for later." actions={[{ label: "Browse all books", to: "/books", primary: true }]} />
              : shelf.kind === "list" && one.isError ? <EmptyState title="This list isn’t available" hint="It may have been made private or deleted." actions={[{ label: "Back to all books", to: "/books" }]} />
              : shelf.kind === "list" ? <EmptyState title="This list is empty" hint={current && !current.mine && !current.canEdit ? undefined : "Use the ＋ on any book to add it."} actions={[{ label: "Browse all books", to: "/books" }]} />
              : <EmptyState title="The library is empty" hint={user?.role === "admin" ? "Add the first books to get started." : "Books will show up here once an admin adds them."} actions={user?.canUpload ? [{ label: "Upload books", to: "/upload", primary: true }] : undefined} />
            )}
          {!loading && items && pages > 1 && (
            <nav aria-label="Pages" className="mt-8 flex flex-wrap items-center justify-center gap-1.5 text-sm">
              <button className="btn-ghost !py-1.5" disabled={page <= 1} onClick={() => goPage(page - 1)}>← Prev</button>
              {pageList(page, pages).map((n, i) => n === 0
                ? <span key={`gap${i}`} className="px-1 text-muted" aria-hidden>…</span>
                : <button key={n} aria-current={n === page ? "page" : undefined} aria-label={`Page ${n}`} onClick={() => goPage(n)}
                    className={`min-w-9 rounded-md border px-2.5 py-1.5 tabular-nums ${n === page ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>{n}</button>)}
              <button className="btn-ghost !py-1.5" disabled={page >= pages} onClick={() => goPage(page + 1)}>Next →</button>
              <p className="w-full text-center text-xs text-muted">Showing {(page - 1) * PAGE + 1}–{Math.min(page * PAGE, items.length)} of {items.length}</p>
            </nav>
          )}
        </section>
      </div>
      {peopleOpen && current?.mine && <ListPeople listId={current.id} listName={current.name} onClose={() => setPeopleOpen(false)} />}
      {listsOpen && (
        <Sheet title="Lists" onClose={() => setListsOpen(false)}
          footer={<button className="btn-ghost w-full" onClick={() => { setListsOpen(false); newList(); }}>＋ New list</button>}>
          <div className="space-y-4">
            <div>
              <div className="mb-1.5 text-xs font-bold uppercase tracking-wider text-muted">My lists</div>
              <div className="flex flex-wrap gap-2">
                {lists.data?.lists.filter((l) => l.id !== wantList?.id).map((l) => (
                  <button key={l.id} className={chip(!wantMode && shelf.kind === "list" && shelf.id === l.id)} onClick={() => { setListsOpen(false); go({ list: l.id }); }}>{AUD_ICON[l.audience ?? "private"]}{l.name} ({l.count})</button>
                ))}
                {lists.data?.lists.filter((l) => l.id !== wantList?.id).length === 0 && <p className="text-sm text-muted">No lists yet. Make one for favourites, a book club…</p>}
              </div>
            </div>
            {!!publicLists.data?.lists.length && (
              <div>
                <div className="mb-1.5 text-xs font-bold uppercase tracking-wider text-muted">Shared lists</div>
                <div className="flex flex-wrap gap-2">
                  {publicLists.data.lists.map((l) => (
                    <button key={l.id} className={chip(shelf.kind === "list" && shelf.id === l.id)} onClick={() => { setListsOpen(false); go({ list: l.id }); }}>{l.name} · {l.owner}</button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Sheet>
      )}
      {filtersOpen && (
        <Sheet title="Filters" onClose={() => setFiltersOpen(false)}
          footer={
            <div className="flex items-center gap-3">
              <button className="btn flex-1" onClick={() => setFiltersOpen(false)}>Show {items ? `${items.length} ${items.length === 1 ? "book" : "books"}` : "books"}</button>
              {activeFilters > 0 && <button className="text-sm text-link hover:underline" onClick={() => go(keep({}, "category", true))}>Clear all</button>}
            </div>
          }>
          <div className="space-y-5">
            {(smartList.length > 0 || activeFilters > 0) && (
              <div>
                <div className="mb-1.5 text-xs font-bold uppercase tracking-wider text-muted">Smart collections</div>
                <div className="flex flex-wrap gap-2">
                  {smartList.map((x) => (
                    <span key={x.id} className="inline-flex items-center">
                      <button className={`${chip(activeSmart?.id === x.id)} ${activeSmart?.id === x.id ? "!rounded-r-none" : ""}`} aria-pressed={activeSmart?.id === x.id} onClick={() => openSmart(x.filters)}>{x.name} ({x.count})</button>
                      {activeSmart?.id === x.id && <button className="tap rounded-r-full border border-l-0 border-accent px-3 py-2 text-sm text-red-700 dark:text-red-400" aria-label={`Delete smart collection ${x.name}`} onClick={() => confirmThen(`Delete the smart collection “${x.name}”? The books themselves are kept.`, () => dropSmart.mutate(x.id))}>✕</button>}
                    </span>
                  ))}
                  {activeFilters > 0 && !activeSmart && <button className="rounded-full border border-dashed border-accent px-4 py-2 text-sm text-accent" onClick={askSaveSmart} disabled={saveSmart.isPending}>＋ Save these filters</button>}
                  {smartList.length === 0 && activeFilters === 0 && <p className="text-sm text-muted">Pick some filters, then save them here.</p>}
                </div>
              </div>
            )}
            {!!cats.data?.categories.some((c) => c.count) && (
              <div>
                <div className="mb-1.5 text-xs font-bold uppercase tracking-wider text-muted">Category</div>
                <div className="flex flex-wrap gap-2">
                  <button className={chip(!category)} onClick={() => go(keep({}, "category"))}>All</button>
                  {(cats.data!.uncategorized > 0 || category === "none") && (
                    <button className={chip(category === "none")} aria-pressed={category === "none"} onClick={() => go(keep({ category: "none" }, "category"))}>Uncategorized ({cats.data!.uncategorized})</button>
                  )}
                  {cats.data!.categories.filter((c) => c.count || c.id === category).map((c) => (
                    <button key={c.id} className={chip(category === c.id)} aria-pressed={category === c.id} onClick={() => go(keep({ category: c.id }, "category"))}>{c.name} ({c.count})</button>
                  ))}
                </div>
              </div>
            )}
            {showLangs && (
              <div>
                <div className="mb-1.5 text-xs font-bold uppercase tracking-wider text-muted">Language</div>
                <div className="flex flex-wrap gap-2">
                  <button className={chip(!language)} onClick={() => go(keep({}, "language"))}>All</button>
                  {langs.data!.languages.map((l) => (
                    <button key={l.code} className={chip(language === l.code)} aria-pressed={language === l.code} onClick={() => go(keep({ language: l.code }, "language"))}>{l.label} ({l.count})</button>
                  ))}
                  {(langs.data!.unset > 0 || language === "none") && (
                    <button className={chip(language === "none")} aria-pressed={language === "none"} onClick={() => go(keep({ language: "none" }, "language"))}>No language set ({langs.data!.unset})</button>
                  )}
                </div>
              </div>
            )}
            <div>
              <div className="mb-1.5 text-xs font-bold uppercase tracking-wider text-muted">My reading</div>
              <div className="flex flex-wrap gap-2">
                <button className={chip(!state)} onClick={() => go(keep({}, "state"))}>Any</button>
                {STATES.map((x) => <button key={x.id} className={chip(state === x.id)} aria-pressed={state === x.id} onClick={() => go(keep({ state: x.id }, "state"))}>{x.label}</button>)}
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-xs font-bold uppercase tracking-wider text-muted">My rating</div>
              {rating > 0 || hasRatings ? (
                <div className="flex flex-wrap gap-2">
                  <button className={chip(!rating)} onClick={() => go(keep({}, "rating"))}>Any</button>
                  {[3, 4, 5].map((n) => <button key={n} className={chip(rating === n)} aria-pressed={rating === n} onClick={() => go(keep({ rating: String(n) }, "rating"))}>{n}★{n < 5 ? " and up" : ""}</button>)}
                </div>
              ) : <p className="text-sm text-muted">Give a book stars on its page and you can filter by them here.</p>}
            </div>
          </div>
        </Sheet>
      )}
      {bulkEditing && (
        <BulkEdit
          ids={(all.data?.books ?? []).map((b) => b.id).filter((id) => picked.has(id))} isAdmin={user?.role === "admin"}
          onClose={() => setBulkEditing(false)}
          onDone={(r) => {
            setBulkEditing(false);
            setNote(`Updated ${r.updated} book${r.updated === 1 ? "" : "s"}${r.skipped ? ` (${r.skipped} skipped: not yours to change)` : ""}.`);
            setPicked(new Set());
            for (const k of ["books", "bundles", "bundle", "bundle-for", "categories", "listBooks", "progress"]) qc.invalidateQueries({ queryKey: [k] });
          }}
        />
      )}
      {selecting && <div className="h-36 sm:h-24" aria-hidden />}
      {selecting && (
        <div className="fixed inset-x-0 bottom-0 z-[36] border-t border-line bg-page/95 px-4 py-3 shadow-2xl backdrop-blur" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <strong>{picked.size} selected</strong>
            <button className="text-link hover:underline" onClick={() => setPicked(new Set(visibleIds))}>Select all {visibleIds.length} shown</button>
            {picked.size > 0 && <button className="text-muted hover:underline" onClick={() => setPicked(new Set())}>Clear</button>}
            <button className="btn-ghost ml-auto !py-1.5 sm:order-last sm:ml-0" onClick={stopSelecting}>Done</button>
            <span className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto [&>select]:min-w-0 [&>select]:flex-1 sm:[&>select]:flex-none">
              {shelf.kind === "list" && (current?.mine || current?.canEdit) && (
                <button className="btn-ghost !py-1.5 text-sm" disabled={!picked.size || dropFromList.isPending}
                  onClick={() => confirmThen(`Remove ${picked.size} book${picked.size === 1 ? "" : "s"} from “${current.name}”? The books themselves are kept.`, () => dropFromList.mutate())}>− Remove from list</button>
              )}
              <button className="btn-ghost !py-1.5 text-sm" disabled={!picked.size || markRead.isPending}
                onClick={() => confirmThen(`Mark ${picked.size} book${picked.size === 1 ? "" : "s"} as read? Anything you’d put on Want to Read comes off it.`, () => markRead.mutate(), { confirmLabel: "Mark as read", danger: false })}>✓ Mark as read</button>
              <button className="btn-ghost !py-1.5 text-sm" disabled={!picked.size || resetMany.isPending}
                onClick={() => confirmThen(`Reset your reading progress in ${picked.size} book${picked.size === 1 ? "" : "s"} to 0%? Bookmarks and highlights are kept.`, () => resetMany.mutate())}>↺ Reset progress</button>
              {canBulk && (
                <button className="btn-ghost !py-1.5 text-sm" disabled={!picked.size} onClick={() => setBulkEditing(true)}>✎ Edit details…</button>
              )}
              {!canBulk ? null : (cats.data?.categories.length ?? 0) === 0 ? <span className="text-muted">No categories yet. An admin can create them first.</span> : (
                <>
                  <select className="input !w-auto !py-1.5 text-sm" value="" disabled={!picked.size || bulk.isPending} aria-label="Add selected books to a category"
                    onChange={(e) => e.target.value && bulk.mutate({ add: [e.target.value] })}>
                    <option value="">＋ Add to category…</option>
                    {cats.data!.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <select className="input !w-auto !py-1.5 text-sm" value="" disabled={!picked.size || bulk.isPending} aria-label="Remove selected books from a category"
                    onChange={(e) => e.target.value && bulk.mutate({ remove: [e.target.value] })}>
                    <option value="">− Remove from category…</option>
                    {cats.data!.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </>
              )}
            </span>
            {note && <p role="status" className="w-full text-muted">{note}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
