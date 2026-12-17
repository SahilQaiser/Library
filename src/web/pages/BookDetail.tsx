import { useEffect, useRef, useState } from "react";
import { usePageTitle } from "../lib/pageTitle";
import { StatusIcon } from "../components/StatusIcon";
import { PageSkeleton } from "../components/Skeleton";
import { confirmThen } from "../lib/dialog";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type Book, type BundleLink } from "../lib/api";
import { forgetQueuedProgress } from "../lib/offline";
import { useAuth } from "../lib/auth";
import Cover from "../components/Cover";
import ListPicker, { type ListInfo } from "../components/ListPicker";
import AccessPanel from "../components/AccessPanel";
import OfflineButton from "../components/OfflineButton";
import BookEditor from "../components/BookEditor";
import Rating from "../components/Rating";
import Reviews from "../components/Reviews";
import Journal from "../components/Journal";
import ShareButton from "../components/ShareButton";
import Menu from "../components/Menu";
import { item as menuItem } from "../components/NavIcon";
import BookStrip from "../components/BookStrip";
import { bundleHref } from "../components/BundleCard";

// Descriptions often arrive as HTML: keep the paragraph and line breaks, drop everything else
const stripHtml = (h: string) => {
  const spaced = h.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, "\n\n");
  const text = new DOMParser().parseFromString(spaced, "text/html").body.textContent ?? "";
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
};
/** "ur" or "ur-PK" as a name ("Urdu"); a value that already is a name, or a code we can't name, is shown as it is. */
const languageName = (code: string | null) => {
  if (!code) return null;
  if (!/^[a-z]{2,3}([-_][a-z0-9]+)?$/i.test(code.trim())) return code;
  try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code.trim().replace("_", "-")) ?? code; } catch { return code; }
};
const WANT = "Want to Read";

export default function BookDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNoteText] = useState(""); // a short confirmation, shown and announced, then cleared
  const noteTimer = useRef<number | undefined>(undefined);
  const say = (m: string) => { setNoteText(m); window.clearTimeout(noteTimer.current); noteTimer.current = window.setTimeout(() => setNoteText(""), 4000); };
  useEffect(() => () => window.clearTimeout(noteTimer.current), []);
  // moving to another book (e.g. "Next volume") re-uses this screen: start it fresh
  useEffect(() => { setEditing(false); setMore(false); setErr(""); }, [id]);
  const [params] = useSearchParams();
  const bundleRef = params.get("bundle");
  const rq = bundleRef ? `?bundle=${encodeURIComponent(bundleRef)}` : "";
  const { data, isLoading, error, refetch, isFetching } = useQuery({ queryKey: ["book", id], queryFn: () => api<{ book: Book }>(`/api/books/${id}`) });
  usePageTitle(data?.book?.title);
  // "?edit=1" (from the Library health page) opens the book's edit form straight away
  useEffect(() => {
    if (params.get("edit") !== "1" || !data?.book?.canEdit) return;
    setManageOpen(true); setEditing(true);
    window.setTimeout(() => document.getElementById("manage-book")?.scrollIntoView({ block: "start", behavior: "smooth" }), 100);
  }, [id, data?.book?.canEdit]); // eslint-disable-line react-hooks/exhaustive-deps
  const prog = useQuery({ queryKey: ["progress", id], queryFn: () => api<{ progress: { percent: number } | null }>(`/api/progress/${id}`) });
  const lists = useQuery({ queryKey: ["lists", "for", id], queryFn: () => api<{ lists: ListInfo[] }>(`/api/lists?bookId=${id}`) });
  const groups = useQuery({ queryKey: ["bundle-for", id], queryFn: () => api<{ groups: BundleLink[] }>(`/api/bundles/for-book/${id}`), retry: false });
  const author = data?.book?.authors[0] ?? "";
  const byAuthor = useQuery({
    queryKey: ["books", "by-author", author], enabled: !!author, staleTime: 5 * 60_000,
    queryFn: () => api<{ books: Book[] }>(`/api/books?q=${encodeURIComponent(author)}&limit=60&sort=added`),
  });
  const want = lists.data?.lists.find((l) => l.name.toLowerCase() === WANT.toLowerCase());
  const refreshLists = () => { qc.invalidateQueries({ queryKey: ["lists"] }); qc.invalidateQueries({ queryKey: ["listBooks"] }); };

  const toggleWant = useMutation({
    mutationFn: async (_adding: boolean) => {
      if (want) return api(`/api/lists/${want.id}/books/${id}`, { method: want.has ? "DELETE" : "PUT" });
      const { id: listId } = await api<{ id: string }>("/api/lists", { method: "POST", json: { name: WANT } });
      return api(`/api/lists/${listId}/books/${id}`, { method: "PUT" });
    },
    onSuccess: (_d, adding) => { setErr(""); refreshLists(); say(adding ? "Added to Want to Read" : "Removed from Want to Read"); },
    onError: (e: any) => setErr(e.message || "Couldn't update your list. Please try again."),
  });
  const reset = useMutation({
    mutationFn: () => api(`/api/progress/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      forgetQueuedProgress(id!);
      setErr(""); say("Progress reset");
      for (const k of ["progress", "bundles", "bundle", "books"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: any) => setErr(e.message || "Couldn't reset your progress. Please try again."),
  });
  const markRead = useMutation({
    mutationFn: () => api("/api/progress/mark-read", { method: "POST", json: { bookIds: [id] } }),
    onSuccess: () => {
      setErr(""); say("Marked as read");
      for (const k of ["progress", "bundles", "bundle", "books", "lists", "listBooks", "stats"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: any) => setErr(e.message || "Couldn't mark it as read. Please try again."),
  });
  const approve = useMutation({
    mutationFn: () => api("/api/admin/approvals/approve", { method: "POST", json: { bookIds: [id] } }),
    onSuccess: () => { say("Approved"); for (const k of ["book", "books", "approvals", "approvals-count"]) qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e: any) => setErr(e.message || "Couldn't approve it. Please try again."),
  });
  const recommend = useMutation({
    mutationFn: (on: boolean) => api(`/api/books/${id}/recommended`, { method: "PUT", json: { on } }),
    onSuccess: (_d, on) => { say(on ? "Recommended to everyone" : "No longer recommended"); for (const k of ["book", "books"]) qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e: any) => setErr(e.message || "Couldn't change that. Please try again."),
  });
  const del = useMutation({
    mutationFn: () => api(`/api/books/${id}`, { method: "DELETE" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["books"] }); qc.invalidateQueries({ queryKey: ["progress"] }); qc.invalidateQueries({ queryKey: ["bundles"] }); nav("/books"); },
  });

  if (isLoading) return <PageSkeleton />;
  const b = data?.book;
  if (!b) {
    // a missing or hidden book is "not found"; anything else (offline, server trouble) is a failed load, and trying again may work
    const missing = error instanceof ApiError && (error.status === 404 || error.status === 403);
    return missing || !error ? (
      <div className="card mx-auto max-w-md px-6 py-12 text-center">
        <p className="font-serif text-lg font-bold">We can’t find that book</p>
        <p className="mt-1 text-sm text-muted">It may have been removed, or you may not have access to it.</p>
        <Link to="/books" className="btn mt-5">Back to all books</Link>
      </div>
    ) : (
      <div role="alert" className="card mx-auto max-w-md px-6 py-12 text-center">
        <p className="font-serif text-lg font-bold">We couldn’t load this book</p>
        <p className="mt-1 text-sm text-muted">Check your connection and try again.</p>
        <div className="mt-5 flex justify-center gap-2">
          <button className="btn" disabled={isFetching} onClick={() => void refetch()}>{isFetching ? "Trying…" : "Try again"}</button>
          <Link to="/books" className="btn-ghost">All books</Link>
        </div>
      </div>
    );
  }
  const pct = prog.data?.progress ? Math.round(prog.data.progress.percent * 100) : 0;
  const desc = b.description ? stripHtml(b.description) : "";
  const long = desc.length > 600;
  const detail = (k: string, v: string | null) => v ? <div className="flex gap-3 py-1.5"><dt className="w-24 shrink-0 text-muted">{k}</dt><dd>{v}</dd></div> : null;

  return (
    <div>
      <Link to="/books" className="mb-4 inline-block text-sm text-link hover:underline">← All books</Link>
      {/* phones: small cover beside the title, buttons underneath. sm+: cover and buttons in a left column. */}
      <div className="grid grid-cols-[8.5rem_1fr] gap-x-5 gap-y-7 sm:flex sm:gap-8">
        {/* left: cover + actions */}
        <div className="contents sm:block sm:w-56 sm:shrink-0 sm:space-y-3 sm:[@media(min-height:880px)]:sticky sm:[@media(min-height:880px)]:top-20 sm:[@media(min-height:880px)]:self-start">
          <div className="col-start-1 row-start-1"><Cover book={b} className="!shadow-xl" /></div>
          <div className="col-span-2 row-start-2 space-y-3 sm:col-auto sm:row-auto">
            <Link to={`/read/${b.id}${rq}`} className="btn w-full !py-3 text-base sm:!py-2.5">{pct > 0 ? `Continue reading · ${pct}%` : "Read now"}</Link>
            <div className="grid grid-cols-2 gap-3 sm:block sm:space-y-3 [&_.btn-ghost]:w-full">
              <button className={`w-full rounded-md border px-3 py-3 font-medium transition sm:py-2 ${want?.has ? "border-accent bg-accent/10 text-accent" : "border-line bg-surface hover:bg-sunken"}`}
                aria-pressed={!!want?.has} disabled={toggleWant.isPending} onClick={() => toggleWant.mutate(!want?.has)}>
                {want?.has ? "✓ Want to Read" : "Want to Read"}
              </button>
              <div className="[&>div]:w-full">
                <ListPicker bookId={b.id} title={b.title} />
              </div>
            </div>
            <OfflineButton book={b} />
            <div className="grid grid-cols-2 gap-3">
              <ShareButton title={b.title} byline={b.authors.join(", ") || undefined} path={`/book/${b.id}`} restricted={!!b.visibility && b.visibility !== "public"} />
              <Menu align="left" ariaLabel="More actions for this book" buttonClass="btn-ghost w-full" label={<>More <span aria-hidden className="ml-1 text-xs">▾</span></>}>
                {(close) => (
                  <>
                    {pct < 98 && <button className={menuItem} disabled={markRead.isPending} onClick={() => { close(); markRead.mutate(); }}>✓ Mark as read<span className="block text-xs text-muted">For a book you read in print or long ago</span></button>}
                    {pct > 0 && <button className={menuItem} disabled={reset.isPending} onClick={() => { close(); confirmThen(`Reset your reading progress in "${b.title}" to 0%? Your bookmarks and highlights are kept.`, () => reset.mutate()); }}>↺ {pct >= 98 ? "Mark as unread" : "Reset progress"}</button>}
                    <a href={`/files/${b.id}?download=1`} className={menuItem} onClick={close}>⤓ Download the file<span className="block text-xs text-muted">{b.format.toUpperCase()} · {(b.sizeBytes / 1048576).toFixed(1)} MB</span></a>
                    <a href={`https://www.goodreads.com/search?q=${encodeURIComponent([b.title, b.authors[0]].filter(Boolean).join(" "))}`} target="_blank" rel="noopener noreferrer" className={menuItem} onClick={close}>Find on Goodreads ↗<span className="block text-xs text-muted">Opens goodreads.com in a new tab</span></a>
                  </>
                )}
              </Menu>
            </div>
            <p role="status" className={note ? "text-sm text-muted" : "sr-only"}>{note}</p>
            {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
          </div>
        </div>

        {/* right: info */}
        <div className="contents sm:block sm:min-w-0 sm:flex-1">
          <div className="col-start-2 row-start-1 min-w-0 self-center sm:self-auto">
          {b.approved === false && (
            <div role="status" className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm">
              <span className="min-w-0 flex-1">{user?.role === "admin" ? "This upload is waiting for your approval. Until then only you and its uploader can see it." : "Waiting for an admin to approve it. Until then only you and admins can see it."}</span>
              {user?.role === "admin" && <button className="btn !py-1.5" disabled={approve.isPending} onClick={() => approve.mutate()}>{approve.isPending ? "Approving…" : "Approve"}</button>}
            </div>
          )}
          <h1 className="font-serif text-2xl font-bold leading-tight sm:text-4xl" dir="auto">{b.title}</h1>
          {b.visibility && b.visibility !== "public" && (
            <span className="mt-2 inline-block rounded-full border border-line px-2.5 py-0.5 text-xs text-muted"><StatusIcon kind={b.visibility === "premium" ? "premium" : "private"} label="" /> {b.visibility === "premium" ? "Premium members only" : "Restricted to selected people"}</span>
          )}
          <p className="mt-2 font-serif text-lg text-muted" dir="auto">by {b.authors.join(", ") || "Unknown author"}</p>
          {!!b.categories?.length && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {b.categories.map((c) => <Link key={c.id} to={`/books?category=${encodeURIComponent(c.id)}`} className="rounded-full border border-line px-2.5 py-0.5 text-xs text-muted hover:bg-sunken hover:text-ink">{c.name}</Link>)}
            </div>
          )}
          {b.series && <p className="mt-1 text-sm text-muted">{b.series}{b.seriesIndex != null && ` #${b.seriesIndex}`}</p>}

          {pct > 0 && (
            <div className="mt-4 flex max-w-sm items-center gap-3">
              <div className="h-1.5 flex-1 overflow-hidden rounded bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Reading progress"><div className="h-1.5 bg-accent" style={{ width: `${pct}%` }} /></div>
              <span className="text-sm tabular-nums text-muted">{pct}% read</span>
            </div>
          )}

          </div>
          <div className="col-span-2 row-start-3 min-w-0 sm:col-auto sm:row-auto">
          {!!groups.data?.groups.length && (
            <div className="mt-5 max-w-prose space-y-2">
              {groups.data.groups.map((g) => (
                <div key={g.ref} className="card flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs uppercase tracking-wide text-muted">{g.label ?? `Volume ${g.index}`} of {g.total} · {g.kind === "series" ? "Series" : "Bundle"}</div>
                    <Link to={bundleHref(g.ref)} className="line-clamp-1 font-semibold text-link hover:underline">{g.title}</Link>
                  </div>
                  {g.prevId && <Link to={`/book/${g.prevId}?bundle=${encodeURIComponent(g.ref)}`} className="btn-ghost !px-3 !py-1 text-sm" title={g.prevTitle ?? undefined}>← Previous</Link>}
                  {g.nextId && <Link to={`/book/${g.nextId}?bundle=${encodeURIComponent(g.ref)}`} className="btn-ghost !px-3 !py-1 text-sm" title={g.nextTitle ?? undefined}>Next volume →</Link>}
                </div>
              ))}
            </div>
          )}

          {desc && (
            <div className="mt-6 max-w-prose">
              <p className={`whitespace-pre-line leading-relaxed ${long && !more ? "line-clamp-6" : ""}`}>{desc}</p>
              {long && <button className="mt-1 text-sm text-link hover:underline" aria-expanded={more} onClick={() => setMore((v) => !v)}>{more ? "Show less" : "…more"}</button>}
            </div>
          )}

          <h2 className="mt-8 border-b border-line pb-2 font-serif text-lg font-bold">Book details</h2>
          <dl className="mt-1 max-w-prose text-sm">
            {detail("Format", b.format.toUpperCase())}
            {detail("File size", `${(b.sizeBytes / 1048576).toFixed(1)} MB`)}
            {detail("Publisher", b.publisher)}
            {detail("Language", languageName(b.language))}
            {detail("Added", new Date(b.addedAt * 1000).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }))}
            {detail("Added by", b.uploader?.name ?? null)}
          </dl>

          {(() => {
            const more = (byAuthor.data?.books ?? []).filter((x) => x.id !== b.id && x.authors.some((a) => a.toLowerCase() === author.toLowerCase()) && !(b.series && x.series === b.series)).slice(0, 12);
            return more.length > 0 ? <div className="mt-8"><BookStrip title={`More by ${author}`} books={more} to={`/books?q=${encodeURIComponent(author)}`} toLabel="See all" /></div> : null;
          })()}

          <Rating bookId={b.id} />
          <Journal bookId={b.id} percent={pct / 100} />
          <Reviews bookId={b.id} />

          {(user?.role === "admin" || b.canEdit) && (
            <details id="manage-book" className="card mt-8" open={manageOpen} onToggle={(e) => setManageOpen((e.currentTarget as HTMLDetailsElement).open)}>
              <summary className="cursor-pointer select-none px-4 py-3 font-medium">Manage this book</summary>
              <div className="space-y-6 border-t border-line p-4">
          {user?.role === "admin" && <p className="text-sm"><Link to={`/admin/activity?target=${encodeURIComponent(b.id)}`} className="text-link hover:underline">See this book’s history</Link><span className="text-muted"> · who uploaded, edited or approved it</span></p>}
          {user?.role === "admin" && (
            <div>
              <button className="btn-ghost" disabled={recommend.isPending} onClick={() => recommend.mutate(!b.recommended)}>
                {b.recommended ? "★ Recommended to everyone · remove" : "☆ Recommend to everyone"}
              </button>
              <p className="mt-1 text-xs text-muted">Recommended books are shown in a row at the top of everyone’s main page.</p>
            </div>
          )}

          {b.canEdit && (
            <div className="space-y-6">
              {editing ? <BookEditor key={`edit-${b.id}`} book={b} onClose={() => setEditing(false)} /> : <button className="btn-ghost" onClick={() => setEditing(true)}>Edit details</button>}
              {user?.role === "admin" && <AccessPanel key={`access-${b.id}`} id={b.id} />}
            </div>
          )}

          {b.canEdit && (
            <button className="text-sm text-red-700 hover:underline dark:text-red-400" disabled={del.isPending}
              onClick={() => confirmThen(`Delete “${b.title}” permanently? This removes the file for everyone.`, () => del.mutate())}>Delete this book…</button>
          )}
              </div>
            </details>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
