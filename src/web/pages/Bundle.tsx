import AiNote from "../components/AiNote";
import AiDescribe from "../components/AiDescribe";
import { useState } from "react";
import { StatusIcon } from "../components/StatusIcon";
import { RowsSkeleton } from "../components/Skeleton";
import { confirmThen } from "../lib/dialog";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Book } from "../lib/api";
import Cover from "../components/Cover";
import { CoverStack, bundleHref, refFromParam } from "../components/BundleCard";
import AccessPanel from "../components/AccessPanel";
import ListPicker from "../components/ListPicker";
import DownloadZip from "../components/DownloadZip";
import ShareButton from "../components/ShareButton";
import { ranges, volumeSlots } from "../lib/volumes";
import { langCode } from "../lib/language";

interface Volume extends Book { label: string | null; position: number }
interface Detail {
  bundle: { ref: string; kind: "bundle" | "series"; title: string; description: string | null; descriptionAi?: boolean; count: number; visibility?: "public" | "premium" | "private"; editable: boolean };
  volumes: Volume[];
  progress: { total: number; finished: number; started: number; nextBookId: string | null; percent: number };
}

const vis = (v?: string) => (v === "premium" ? <><StatusIcon kind="premium" label="" /> Premium members</> : v === "private" ? <><StatusIcon kind="private" label="" /> Selected people</> : null);

export default function Bundle() {
  const ref = refFromParam(useParams().ref ?? "");
  const [params, setParams] = useSearchParams();
  const editing = params.get("edit") === "1";
  const { data, isLoading, isError } = useQuery({
    queryKey: ["bundle", ref], queryFn: () => api<Detail>(`/api/bundles/${encodeURIComponent(ref)}`), retry: false,
  });

  if (isLoading) return <RowsSkeleton cover={false} />;
  if (isError || !data) return <p className="text-muted">This bundle isn’t available. <Link to="/books" className="link">Back to library</Link></p>;
  const { bundle, volumes, progress } = data;
  const q = `?bundle=${encodeURIComponent(bundle.ref)}`;
  const allRead = progress.total > 0 && progress.finished === progress.total;
  const next = volumes.find((v) => v.id === progress.nextBookId);
  const startedAny = progress.finished > 0 || progress.started > 0;

  return (
    <div>
      <Link to="/books" className="mb-4 inline-block text-sm text-link hover:underline">← All books</Link>
      <div className="flex flex-col gap-8 sm:flex-row">
        <div className="mx-auto w-full max-w-64 shrink-0 space-y-3 sm:mx-0 sm:w-56">
          <CoverStack covers={volumes.slice(0, 3).map((v) => ({ id: v.id, title: v.title, hasCover: v.hasCover, coverV: v.coverV }))} />
          {next && (
            <Link to={`/read/${next.id}${q}`} className="btn w-full !py-2.5 text-base">
              {allRead ? "Read again from Vol. 1" : startedAny ? `Continue · ${next.label ?? `Volume ${next.position + 1}`}` : "Start reading"}
            </Link>
          )}
          <div className="[&_.btn-ghost]:w-full"><ListPicker bundleRef={bundle.ref} title={bundle.title} /></div>
          <div className="[&_.btn-ghost]:w-full"><ShareButton title={bundle.title} byline={`${bundle.count} ${bundle.count === 1 ? "volume" : "volumes"}`} path={bundleHref(bundle.ref)} cover={volumes[0]?.hasCover ? `/covers/${volumes[0].id}${volumes[0].coverV ? `?v=${volumes[0].coverV}` : ""}` : undefined} restricted={!!bundle.visibility && bundle.visibility !== "public"} /></div>
          <DownloadZip title={bundle.title} books={volumes} />
          {bundle.editable && !editing && <button className="btn-ghost w-full" onClick={() => setParams({ edit: "1" })}>Edit bundle</button>}
        </div>

        <div className="min-w-0 flex-1">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full border border-line px-2.5 py-0.5 text-muted">{bundle.kind === "series" ? "Series" : "Bundle"} · {bundle.count} {bundle.count === 1 ? "volume" : "volumes"}</span>
            {bundle.visibility && bundle.visibility !== "public" && <span className="rounded-full border border-line px-2.5 py-0.5 text-muted">{vis(bundle.visibility)}</span>}
          </div>
          <h1 className="font-serif text-3xl font-bold leading-tight sm:text-4xl">{bundle.title}</h1>
          {bundle.description && <><p className="mt-4 max-w-prose whitespace-pre-line leading-relaxed">{bundle.description}</p>{bundle.descriptionAi && <AiNote className="mt-1" />}</>}

          {progress.total > 0 && (
            <div className="mt-5 flex max-w-sm items-center gap-3">
              <div className="h-1.5 flex-1 overflow-hidden rounded bg-line"><div className="h-1.5 bg-accent" style={{ width: `${Math.round(progress.percent * 100)}%` }} /></div>
              <span className="text-sm tabular-nums text-muted">{progress.finished} of {progress.total} read</span>
            </div>
          )}

          {bundle.kind === "series" && (
            <p className="mt-4 max-w-prose rounded-md bg-sunken p-3 text-sm text-muted">
              Grouped automatically because these books share the series name “{bundle.title}”. Volumes are ordered by their volume number.
            </p>
          )}

          <VolumeMap volumes={volumes} q={q} />

          <h2 className="mt-8 border-b border-line pb-2 font-serif text-lg font-bold">Volumes</h2>
          <div className="card mt-3 overflow-hidden">
            {volumes.length === 0 && <p className="p-6 text-center text-sm text-muted">No volumes yet. Use “Edit bundle” to add books.</p>}
            {volumes.map((v, i) => {
              const pct = Math.round((v.percent ?? 0) * 100);
              return (
                <div key={v.id} className="flex items-center gap-3 border-b border-line px-3 py-3 last:border-0 hover:bg-sunken/60">
                  <Link to={`/book/${v.id}${q}`} className="w-12 shrink-0"><Cover book={v} className="!shadow-sm" /></Link>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium uppercase tracking-wide text-muted">{v.label ?? `Volume ${i + 1}`}</div>
                    <Link to={`/book/${v.id}${q}`} className="line-clamp-2 font-semibold leading-snug text-link hover:underline">{v.title}</Link>
                    <div className="line-clamp-1 text-sm text-muted">{v.authors.join(", ") || "Unknown author"} · {v.format.toUpperCase()}{langCode(v.language) ? ` · ${langCode(v.language)!.toUpperCase()}` : ""}</div>
                  </div>
                  <div className="hidden w-28 sm:block">
                    {pct >= 98 ? <span className="text-sm text-accent">✓ Finished</span>
                      : pct > 0 ? (
                        <div className="flex items-center gap-2">
                          <div className="h-1 flex-1 overflow-hidden rounded bg-line"><div className="h-1 bg-accent" style={{ width: `${pct}%` }} /></div>
                          <span className="text-xs tabular-nums text-muted">{pct}%</span>
                        </div>
                      ) : <span className="text-xs text-muted">Not started</span>}
                  </div>
                  <Link to={`/read/${v.id}${q}`} className="btn-ghost !px-3 !py-1.5 text-sm">{pct >= 98 ? "Reread" : pct > 0 ? "Continue" : "Read"}</Link>
                </div>
              );
            })}
          </div>

          {bundle.editable && editing && <BundleEditor key={bundle.ref} bundle={bundle} volumes={volumes} onClose={() => setParams({})} />}
        </div>
      </div>
    </div>
  );
}


/** Which numbered volumes you have and which are missing from the run. Hidden when the volumes aren't numbered. */
function VolumeMap({ volumes, q }: { volumes: Volume[]; q: string }) {
  const m = volumeSlots(volumes);
  if (!m) return null;
  const byId = new Map(volumes.map((v) => [v.id, v]));
  const have = m.slots.length - m.missing.length;
  return (
    <section className="mt-6 max-w-prose" aria-label="Volumes you have and are missing">
      <h2 className="font-serif text-lg font-bold">Volume checklist</h2>
      <p className="mt-1 text-sm text-muted">
        {m.missing.length === 0 ? `You have every volume from ${m.slots[0]!.n} to ${m.slots[m.slots.length - 1]!.n}.` : <>You have {have} of {m.slots.length} volumes. Not in the library: <span className="font-medium text-ink">{ranges(m.missing)}</span>.</>}
        {m.extras > 0 && ` ${m.extras} more ${m.extras === 1 ? "book has" : "books have"} no whole volume number.`}
      </p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {m.slots.map((s) => {
          const v = s.id ? byId.get(s.id) : undefined;
          const pct = Math.round((v?.percent ?? 0) * 100);
          if (!v) return <li key={s.n} className="grid h-10 min-w-10 place-items-center rounded-md border border-dashed border-line px-2 text-sm text-muted" title={`Volume ${s.n}: not in the library`}><span aria-hidden>{s.n}</span><span className="sr-only">Volume {s.n}, missing</span></li>;
          const state = pct >= 98 ? "finished" : pct > 0 ? `${pct}% read` : "not started";
          return (
            <li key={s.n}>
              <Link to={`/book/${v.id}${q}`} title={`Volume ${s.n}: ${v.title} (${state})`} className={`grid h-10 min-w-10 place-items-center rounded-md border px-2 text-sm font-semibold ${pct >= 98 ? "border-accent bg-accent text-on-accent" : pct > 0 ? "border-accent bg-accent/15 text-ink" : "border-line bg-surface hover:bg-sunken"}`}>
                <span aria-hidden>{pct >= 98 ? "✓ " : ""}{s.n}</span><span className="sr-only">Volume {s.n}, {state}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-muted">Filled = finished, tinted = started, dashed = not in the library. Books you can’t access don’t show here.</p>
    </section>
  );
}

// ---------------------------------------------------------------- admin editor

function BundleEditor({ bundle, volumes, onClose }: { bundle: Detail["bundle"]; volumes: Volume[]; onClose: () => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [title, setTitle] = useState(bundle.title);
  const [description, setDescription] = useState(bundle.description ?? "");
  const [descAi, setDescAi] = useState(!!bundle.descriptionAi); // still an AI draft
  const [items, setItems] = useState(() => volumes.map((v) => ({ bookId: v.id, title: v.title, authors: v.authors, label: v.label ?? "" })));
  const [search, setSearch] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const refresh = () => { qc.invalidateQueries({ queryKey: ["bundle"] }); qc.invalidateQueries({ queryKey: ["bundles"] }); qc.invalidateQueries({ queryKey: ["books"] }); };
  const fail = (e: any) => { setErr(e.message); setMsg(""); };
  const ok = (m: string) => { setMsg(m); setErr(""); refresh(); };

  const found = useQuery({
    queryKey: ["books", "pick", search],
    queryFn: () => api<{ books: Book[] }>(`/api/books?q=${encodeURIComponent(search)}&sort=added&limit=40`),
    enabled: search.trim().length > 0,
  });
  const picks = (found.data?.books ?? []).filter((b) => !items.some((i) => i.bookId === b.id));

  const saveDetails = useMutation({
    mutationFn: () => api(`/api/bundles/${bundle.ref}`, { method: "PATCH", json: { title, description, descriptionAi: descAi } }),
    onSuccess: () => ok("Details saved"), onError: fail,
  });
  const saveVolumes = useMutation({
    mutationFn: () => api(`/api/bundles/${bundle.ref}/books`, { method: "PUT", json: { books: items.map((i) => ({ bookId: i.bookId, label: i.label || null })) } }),
    onSuccess: () => ok("Volumes saved"), onError: fail,
  });
  const applyVis = useMutation({
    mutationFn: () => api(`/api/bundles/${bundle.ref}/apply-visibility`, { method: "POST" }),
    onSuccess: () => ok("Visibility applied to every volume"), onError: fail,
  });
  const del = useMutation({
    mutationFn: () => api(`/api/bundles/${bundle.ref}`, { method: "DELETE" }),
    onSuccess: () => { refresh(); nav("/books"); }, onError: fail,
  });

  const move = (i: number, d: -1 | 1) => setItems((xs) => { const j = i + d; if (j < 0 || j >= xs.length) return xs; const n = [...xs]; [n[i], n[j]] = [n[j]!, n[i]!]; return n; });
  const dirtyVolumes = items.length !== volumes.length || items.some((it, i) => it.bookId !== volumes[i]?.id || (it.label || null) !== (volumes[i]?.label ?? null));

  return (
    <section className="mt-10 space-y-6 border-t border-line pt-6">
      <div className="flex items-center justify-between">
        <h2 className="font-serif text-xl font-bold">Edit bundle</h2>
        <button className="btn-ghost !py-1 text-sm" onClick={onClose}>Done</button>
      </div>
      {msg && <p className="rounded-md bg-green-500/10 p-2.5 text-sm text-green-800 dark:text-green-300">{msg}</p>}
      {err && <p className="rounded-md bg-red-500/10 p-2.5 text-sm text-red-800 dark:text-red-300">{err}</p>}

      <div className="card max-w-prose space-y-3 p-4">
        <h3 className="font-serif text-lg font-bold">Details</h3>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Bundle title" maxLength={200} />
        <div className="flex justify-end"><AiDescribe kind="bundle" name={title} current={description} facts={items.length ? `Books in it: ${items.slice(0, 15).map((i) => (i.authors?.length ? `${i.title} by ${i.authors.join(", ")}` : i.title)).join("; ")}` : ""} onText={(t) => { setDescAi(true); setDescription(t); }} /></div>
        <textarea className="input min-h-24" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description (optional)" />
        <button className="btn" disabled={!title.trim() || saveDetails.isPending || (title === bundle.title && description === (bundle.description ?? "") && descAi === !!bundle.descriptionAi)} onClick={() => saveDetails.mutate()}>Save details</button>
      </div>

      <div className="card max-w-prose space-y-3 p-4">
        <h3 className="font-serif text-lg font-bold">Volumes ({items.length})</h3>
        <p className="text-xs text-muted">Use the arrows to set the reading order. The label is optional, e.g. “Part II” or “Book 3”.</p>
        <div className="rounded-md border border-line">
          {items.length === 0 && <p className="p-4 text-center text-sm text-muted">No volumes yet. Search below to add some.</p>}
          {items.map((it, i) => (
            <div key={it.bookId} className="flex items-center gap-2 border-b border-line px-2 py-2 last:border-0">
              <span className="w-6 text-center text-xs text-muted">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{it.title}</div>
                <input className="input !mt-1 !py-1 text-xs" value={it.label} maxLength={60} placeholder={`Label (default: Volume ${i + 1})`}
                  onChange={(e) => setItems((xs) => xs.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} />
              </div>
              <button className="btn-ghost !px-3 !py-2 sm:!px-2 sm:!py-1" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
              <button className="btn-ghost !px-3 !py-2 sm:!px-2 sm:!py-1" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button>
              <button className="tap btn-ghost !px-3 !py-2 sm:!px-2 sm:!py-1 !text-red-700 dark:!text-red-400" onClick={() => setItems((xs) => xs.filter((_, k) => k !== i))} aria-label="Remove from bundle">✕</button>
            </div>
          ))}
        </div>
        <div>
          <input className="input" placeholder="Search the library to add volumes…" value={search} onChange={(e) => setSearch(e.target.value)} />
          {search.trim() && (
            <div className="mt-2 max-h-60 overflow-y-auto rounded-md border border-line">
              {found.isLoading && <p className="p-3 text-sm text-muted">Searching…</p>}
              {!found.isLoading && picks.length === 0 && <p className="p-3 text-sm text-muted">No other matching books.</p>}
              {picks.map((b) => (
                <button key={b.id} className="flex w-full items-center gap-3 border-b border-line px-3 py-2 text-left last:border-0 hover:bg-sunken"
                  onClick={() => setItems((xs) => [...xs, { bookId: b.id, title: b.title, authors: b.authors, label: "" }])}>
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{b.title}</span><span className="block truncate text-xs text-muted">{b.authors.join(", ") || "Unknown author"} · {b.format.toUpperCase()}</span></span>
                  <span className="text-sm text-link">＋ Add</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <button className="btn" disabled={!dirtyVolumes || saveVolumes.isPending} onClick={() => saveVolumes.mutate()}>{saveVolumes.isPending ? "Saving…" : "Save volumes"}</button>
      </div>

      <AccessPanel id={bundle.ref} kind="bundle" />
      <div className="max-w-prose text-sm">
        <button className="btn-ghost" disabled={applyVis.isPending || volumes.length === 0}
          onClick={() => confirmThen("Give every volume in this bundle the same visibility (and shared-with people) as the bundle itself?", () => applyVis.mutate(), { confirmLabel: "Apply to all", danger: false })}>
          Apply this visibility to all volumes
        </button>
        <p className="mt-1 text-xs text-muted">Volumes keep their own visibility otherwise, so a bundle can be open while one volume stays restricted. Save access first, then apply.</p>
      </div>

      <button className="text-sm text-red-700 hover:underline dark:text-red-400" onClick={() => confirmThen(`Delete the bundle “${bundle.title}”? The books themselves are kept.`, () => del.mutate())}>Delete this bundle…</button>
    </section>
  );
}
