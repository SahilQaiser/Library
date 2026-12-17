import { Link } from "react-router-dom";
import { StatusIcon } from "./StatusIcon";
import type { BundleEntry } from "../lib/api";
import Cover from "./Cover";
import ListPicker from "./ListPicker";

// A series name can contain "/" or "?", and Cloudflare rewrites an encoded slash in a page address (a reload or shared
// link would then break), so series are addressed by their name in URL-safe base64. Other refs are plain ids.
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
export const bundleHref = (ref: string) => (ref.startsWith("series:") ? `/bundle/s.${b64(ref.slice(7))}` : `/bundle/${encodeURIComponent(ref)}`);
/** The bundle ref for the `:ref` part of a /bundle/ address (older links used the plain ref). */
export const refFromParam = (p: string) => { if (!p.startsWith("s.")) return p; try { return `series:${unb64(p.slice(2))}`; } catch { return p; } };
const volumes = (n: number, shown?: number) => (shown !== undefined && shown < n ? `${shown} of ${n} volumes` : `${n} ${n === 1 ? "volume" : "volumes"}`);

/** A stack of up to three covers, front cover first. */
export function CoverStack({ covers, className = "" }: { covers: BundleEntry["covers"]; className?: string }) {
  const shown = covers.slice(0, 3);
  const step = shown.length > 1 ? 7 : 0;
  const spare = step * (shown.length - 1);
  return (
    <div className={`relative aspect-[2/3] w-full ${className}`}>
      {shown.map((c, i) => (
        <div key={c.id} className="absolute bottom-0 left-0 transition-transform"
             style={{ width: `calc(100% - ${spare}px)`, transform: `translate(${i * step}px, ${-i * step}px)`, zIndex: 10 - i }}>
          <Cover book={{ id: c.id, title: c.title, authors: [], hasCover: c.hasCover, coverV: c.coverV }} />
        </div>
      ))}
    </div>
  );
}

const badge = (e: BundleEntry) => (e.visibility === "premium" ? <StatusIcon kind="premium" /> : e.visibility === "private" ? <StatusIcon kind="private" /> : null);

/** `shown`: how many of the volumes match the current filter (e.g. the chosen category). */
export function BundleCard({ entry, shown }: { entry: BundleEntry; shown?: number }) {
  const pct = Math.round(entry.percent * 100);
  return (
    <div className="group">
      <div className="relative">
        <Link to={bundleHref(entry.ref)} className="block" tabIndex={-1} aria-hidden><CoverStack covers={entry.covers} /></Link>
        <span className="pointer-events-none absolute bottom-1.5 right-1.5 z-20 rounded bg-black/80 px-1.5 py-0.5 text-xs font-medium uppercase tracking-wide text-white">{volumes(entry.count, shown)}</span>
        {badge(entry) && <span className="pointer-events-none absolute right-1.5 top-1.5 z-20 rounded bg-black/80 px-1.5 py-0.5 text-xs text-white">{badge(entry)}</span>}
        <div className="absolute bottom-1.5 left-1.5 z-30"><ListPicker bundleRef={entry.ref} title={entry.title} compact /></div>
      </div>
      <Link to={bundleHref(entry.ref)} className="block">
      <div className="mt-3 line-clamp-2 text-[15px] font-semibold leading-snug text-ink group-hover:text-link sm:mt-2.5 sm:text-sm">{entry.title}</div>
      <div className="line-clamp-1 text-xs text-muted">{entry.authors.join(", ") || (entry.kind === "series" ? "Series" : "Bundle")}</div>
      {(entry.finished > 0 || entry.started > 0) && (
        <div className="mt-1.5 flex items-center gap-2">
          <div className="h-1 flex-1 overflow-hidden rounded bg-line"><div className="h-1 bg-accent" style={{ width: `${pct}%` }} /></div>
          <span className="text-xs tabular-nums text-muted">{entry.finished}/{entry.count}</span>
        </div>
      )}
      </Link>
      {entry.nextBookId && entry.started + entry.finished > 0 && entry.finished < entry.count && (
        <Link to={`/read/${entry.nextBookId}?bundle=${encodeURIComponent(entry.ref)}`} className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-on-accent hover:bg-accent-hover sm:py-1">
          Continue{entry.nextLabel ? ` · ${entry.nextLabel}` : ""}
        </Link>
      )}
    </div>
  );
}

export function BundleRow({ entry, shown }: { entry: BundleEntry; shown?: number }) {
  return (
    <div className="flex items-center gap-3 border-b border-line px-3 py-3 last:border-0 hover:bg-sunken/60">
      <Link to={bundleHref(entry.ref)} className="w-12 shrink-0"><CoverStack covers={entry.covers} /></Link>
      <div className="min-w-0 flex-1">
        <Link to={bundleHref(entry.ref)} className="line-clamp-2 font-semibold leading-snug text-link hover:underline">{entry.title} {badge(entry)}</Link>
        <div className="line-clamp-1 text-sm text-muted">{entry.authors.join(", ") || (entry.kind === "series" ? "Series" : "Bundle")}</div>
      </div>
      <div className="hidden w-28 text-xs uppercase text-muted sm:block">{volumes(entry.count, shown)}</div>
      <div className="hidden w-28 text-sm text-muted sm:block">{entry.finished}/{entry.count} read</div>
      <div className="hidden w-28 text-sm text-muted md:block">{new Date(entry.addedAt * 1000).toLocaleDateString()}</div>
      {entry.nextBookId && entry.started + entry.finished > 0 && entry.finished < entry.count && (
        <Link to={`/read/${entry.nextBookId}?bundle=${encodeURIComponent(entry.ref)}`} className="btn !px-3 !py-1.5 text-xs">{entry.nextLabel ? `Continue · ${entry.nextLabel}` : "Continue"}</Link>
      )}
      <ListPicker bundleRef={entry.ref} title={entry.title} compact />
    </div>
  );
}
