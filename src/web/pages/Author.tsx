import AiNote from "../components/AiNote";
import AiDescribe from "../components/AiDescribe";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Book } from "../lib/api";
import { useAuth } from "../lib/auth";
import { usePageTitle } from "../lib/pageTitle";
import { confirmThen } from "../lib/dialog";
import { toWebp } from "../lib/extract";
import { CoverGridSkeleton, RowsSkeleton } from "../components/Skeleton";
import BookCard from "../components/BookCard";

export interface AuthorInfo { id: string; name: string; bio: string | null; born: string | null; died: string | null; website: string | null; bioAi?: boolean; hasPhoto: boolean; photoV: number; source: string | null; sourceUrl: string | null; books: number }
interface Candidate { key: string; name: string; note: string; source: string }
interface Details { bio: string | null; born: string | null; died: string | null; website: string | null; photoUrl: string | null; source: string; sourceUrl: string | null }
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 50);

export function AuthorPhoto({ a, className = "h-28 w-28" }: { a: { id: string; name: string; hasPhoto: boolean; photoV: number }; className?: string }) {
  return a.hasPhoto
    ? <img src={`/api/authors/${a.id}/photo?v=${a.photoV}`} alt={`Photo of ${a.name}`} loading="lazy" className={`${className} shrink-0 rounded-full object-cover ring-1 ring-black/10`} />
    : <div aria-hidden className={`${className} grid shrink-0 place-items-center rounded-full bg-sunken font-serif text-2xl font-bold text-muted ring-1 ring-black/10`}>{initials(a.name)}</div>;
}

export default function Author() {
  const { id = "" } = useParams();
  const { user } = useAuth();
  const admin = user?.role === "admin";
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["author", id], queryFn: () => api<{ author: AuthorInfo }>(`/api/authors/${id}`), retry: false });
  const a = q.data?.author;
  usePageTitle(a?.name);
  const booksQ = useQuery({
    queryKey: ["books", "author", a?.name], enabled: !!a,
    queryFn: () => api<{ books: Book[] }>(`/api/books?author=${encodeURIComponent(a!.name)}&sort=title&limit=500`),
  });
  const nav = useNavigate();
  const [merging, setMerging] = useState(false);
  const [into, setInto] = useState("");
  const others = useQuery({ queryKey: ["authors"], queryFn: () => api<{ authors: { id: string; name: string; books: number }[] }>("/api/authors"), enabled: admin && merging });
  const target = others.data?.authors.find((x) => x.id !== id && x.name.toLowerCase() === into.trim().toLowerCase());
  const merge = useMutation({
    mutationFn: (to: string) => api<{ books: number }>(`/api/authors/${id}/merge`, { method: "POST", json: { into: to } }),
    onMutate: () => { setError(""); },
    onSuccess: (_r, to) => { for (const k of ["author", "authors", "books", "book", "activity"]) qc.invalidateQueries({ queryKey: [k] }); nav(`/author/${to}`); },
    onError: (e: Error) => { setError(e.message); focusSoon("author-merge-err"); },
  });
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ bio: "", born: "", died: "", website: "" });
  const [photoUrl, setPhotoUrl] = useState<string | null>(null); // a fetched photo waiting to be saved
  const [removePhoto, setRemovePhoto] = useState(false);
  const [bioAi, setBioAi] = useState(false); // the bio is still an AI draft
  const [src, setSrc] = useState<{ source: string | null; sourceUrl: string | null }>({ source: null, sourceUrl: null });
  const [found, setFound] = useState<Candidate[] | null>(null);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const fail = (e: Error) => { setError(e.message); focusSoon("author-err"); };

  const open = () => {
    if (!a) return;
    setBioAi(!!a.bioAi);
    setForm({ bio: a.bio ?? "", born: a.born ?? "", died: a.died ?? "", website: a.website ?? "" });
    setSrc({ source: a.source, sourceUrl: a.sourceUrl }); setPhotoUrl(null); setRemovePhoto(false); setFound(null); setMsg(""); setError(""); setEditing(true);
    focusSoon("author-bio");
  };
  const search = useMutation({
    mutationFn: () => api<{ results: Candidate[] }>(`/api/authors/${id}/lookup`),
    onMutate: () => { setError(""); setMsg(""); },
    onSuccess: (r) => { setFound(r.results); setMsg(r.results.length ? `${r.results.length} possible match${r.results.length === 1 ? "" : "es"} found. Pick the right person.` : "Nothing found for this name. You can type the details yourself."); },
    onError: fail,
  });
  const pick = useMutation({
    mutationFn: (key: string) => api<{ details: Details }>(`/api/authors/${id}/lookup/details?key=${encodeURIComponent(key)}`),
    onMutate: () => { setError(""); setMsg(""); },
    onSuccess: ({ details: d }) => {
      if (d.bio) setBioAi(false);
      setForm((f) => ({ bio: d.bio ?? f.bio, born: d.born ?? f.born, died: d.died ?? f.died, website: d.website ?? f.website }));
      setSrc({ source: d.source, sourceUrl: d.sourceUrl }); setPhotoUrl(d.photoUrl); setRemovePhoto(false); setFound(null);
      setMsg(`Filled in from ${d.source}. Check it, change anything that’s wrong, then Save.`); focusSoon("author-bio");
    },
    onError: fail,
  });
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const small = await toWebp(file, 400, 400);
      if (!small) throw new Error("Couldn’t read that image. Try a JPEG, PNG or WebP.");
      const res = await fetch(`/api/authors/${id}/photo`, { method: "PUT", credentials: "same-origin", body: small });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText);
    },
    onMutate: () => { setError(""); setMsg(""); },
    onSuccess: () => { setPhotoUrl(null); setRemovePhoto(false); setMsg("Photo saved."); for (const k of ["author", "authors", "activity"]) qc.invalidateQueries({ queryKey: [k] }); },
    onError: fail,
  });
  const save = useMutation({
    mutationFn: () => api(`/api/authors/${id}`, { method: "PATCH", json: { ...form, bioAi, source: src.source ?? "", sourceUrl: src.sourceUrl ?? "", ...(photoUrl ? { photoUrl } : {}), ...(removePhoto ? { removePhoto: true } : {}) } }),
    onMutate: () => { setError(""); setMsg(""); },
    onSuccess: () => { setEditing(false); setMsg("Saved."); for (const k of ["author", "authors", "activity"]) qc.invalidateQueries({ queryKey: [k] }); },
    onError: fail,
  });

  if (q.isLoading) return <div className="mx-auto max-w-4xl"><RowsSkeleton rows={3} /></div>;
  if (!a) return <div className="mx-auto max-w-4xl space-y-3"><p role="alert">{q.isError && (q.error as any)?.status !== 404 ? "Couldn’t load this author." : "That author isn’t in the library."}</p><Link to="/authors" className="text-link hover:underline">All authors</Link></div>;
  const dates = [a.born, a.died].filter(Boolean).join(" – ");

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <p className="text-sm"><Link to="/authors" className="text-link hover:underline">← All authors</Link></p>
      <header className="flex flex-col gap-5 sm:flex-row sm:items-start">
        <AuthorPhoto a={photoUrl && editing ? { ...a, hasPhoto: false } : removePhoto && editing ? { ...a, hasPhoto: false } : a} className="h-28 w-28 sm:h-32 sm:w-32" />
        <div className="min-w-0 flex-1">
          <h1 dir="auto" className="font-serif text-3xl font-bold leading-tight sm:text-4xl">{a.name}</h1>
          {dates && <p className="mt-1 text-muted">{dates}</p>}
          <p className="mt-1 text-sm text-muted">{a.books.toLocaleString()} {a.books === 1 ? "book" : "books"} in this library</p>
          {!editing && a.bio && <><p dir="auto" className="mt-4 max-w-prose whitespace-pre-line leading-relaxed">{a.bio}</p>{a.bioAi && <AiNote className="mt-1" />}</>}
          {!editing && !a.bio && <p className="mt-4 text-sm text-muted">{admin ? "No details yet. Use Edit details to add some, or fetch them from Open Library and Wikipedia." : "No details have been added for this author yet."}</p>}
          {!editing && (a.website || a.source) && (
            <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {a.website && <a href={a.website} target="_blank" rel="noopener noreferrer" className="text-link hover:underline">Website ↗</a>}
              {a.source && (a.sourceUrl ? <a href={a.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-muted hover:underline">Source: {a.source} ↗</a> : <span className="text-muted">Source: {a.source}</span>)}
            </p>
          )}
          {admin && !editing && <div className="mt-4 flex flex-wrap gap-2"><button className="btn-ghost tap" onClick={open}>Edit details</button><button className="btn-ghost tap" aria-expanded={merging} onClick={() => { setMerging((m) => !m); setInto(""); setError(""); focusSoon("author-merge-into"); }}>Merge into another author…</button></div>}
        </div>
      </header>
      <p role="status" className="text-sm text-muted empty:hidden">{msg}</p>

      {admin && merging && !editing && (
        <form className="card space-y-3 p-4 sm:p-5" aria-labelledby="author-merge-h" onSubmit={(e) => {
          e.preventDefault();
          if (!target) { setError("Choose a name from the list."); focusSoon("author-merge-err"); return; }
          confirmThen(`Merge “${a.name}” into “${target.name}”?\n\nThe ${a.books} ${a.books === 1 ? "book" : "books"} by “${a.name}” will show “${target.name}” as the author, and this page goes away. Details here only fill in what “${target.name}” is missing.\n\nIf “${a.name}” is typed on a book again, it will be changed to “${target.name}”.`, () => merge.mutate(target.id), { confirmLabel: "Merge", danger: true });
        }}>
          <h2 id="author-merge-h" className="font-serif text-lg font-bold">Merge into another author</h2>
          <p className="text-sm text-muted">Use this when the same person is spelled two ways. Pick the spelling you want to keep.</p>
          <div>
            <label htmlFor="author-merge-into" className="block text-sm font-medium">Keep this author</label>
            <input id="author-merge-into" list="author-merge-list" className="input mt-1 w-full" autoComplete="off" placeholder="Start typing a name" value={into} onChange={(e) => setInto(e.target.value)} />
            <datalist id="author-merge-list">{(others.data?.authors ?? []).filter((x) => x.id !== id).map((x) => <option key={x.id} value={x.name} />)}</datalist>
          </div>
          <p id="author-merge-err" tabIndex={-1} role="alert" className="text-sm text-red-700 empty:hidden dark:text-red-400">{error}</p>
          <div className="flex gap-3"><button className="btn tap" disabled={merge.isPending}>{merge.isPending ? "Merging…" : "Merge"}</button><button type="button" className="btn-ghost tap" onClick={() => setMerging(false)}>Cancel</button></div>
        </form>
      )}

      {admin && editing && (
        <form className="card space-y-4 p-4 sm:p-5" aria-labelledby="author-edit-h" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <h2 id="author-edit-h" className="font-serif text-lg font-bold">Edit details</h2>
          <div>
            <button type="button" className="btn-ghost tap" disabled={search.isPending} onClick={() => search.mutate()}>{search.isPending ? "Searching…" : "Find details online"}</button>
            <p className="mt-1 text-xs text-muted">Searches Open Library and Wikipedia. Only the author’s name is sent. Nothing is saved until you press Save.</p>
          </div>
          {found && found.length > 0 && (
            <ul className="divide-y divide-line overflow-hidden rounded-md border border-line" aria-label="Possible matches">
              {found.map((c) => (
                <li key={c.key} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1"><span className="font-medium">{c.name}</span> <span className="text-xs text-muted">({c.source})</span><span className="block truncate text-xs text-muted">{c.note || "No more information"}</span></span>
                  <button type="button" className="btn-ghost tap shrink-0" aria-label={`Use ${c.name} from ${c.source}`} disabled={pick.isPending} onClick={() => pick.mutate(c.key)}>Use this</button>
                </li>
              ))}
            </ul>
          )}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2"><label htmlFor="author-bio" className="block text-sm font-medium">About the author</label><AiDescribe kind="author" name={a?.name ?? ""} current={form.bio} facts={(booksQ.data?.books ?? []).length ? `Books by this author in the library: ${(booksQ.data?.books ?? []).slice(0, 12).map((x) => x.title).join("; ")}` : ""} onText={(t) => { setBioAi(true); setForm((f) => ({ ...f, bio: t })); }} /></div>
            <textarea id="author-bio" className="input mt-1 min-h-40 w-full" maxLength={5000} dir="auto" value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label htmlFor="author-born" className="block text-sm font-medium">Born</label><input id="author-born" className="input mt-1 w-full" maxLength={40} placeholder="e.g. 21 December 1940" value={form.born} onChange={(e) => setForm({ ...form, born: e.target.value })} /></div>
            <div><label htmlFor="author-died" className="block text-sm font-medium">Died</label><input id="author-died" className="input mt-1 w-full" maxLength={40} value={form.died} onChange={(e) => setForm({ ...form, died: e.target.value })} /></div>
          </div>
          <div><label htmlFor="author-web" className="block text-sm font-medium">Website</label><input id="author-web" type="url" className="input mt-1 w-full" maxLength={300} placeholder="https://" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} /></div>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <div>
              <label htmlFor="author-photo" className="block text-sm font-medium">Photo from this device</label>
              <input id="author-photo" type="file" accept="image/jpeg,image/png,image/webp" className="mt-1 block text-sm" disabled={upload.isPending}
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload.mutate(f); }} />
              <p className="mt-1 text-xs text-muted">{upload.isPending ? "Saving the photo…" : "Saved straight away, without pressing Save. A square picture of the face works best."}</p>
            </div>
            {photoUrl && <><img src={photoUrl} alt="The photo that will be saved" className="h-16 w-16 rounded-full object-cover ring-1 ring-black/10" /><span className="text-muted">This photo will be saved.</span></>}
            {!photoUrl && a.hasPhoto && !removePhoto && <button type="button" className="btn-ghost tap" onClick={() => confirmThen("Remove this author’s photo?", () => setRemovePhoto(true), { confirmLabel: "Remove photo", danger: true })}>Remove photo</button>}
            {removePhoto && <span className="text-muted">The photo will be removed when you Save.</span>}
          </div>
          <p id="author-err" tabIndex={-1} role="alert" className="text-sm text-red-700 empty:hidden dark:text-red-400">{error}</p>
          <div className="flex gap-3">
            <button className="btn tap" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</button>
            <button type="button" className="btn-ghost tap" onClick={() => { setEditing(false); setError(""); setMsg(""); }}>Cancel</button>
          </div>
        </form>
      )}

      <section aria-labelledby="author-books-h">
        <h2 id="author-books-h" className="border-b border-line pb-2 font-serif text-lg font-bold">Books by {a.name}</h2>
        {booksQ.isLoading && <CoverGridSkeleton count={5} />}
        {booksQ.isError && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">Couldn’t load the books. <button className="underline" onClick={() => void booksQ.refetch()}>Try again</button></p>}
        {booksQ.data && (booksQ.data.books.length === 0 ? <p className="mt-3 text-sm text-muted">No books you can see.</p> : (
          <div className="mt-5 grid grid-cols-2 gap-x-5 gap-y-10 sm:grid-cols-3 sm:gap-x-4 sm:gap-y-7 md:grid-cols-4 lg:grid-cols-5">{booksQ.data.books.map((b) => <BookCard key={b.id} book={b} />)}</div>
        ))}
      </section>
    </div>
  );
}
