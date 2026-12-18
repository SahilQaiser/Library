import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { RowsSkeleton } from "../components/Skeleton";

interface Usage {
  generatedAt: number;
  files: { used: number; quota: number; objects: number; books: Part; covers: Part; other: Part };
  database: { used: number | null; quota: number };
  library: { books: number; pending: number };
  uploaders: { id: string | null; name: string; books: number; bytes: number }[];
  largest: { id: string; title: string; authors: string[]; format: string; sizeBytes: number; readers: number }[];
  savings: { duplicateGroups: number; duplicateBytes: number; staleUploads: number; staleBytes: number };
  quotaSource: "default" | "custom";
}
interface Part { bytes: number; count: number }

// ---------------------------------------------------------------- formatting
const KB = 1024, MB = KB ** 2, GB = KB ** 3;
export function fmtBytes(n: number): string {
  if (n >= GB) return `${(n / GB).toFixed(n >= 10 * GB ? 1 : 2).replace(/\.?0+$/, "")} GB`;
  if (n >= MB) return `${(n / MB).toFixed(n >= 100 * MB ? 0 : 1).replace(/\.0$/, "")} MB`;
  if (n >= KB) return `${Math.round(n / KB)} KB`;
  return `${n} B`;
}
const fmtPct = (f: number) => (f > 0 && f < 0.01 ? "<1%" : `${Math.round(f * 100)}%`);

// ---------------------------------------------------------------- severity (status ring + meter fill)
type Level = "ok" | "warn" | "full";
const levelOf = (f: number): Level => (f >= 0.95 ? "full" : f >= 0.8 ? "warn" : "ok");
const FILL: Record<Level, string> = { ok: "var(--viz-1)", warn: "var(--viz-warning)", full: "var(--viz-critical)" };
const STATUS: Record<Level, { label: string; icon: ReactNode }> = {
  ok: { label: "Plenty of space", icon: <path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="var(--viz-good)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /> },
  warn: { label: "Getting full", icon: <path d="M8 2.2L14.4 13.5H1.6L8 2.2zM8 6.4v3.2M8 11.4v.2" fill="var(--viz-warning)" stroke="var(--viz-warning)" strokeWidth="1.6" strokeLinejoin="round" /> },
  full: { label: "Almost full", icon: <><circle cx="8" cy="8" r="6.2" fill="var(--viz-critical)" /><path d="M8 4.6v4M8 10.9v.1" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" /></> },
};

// ---------------------------------------------------------------- tooltip (hover AND keyboard focus)
interface Tip { x: number; y: number; title: string; lines: string[] }
function useTip() {
  const [tip, setTip] = useState<Tip | null>(null);
  const node = tip && (
    <div role="tooltip" className="pointer-events-none fixed z-50 max-w-60 rounded-md border border-line bg-surface px-3 py-2 text-sm shadow-lg"
         style={{ left: Math.max(8, Math.min(tip.x + 14, window.innerWidth - 250)), top: tip.y + 14 }}>
      <div className="font-semibold">{tip.title}</div>
      {tip.lines.map((l) => <div key={l} className="text-muted">{l}</div>)}
    </div>
  );
  return { show: setTip, hide: () => setTip(null), node };
}

// ---------------------------------------------------------------- donut
export interface Slice { key: string; name: string; color: string; value: number; lines: string[]; to?: string }

function Donut({ slices, size = 240, thickness = 30, center, label, tip, ring }: {
  slices: Slice[]; size?: number; thickness?: number; center: ReactNode; label: string; tip: ReturnType<typeof useTip>;
  ring?: { fraction: number; color: string }; // thin outer arc, used to flag a nearly-full quota
}) {
  const pad = ring ? 10 : 0;
  const box = size + pad * 2;
  const r = (size - thickness) / 2, C = 2 * Math.PI * r, mid = box / 2;
  const total = slices.reduce((a, s) => a + s.value, 0) || 1;
  const GAP = slices.filter((s) => s.value > 0).length > 1 ? 2 : 0; // 2px surface gap between neighbours (never a stroke)
  let acc = 0;
  const arcs = slices.filter((s) => s.value > 0).map((s) => {
    const len = (s.value / total) * C;
    const dash = Math.max(len - GAP, 1.5), start = acc;
    acc += len;
    return { s, dash, start };
  });
  const R2 = r + thickness / 2 + 7; // radius of the optional outer status arc
  return (
    <div className="relative mx-auto shrink-0" style={{ width: box, height: box }}>
      <svg width={box} height={box} viewBox={`0 0 ${box} ${box}`} role="img" aria-label={`${label}. ${slices.filter((s) => s.value > 0).map((s) => `${s.name}: ${s.lines[0]}`).join(". ")}.`} className="overflow-visible">
        {ring && (
          <>
            <circle cx={mid} cy={mid} r={R2} fill="none" stroke={`color-mix(in srgb, ${ring.color} 18%, var(--c-surface))`} strokeWidth={4} />
            <circle cx={mid} cy={mid} r={R2} fill="none" stroke={ring.color} strokeWidth={4} strokeLinecap="round" transform={`rotate(-90 ${mid} ${mid})`}
                    strokeDasharray={`${Math.max(ring.fraction, 0.01) * 2 * Math.PI * R2} ${2 * Math.PI * R2}`} />
          </>
        )}
        {arcs.map(({ s, dash, start }) => (
          <circle key={s.key} className="donut-seg" cx={mid} cy={mid} r={r} fill="none" stroke={s.color} strokeWidth={thickness}
                  style={{ ["--t" as string]: `${thickness}px` }}
                  strokeDasharray={`${dash} ${C - dash}`} strokeDashoffset={-start} transform={`rotate(-90 ${mid} ${mid})`}
                  onPointerMove={(e) => tip.show({ x: e.clientX, y: e.clientY, title: s.name, lines: s.lines })}
                  onPointerLeave={tip.hide} />
        ))}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-center" style={{ padding: thickness + pad + 10 }}>{center}</div>
    </div>
  );
}

function LegendRow({ color, name, value, share, to }: { color: string; name: string; value: string; share: string; to?: string }) {
  return (
    <li className="flex items-center gap-3 py-1.5 text-sm">
      <span className="h-3 w-3 shrink-0 rounded-[3px]" style={{ background: color }} aria-hidden />
      <span className="min-w-0 flex-1 truncate" title={name}>{to ? <Link to={to} className="text-link hover:underline" aria-label={`${name}: see their books`}>{name}</Link> : name}</span>
      <span className="tabular-nums">{value}</span>
      <span className="w-10 text-right tabular-nums text-muted">{share}</span>
    </li>
  );
}

// ---------------------------------------------------------------- chart card with a table twin
function ChartCard({ title, subtitle, table, children }: { title: string; subtitle?: string; table: ReactNode; children: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="card p-5 sm:p-6">
      <div className="mb-5 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-serif text-lg font-bold">{title}</h2>
          {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
        </div>
        <div className="flex shrink-0 overflow-hidden rounded-md border border-line" role="group" aria-label={`${title}: view`}>
          <button className={`tap px-3 py-1.5 text-sm ${!asTable ? "bg-sunken font-semibold" : "hover:bg-sunken"}`} onClick={() => setAsTable(false)} aria-pressed={!asTable}>Chart</button>
          <button className={`tap border-l border-line px-3 py-1.5 text-sm ${asTable ? "bg-sunken font-semibold" : "hover:bg-sunken"}`} onClick={() => setAsTable(true)} aria-pressed={asTable}>Table</button>
        </div>
      </div>
      {asTable ? table : children}
    </section>
  );
}
const Table = ({ head, rows }: { head: string[]; rows: (string | number | ReactNode)[][] }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-left text-sm">
      <thead className="text-muted"><tr>{head.map((h, i) => <th key={h} className={`pb-2 font-medium ${i ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-line">{r.map((c, j) => <td key={j} className={`py-2 ${j ? "text-right tabular-nums" : ""}`}>{c}</td>)}</tr>)}</tbody>
    </table>
  </div>
);

// ---------------------------------------------------------------- meter (the database: one ratio against one limit)
function Meter({ used, quota, label, height = 12 }: { used: number; quota: number; label: string; height?: number }) {
  const f = Math.min(used / quota, 1);
  const level = levelOf(f);
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(f * 100)}
         aria-valuetext={`${fmtBytes(used)} of ${fmtBytes(quota)} used`} className="w-full overflow-hidden rounded-full"
         style={{ height, background: `color-mix(in srgb, ${FILL[level]} 18%, var(--c-surface))` }}>
      <div data-fill={f.toFixed(4)} className="h-full rounded-full transition-[width] duration-500" style={{ width: `${used > 0 ? Math.max(f * 100, 1.2) : 0}%`, background: FILL[level] }} />
    </div>
  );
}

// ---------------------------------------------------------------- page
export default function Storage() {
  const qc = useQueryClient();
  const { data, isLoading, isError, error, isFetching, refetch } = useQuery({
    queryKey: ["storage"], queryFn: () => api<Usage>("/api/admin/storage"), placeholderData: (p) => p, refetchOnWindowFocus: false,
  });
  const [refreshError, setRefreshError] = useState("");
  const [refreshed, setRefreshed] = useState(""); // spoken after a refresh
  const [cool, setCool] = useState(false); // each refresh reads the whole bucket (a metered Cloudflare call), so pause a few seconds between them
  const refresh = async () => {
    setRefreshError(""); setRefreshed("");
    try {
      const d = await qc.fetchQuery({ queryKey: ["storage"], queryFn: () => api<Usage>("/api/admin/storage?refresh=1"), staleTime: 0 });
      qc.setQueryData(["storage"], d);
      setRefreshed(`Storage measured again at ${new Date(d.generatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`);
      setCool(true); window.setTimeout(() => setCool(false), 10_000);
    } catch (e: any) { setRefreshError(e.message || "Couldn't refresh. Try again."); }
  };
  const [clearing, setClearing] = useState(false);
  const [cleared, setCleared] = useState("");
  const clearPending = async () => {
    setClearing(true); setCleared("");
    try {
      const { removed } = await api<{ removed: number }>("/api/admin/purge-pending", { method: "POST" });
      setCleared(removed ? `Removed ${removed} unfinished ${removed === 1 ? "upload" : "uploads"}.` : "Nothing to clear: those uploads are still recent. Try again in an hour.");
      await refresh();
    } catch (e: any) { setCleared(e.message); } finally { setClearing(false); window.setTimeout(() => document.getElementById("storage-msg")?.focus(), 50); } // the button may be gone by now
  };
  // the "Largest books" card can be folded away; the choice is remembered on this device
  const [bigOpen, setBigOpen] = useState(() => { try { return localStorage.getItem("storage.largest") !== "closed"; } catch { return true; } });
  const toggleBig = () => { setBigOpen((v) => { try { localStorage.setItem("storage.largest", v ? "closed" : "open"); } catch { /* private mode */ } return !v; }); };
  const tipA = useTip();
  const tipB = useTip();
  const [when, setWhen] = useState("");
  useEffect(() => { if (data) setWhen(new Date(data.generatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })); }, [data]);

  if (isLoading || isError || !data) {
    return (
      <div className="mx-auto max-w-3xl space-y-5">
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Storage</h1>
        {isLoading ? <><p role="status" className="text-sm text-muted">Measuring storage…</p><RowsSkeleton cover={false} /></>
          : <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load storage usage: {(error as Error)?.message || "check your connection"}. <button className="ml-2 underline" onClick={() => void refetch()}>Try again</button></p>}
      </div>
    );
  }

  const { files, database, library, uploaders } = data;
  const frac = Math.min(files.used / files.quota, 1);
  const level = levelOf(frac);
  const remaining = Math.max(files.quota - files.used, 0);
  const files_ = (n: number) => `${n.toLocaleString()} ${n === 1 ? "file" : "files"}`;

  // the whole donut is the quota: what's stored (by kind) + what's still free
  const slices: Slice[] = [
    { key: "books", name: "Books", color: "var(--viz-1)", value: files.books.bytes, lines: [`${fmtBytes(files.books.bytes)} · ${fmtPct(files.books.bytes / files.quota)} of your limit`, files_(files.books.count)] },
    { key: "covers", name: "Covers", color: "var(--viz-2)", value: files.covers.bytes, lines: [`${fmtBytes(files.covers.bytes)} · ${fmtPct(files.covers.bytes / files.quota)} of your limit`, files_(files.covers.count)] },
    { key: "other", name: "Other files", color: "var(--viz-3)", value: files.other.bytes, lines: [`${fmtBytes(files.other.bytes)} · ${fmtPct(files.other.bytes / files.quota)} of your limit`, files_(files.other.count)] },
    { key: "free", name: "Free space", color: "var(--viz-free)", value: remaining, lines: [`${fmtBytes(remaining)} · ${fmtPct(remaining / files.quota)} of your limit`, "available for new books"] },
  ];
  const legend = slices.filter((s) => s.value > 0 || s.key === "free");

  // uploaders: top four get their own colour, the rest share one grey slice (a donut stays readable up to ~5 slices)
  const TOP = 4;
  const colors = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)", "var(--viz-4)"];
  const totalBooksBytes = uploaders.reduce((a, r) => a + r.bytes, 0) || 1;
  const topU = uploaders.slice(0, TOP);
  const restU = uploaders.slice(TOP);
  const uSlices: Slice[] = [
    ...topU.map((u, i) => ({ key: u.id ?? `u${i}`, name: u.name, to: u.id ? `/books?uploader=${encodeURIComponent(u.id)}` : undefined, color: colors[i]!, value: u.bytes, lines: [`${fmtBytes(u.bytes)} · ${fmtPct(u.bytes / totalBooksBytes)} of book files`, `${u.books.toLocaleString()} ${u.books === 1 ? "book" : "books"}`] })),
    ...(restU.length ? [{ key: "rest", name: `${restU.length} others`, color: "var(--viz-muted)", value: restU.reduce((a, r) => a + r.bytes, 0),
      lines: [`${fmtBytes(restU.reduce((a, r) => a + r.bytes, 0))} · ${fmtPct(restU.reduce((a, r) => a + r.bytes, 0) / totalBooksBytes)} of book files`, `${restU.reduce((a, r) => a + r.books, 0).toLocaleString()} books`] }] : []),
  ];

  return (
    <div className={`viz mx-auto max-w-3xl space-y-8 transition-opacity ${isFetching ? "opacity-80" : ""}`} aria-busy={isFetching}>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Storage</h1>
        <span className="text-sm text-muted">{when && `Measured at ${when}`}</span>
        {refreshError && <span role="alert" className="text-sm text-red-700 dark:text-red-400">{refreshError}</span>}
        <button className="btn-ghost ml-auto !py-1.5 text-sm" onClick={refresh} disabled={isFetching || cool} title={cool ? "Measured just now" : undefined}>{isFetching ? "Measuring…" : cool ? "Just measured" : "Refresh"}</button>
        <span role="status" className="sr-only">{refreshed}</span>
      </div>

      {/* ---- the headline: the whole quota as a donut ---- */}
      <ChartCard title="File storage" subtitle={`${files_(files.objects)} stored · limit ${fmtBytes(files.quota)}`}
        table={<Table head={["", "Files", "Size", "Share of limit"]} rows={legend.map((s) => [s.name, s.key === "free" ? "—" : (files as any)[s.key].count, fmtBytes(s.value), fmtPct(s.value / files.quota)])} />}>
        <div className="flex flex-col items-center gap-8 sm:flex-row sm:items-center sm:gap-10">
          <Donut slices={slices} label="Storage used and free, as a share of your limit" tip={tipA}
                 ring={level === "ok" ? undefined : { fraction: frac, color: FILL[level] }}
                 center={
                   <div>
                     <div className="text-5xl font-semibold leading-none">{fmtBytes(files.used)}</div>
                     <div className="mt-2 text-sm text-muted">used of {fmtBytes(files.quota)}</div>
                   </div>
                 } />
          <div className="w-full min-w-0 flex-1">
            <div className="flex items-center gap-2" role="status">
              <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden>{STATUS[level].icon}</svg>
              <span className="font-semibold">{level === "full" && files.used >= files.quota ? "Limit reached" : STATUS[level].label}</span>
              <span className="text-sm text-muted">· {fmtPct(frac)} used</span>
            </div>
            <div className="mt-1 text-sm"><span className="font-semibold">{fmtBytes(remaining)}</span> <span className="text-muted">remaining</span></div>
            <ul className="mt-4 divide-y divide-line border-y border-line">
              {legend.map((s) => <LegendRow key={s.key} color={s.color} name={s.name} value={fmtBytes(s.value)} share={fmtPct(s.value / files.quota)} />)}
            </ul>
            {files.other.count > 0 && <p className="mt-2 text-xs text-muted"><strong className="font-medium text-ink">Other files</strong> are anything in the storage bucket that isn’t a book or a cover. This app doesn’t create any, so they came from somewhere else (for example, files put there by hand). They count against your limit; you can remove them from the Cloudflare dashboard.</p>}
          </div>
        </div>
        {level !== "ok" && (
          <p className="mt-6 rounded-md bg-sunken p-3 text-sm text-muted">
            {level === "full" ? (files.used >= files.quota ? "New uploads will fail until you free some space. " : "Uploads will start failing once the limit is reached. ") : ""}
            See “Ways to free space” and “Largest books” below, or move to a larger Cloudflare plan.
          </p>
        )}
        {tipA.node}
      </ChartCard>

      {/* ---- what could be freed ---- */}
      <section className="card p-5 sm:p-6" aria-labelledby="free-h">
        <h2 id="free-h" className="font-serif text-lg font-bold">Ways to free space</h2>
        <ul className="mt-3 divide-y divide-line text-sm">
          <li className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span className="min-w-0 flex-1 basis-56">
              <span className="block font-medium">Duplicate books</span>
              <span className="block text-muted">{data.savings.duplicateGroups > 0 ? `${data.savings.duplicateGroups} ${data.savings.duplicateGroups === 1 ? "book appears" : "books appear"} more than once. Keeping the suggested copy of each would free about ${fmtBytes(data.savings.duplicateBytes)}.` : "No duplicates found."}</span>
            </span>
            {data.savings.duplicateGroups > 0 && <Link to="/admin/duplicates" className="btn-ghost !py-1.5 text-sm">Review duplicates</Link>}
          </li>
          <li className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span className="min-w-0 flex-1 basis-56">
              <span className="block font-medium">Unfinished uploads</span>
              <span className="block text-muted">{data.savings.staleUploads > 0
                ? `${data.savings.staleUploads} ${data.savings.staleUploads === 1 ? "upload was" : "uploads were"} left unfinished for over an hour, using about ${fmtBytes(data.savings.staleBytes)}.`
                : library.pending > 0 ? `${library.pending} unfinished ${library.pending === 1 ? "upload is" : "uploads are"} still recent, so ${library.pending === 1 ? "it" : "they"} may yet finish.` : "None."}</span>
            </span>
            {data.savings.staleUploads > 0 && <button className="btn-ghost !py-1.5 text-sm" disabled={clearing} onClick={clearPending}>{clearing ? "Clearing…" : "Clear old ones"}</button>}
          </li>
        </ul>
        <p id="storage-msg" tabIndex={-1} role="status" className={cleared ? "mt-2 text-sm text-muted outline-none" : "sr-only"}>{cleared}</p>
      </section>

      {/* ---- the biggest books ---- */}
      <section className="card p-5 sm:p-6" aria-labelledby="big-h">
        <h2 id="big-h" className="font-serif text-lg font-bold">
          <button className="tap flex w-full items-center justify-between gap-3 text-left" aria-expanded={bigOpen} aria-controls="big-list" onClick={toggleBig}>
            <span>Largest books</span>
            <span className="flex items-center gap-2 font-sans text-sm font-normal text-muted">{bigOpen ? "Hide" : "Show"}<span aria-hidden>{bigOpen ? "▴" : "▾"}</span></span>
          </button>
        </h2>
        {bigOpen
          ? <p className="text-sm text-muted">The ten biggest files. Ones nobody has opened are the safest to remove.</p>
          : <p className="text-sm text-muted">{data.largest.length} {data.largest.length === 1 ? "file" : "files"}, {fmtBytes(data.largest.reduce((n, b) => n + b.sizeBytes, 0))} together. {data.largest.filter((b) => b.readers === 0).length > 0 && `${data.largest.filter((b) => b.readers === 0).length} of them ${data.largest.filter((b) => b.readers === 0).length === 1 ? "has" : "have"} never been opened.`}</p>}
        <div id="big-list" hidden={!bigOpen}>
        {data.largest.length === 0 ? <p className="mt-3 text-sm text-muted">No books yet.</p> : (
          <ol className="mt-3 divide-y divide-line">
            {data.largest.map((b, i) => (
              <li key={b.id} className="flex items-center gap-3 py-2 text-sm">
                <span className="w-5 shrink-0 tabular-nums text-muted">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <Link to={`/book/${b.id}`} dir="auto" className="line-clamp-1 font-medium text-link hover:underline">{b.title}</Link>
                  <span dir="auto" className="line-clamp-1 text-xs text-muted">{b.authors.join(", ") || "Unknown author"} · {b.format.toUpperCase()}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block tabular-nums">{fmtBytes(b.sizeBytes)}</span>
                  <span className={`block text-xs ${b.readers === 0 ? "font-medium text-amber-700 dark:text-amber-400" : "text-muted"}`}>{b.readers === 0 ? "nobody has opened it" : `${b.readers} ${b.readers === 1 ? "reader" : "readers"}`}</span>
                </span>
              </li>
            ))}
          </ol>
        )}
        </div>
      </section>

      {/* ---- who added the books ---- */}
      <ChartCard title="By uploader" subtitle={`${library.books.toLocaleString()} ${library.books === 1 ? "book" : "books"} in the library`}
        table={<Table head={["Uploader", "Books", "Size", "Share"]} rows={uploaders.map((u) => [u.id ? <Link key={u.id} to={`/books?uploader=${encodeURIComponent(u.id)}`} className="text-link hover:underline">{u.name}</Link> : u.name, u.books, fmtBytes(u.bytes), fmtPct(u.bytes / totalBooksBytes)])} />}>
        {uploaders.length === 0 ? <p className="text-sm text-muted">No books yet.</p> : (
          <div className="flex flex-col items-center gap-8 sm:flex-row sm:items-center sm:gap-10">
            <Donut slices={uSlices} size={200} thickness={26} label="Share of book files by uploader" tip={tipB}
                   center={<div><div className="text-3xl font-semibold leading-none">{library.books.toLocaleString()}</div><div className="mt-1 text-sm text-muted">{library.books === 1 ? "book" : "books"}</div></div>} />
            <ul className="w-full min-w-0 flex-1 divide-y divide-line border-y border-line">
              {uSlices.map((s) => <LegendRow key={s.key} color={s.color} name={s.name} to={s.to} value={fmtBytes(s.value)} share={fmtPct(s.value / totalBooksBytes)} />)}
            </ul>
          </div>
        )}
        {tipB.node}
      </ChartCard>

      {/* ---- database: one ratio against one limit ---- */}
      <section className="card p-5 sm:p-6">
        <h2 className="font-serif text-lg font-bold">Database</h2>
        <p className="text-sm text-muted">Titles, users, progress, lists and bookmarks</p>
        {database.used == null ? (
          <p className="mt-4 text-sm text-muted">Size isn’t reported in this environment.</p>
        ) : (
          <>
            <div className="mt-4 flex items-baseline justify-between gap-3 text-sm">
              <span><span className="text-2xl font-semibold">{fmtBytes(database.used)}</span> <span className="text-muted">of {fmtBytes(database.quota)}</span></span>
              <span className="text-muted">{fmtPct(Math.min(database.used / database.quota, 1))} used</span>
            </div>
            <div className="mt-2"><Meter used={database.used} quota={database.quota} label="Database used" height={10} /></div>
          </>
        )}
      </section>

      <p className="text-xs text-muted">
        Limits shown: {data.quotaSource === "custom" ? "custom values from your settings" : "the Cloudflare free-plan allowances"} ({fmtBytes(files.quota)} of files, {fmtBytes(database.quota)} database).
        Cloudflare’s own dashboard is the authoritative record of billing. To change the limits, set <code>R2_QUOTA_GB</code> and <code>D1_QUOTA_MB</code> in <code>wrangler.jsonc</code> under <code>vars</code>.
      </p>
    </div>
  );
}
