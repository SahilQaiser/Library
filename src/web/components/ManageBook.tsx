import { useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Book } from "../lib/api";
import { useAuth } from "../lib/auth";
import AccessPanel from "./AccessPanel";
import BookEditor from "./BookEditor";
import CategoryPicker from "./CategoryPicker";
import RecommendPanel from "./RecommendPanel";
import ReplaceFile from "./ReplaceFile";
import ShareBook from "./ShareBook";
import { GuestBook } from "./GuestLinks";
import { fmtBytes } from "../pages/Storage";

export type ManageTab = "overview" | "details" | "cover" | "file" | "access" | "guests" | "more";
const LABELS: Record<ManageTab, string> = { overview: "Overview", details: "Details", cover: "Cover", file: "File", access: "Access", guests: "Guests", more: "More" };
const SHARING = "Sharing"; // what the Access tab is called for the person who uploaded the book (not an admin)
const VIS: Record<string, string> = { public: "Everyone", premium: "Premium members", private: "Specific people" };
const day = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });

/** Quick action: set the book's categories without opening the details form. Saves on its own. */
function QuickCategories({ book }: { book: Book }) {
  const qc = useQueryClient();
  const [ids, setIds] = useState<string[]>(() => (book.categories ?? []).map((c) => c.id));
  const [msg, setMsg] = useState("");
  const same = ids.length === (book.categories ?? []).length && ids.every((i) => (book.categories ?? []).some((c) => c.id === i));
  const save = useMutation({
    mutationFn: () => api(`/api/books/${book.id}/categories`, { method: "PUT", json: { categoryIds: ids } }),
    onMutate: () => setMsg(""),
    onSuccess: () => { setMsg("Categories saved."); for (const k of ["book", "books", "categories"]) void qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e: Error) => setMsg(e.message),
  });
  return (
    <div className="space-y-2">
      <CategoryPicker value={ids} onChange={(v) => { setIds(v); setMsg(""); }} />
      <div className="flex items-center gap-3"><button type="button" className="btn-ghost !py-1.5 text-sm" disabled={same || save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save categories"}</button>
        {msg && <span role="status" className="text-sm text-muted">{msg}</span>}</div>
    </div>
  );
}

/** Everything an admin or uploader can do to one book, in tabs: one short panel at a time. */
export default function ManageBook({ book, tab, setTab, onDelete, deleting }: { book: Book; tab: ManageTab; setTab: (t: ManageTab) => void; onDelete: () => void; deleting: boolean }) {
  const { user } = useAuth();
  const admin = user?.role === "admin";
  const [formKey, setFormKey] = useState(0); // a new key throws away unsaved edits
  const mine = !admin && !!book.canEdit; // the uploader of this book: may share it with people
  const guestsOn = useQuery({ queryKey: ["guest-status"], queryFn: () => api<{ enabled: boolean }>("/api/guest/status"), staleTime: 60_000, enabled: admin || mine });
  const tabs: ManageTab[] = ["overview", "details", "cover", "file", ...(admin || mine ? (["access"] as const) : []), ...((admin || mine) && guestsOn.data?.enabled ? (["guests"] as const) : []), "more"];
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (e: KeyboardEvent) => {
    const i = tabs.indexOf(tab);
    const next = e.key === "ArrowRight" ? tabs[(i + 1) % tabs.length] : e.key === "ArrowLeft" ? tabs[(i - 1 + tabs.length) % tabs.length] : e.key === "Home" ? tabs[0] : e.key === "End" ? tabs[tabs.length - 1] : null;
    if (next) { e.preventDefault(); setTab(next!); refs.current[next!]?.focus(); }
  };
  const shown = (tab === "access" && !admin && !mine) || (tab === "guests" && !tabs.includes("guests")) ? "overview" : tab;
  const panel = "pt-4";
  const row = (k: string, v: React.ReactNode) => <div className="flex justify-between gap-4 border-b border-line py-1.5 last:border-0"><dt className="text-muted">{k}</dt><dd className="min-w-0 text-right">{v}</dd></div>;

  return (
    <div>
      <div role="tablist" aria-label="Manage this book" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1" onKeyDown={onKey}>
        {tabs.map((t) => (
          <button key={t} ref={(el) => { refs.current[t] = el; }} type="button" role="tab" id={`mb-tab-${t}`} aria-selected={shown === t} aria-controls={`mb-panel-${t}`} tabIndex={shown === t ? 0 : -1}
                  className={`shrink-0 rounded-md px-3 py-2 text-sm ${shown === t ? "bg-accent font-medium text-on-accent" : "text-muted hover:bg-sunken"}`} onClick={() => setTab(t)}>{t === "access" && mine ? SHARING : LABELS[t]}</button>
        ))}
      </div>

      <div role="tabpanel" id="mb-panel-overview" aria-labelledby="mb-tab-overview" hidden={shown !== "overview"} className={`${panel} space-y-6`}>
        <dl className="max-w-prose text-sm">
          {row("Who can see it", <>{mine && book.visibility === "private" ? "Only you and people you chose" : VIS[book.visibility ?? "public"]}{(admin || mine) && <> · <button type="button" className="text-link underline" onClick={() => setTab("access")}>change</button></>}</>)}
          {admin && row("Recommended", book.recommended ? "Yes" : "No")}
          {row("Categories", (book.categories ?? []).length ? (book.categories ?? []).map((c) => c.name).join(", ") : <span className="text-muted">none</span>)}
          {row("File", <>{book.format.toUpperCase()} · {fmtBytes(book.sizeBytes)} · <button type="button" className="text-link underline" onClick={() => setTab("file")}>manage</button></>)}
        </dl>
        <section className="space-y-2"><h3 className="text-sm font-medium">Categories</h3><QuickCategories key={`qc-${book.id}-${(book.categories ?? []).map((c) => c.id).join(",")}`} book={book} /></section>
        {admin && <section className="space-y-2"><h3 className="text-sm font-medium">Recommended</h3><RecommendPanel bookId={book.id} visibility={book.visibility} /></section>}
        <p className="text-sm text-muted">Change the title, authors, series or description in <button type="button" className="text-link underline" onClick={() => setTab("details")}>Details</button>, or the picture in <button type="button" className="text-link underline" onClick={() => setTab("cover")}>Cover</button>.</p>
      </div>

      {/* the form stays mounted, so edits survive moving between tabs */}
      <div role="tabpanel" id="mb-panel-details" aria-labelledby="mb-tab-details" hidden={shown !== "details" && shown !== "cover"} className={panel}>
        <div role="group" aria-labelledby={`mb-tab-${shown === "cover" ? "cover" : "details"}`}>
          <BookEditor key={`edit-${book.id}-${formKey}`} book={book} tab={shown === "cover" ? "cover" : "details"} onClose={() => { setFormKey((k) => k + 1); setTab("overview"); }} onSaved={() => setTab("overview")} />
        </div>
      </div>

      <div role="tabpanel" id="mb-panel-file" aria-labelledby="mb-tab-file" hidden={shown !== "file"} className={`${panel} space-y-5`}>
        <dl className="max-w-prose text-sm">
          {row("Format", book.format.toUpperCase())}
          {row("Size", fmtBytes(book.sizeBytes))}
          {row("Added", day(book.addedAt))}
          {book.uploader?.name && row("Uploaded by", book.uploader.name)}
          {(book.fileV ?? 0) > 0 && row("Replaced", `${book.fileV} ${book.fileV === 1 ? "time" : "times"}`)}
        </dl>
        <a href={`/files/${book.id}?download=1`} className="btn-ghost inline-flex !py-1.5 text-sm">⤓ Download the file</a>
        <ReplaceFile book={book} />
      </div>

      {(admin || mine) && (
        <div role="tabpanel" id="mb-panel-access" aria-labelledby="mb-tab-access" hidden={shown !== "access"} className={panel}>
          {admin ? <AccessPanel key={`access-${book.id}`} id={book.id} /> : shown === "access" && <ShareBook key={`share-${book.id}`} book={book} />}
        </div>
      )}

      {tabs.includes("guests") && (
        <div role="tabpanel" id="mb-panel-guests" aria-labelledby="mb-tab-guests" hidden={shown !== "guests"} className={panel}>
          {shown === "guests" && <GuestBook key={`guests-${book.id}`} book={book} />}
        </div>
      )}

      <div role="tabpanel" id="mb-panel-more" aria-labelledby="mb-tab-more" hidden={shown !== "more"} className={`${panel} space-y-6`}>
        {admin && <p className="text-sm"><Link to={`/admin/activity?target=${encodeURIComponent(book.id)}`} className="text-link hover:underline">See this book’s history</Link><span className="text-muted"> · who uploaded, edited or approved it</span></p>}
        <div className="max-w-prose rounded-lg border border-red-500/30 p-3">
          <h3 className="text-sm font-medium text-red-700 dark:text-red-400">Delete this book</h3>
          <p className="mt-1 text-sm text-muted">Removes the file, cover, and everyone’s reading progress, highlights and bookmarks for it. This can’t be undone.</p>
          <button type="button" className="mt-2 rounded-md border border-red-500/40 px-3 py-1.5 text-sm text-red-700 hover:bg-red-500/10 dark:text-red-400" disabled={deleting} onClick={onDelete}>{deleting ? "Deleting…" : "Delete this book…"}</button>
        </div>
      </div>
    </div>
  );
}
