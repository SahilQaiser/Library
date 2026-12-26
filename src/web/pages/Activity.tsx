import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RowsSkeleton } from "../components/Skeleton";
import { Link } from "react-router-dom";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { deviceLabel, placeLabel } from "../lib/device";

interface Entry { id: string; at: number; actorId: string | null; actor: string; action: string; targetType: string | null; targetId: string | null; target: string | null; detail: string | null }
interface Page { entries: Entry[]; next: string | null; people: { id: string; name: string }[] }
interface SignIn { id: string; kind: "signin" | "failed"; userAgent: string | null; country: string | null; city: string | null; at: number; who: string; email: string }
interface SignInPage { entries: SignIn[]; next: string | null; failed24: number }

const VERB: Record<string, string> = {
  "book.upload": "uploaded", "book.edit": "edited", "book.delete": "deleted", "book.cover": "changed the cover of", "book.bulk_edit": "edited", "book.approve": "approved", "book.recommend": "changed the recommendation of", "book.access": "changed who can see",
  "book.categories": "set the categories of", "book.bulk_categories": "changed categories on",
  "user.create": "created the user", "user.invite": "made an invite link for", "user.join": "joined with an invite link:", "user.update": "updated the user", "research.search": "changed the research setting:", "user.reset_password": "reset the password of", "user.view_reading": "looked at what this person is reading:", "members.view": "looked at the member insights", "feedback.delete": "deleted",
  "author.edit": "edited the author", "author.merge": "merged authors into", "category.create": "created the category", "category.reorder": "changed the order of the categories", "category.rename": "renamed a category to", "category.delete": "deleted the category", "category.merge": "merged categories into",
  "bundle.create": "created the bundle", "bundle.edit": "edited the bundle", "bundle.delete": "deleted the bundle",
  "bundle.volumes": "changed the volumes of", "bundle.access": "changed who can see the bundle", "bundle.apply_visibility": "applied visibility to every volume of",
  "request.update": "answered the request for", "storage.purge": "cleared",
  "guest.link": "made a guest link for", "guest.revoke": "revoked a guest link for", "guest.end": "ended a guest session on", "guest.open": "opened a guest link to", "guest.switch": "changed the setting:", "guest.clear": "changed the setting:",
  "book.file": "replaced the file of", "uploads.global": "changed the setting:", "ai.limits": "changed the setting:", "toolkit.pdf": "made a PDF layout from", "toolkit.ocr": "read pictures into text:",
};
const NOUN: Record<string, string> = { book: "book", bundle: "bundle", user: "", category: "", request: "", books: "", storage: "" };
const GROUPS = [["", "Everything"], ["book", "Books"], ["user", "Users"], ["author", "Authors"], ["category", "Categories"], ["bundle", "Bundles"], ["request", "Requests"], ["storage", "Storage"]] as const;

/** When you last looked at this list (kept on this device). Entries after that get a "New" tag. The very first visit marks nothing. */
function useLastLooked(key: string) {
  const k = `activity.seen.${key}`;
  const was = useRef<number | null>(null);
  if (was.current === null) { try { const v = localStorage.getItem(k); was.current = v ? Number(v) : 0; } catch { was.current = 0; } }
  useEffect(() => () => { try { localStorage.setItem(k, String(Math.floor(Date.now() / 1000))); } catch { /* private mode */ } }, [k]); // on leaving the tab or page
  return was.current;
}
const NewTag = () => <span className="mr-1.5 rounded-full bg-accent px-1.5 py-0.5 align-middle text-[10px] font-bold uppercase text-on-accent">New<span className="sr-only"> since you last looked</span></span>;

/** Edits now carry old and new values as JSON; older entries (and other kinds) are plain text. */
type Diff = { c: { t?: string; f: string; a: string | null; b: string | null }[]; more: number };
const parseDiff = (detail: string | null): Diff | null => { if (!detail || !detail.startsWith('{"c"')) return null; try { return JSON.parse(detail) as Diff; } catch { return null; } };
function Detail({ detail }: { detail: string | null }) {
  const d = parseDiff(detail);
  if (!detail) return null;
  if (!d) return <span className="text-muted"> · {detail}</span>;
  const val = (v: string | null) => (v === null ? <em className="text-muted">empty</em> : <span dir="auto">“{v}”</span>);
  return (
    <ul className="mt-1 space-y-0.5 text-sm text-muted">
      {d.c.map((x, i) => (
        <li key={i}>
          {x.t && <span className="text-ink">“{x.t}” · </span>}{x.f}: <span className="line-through decoration-muted/60">{val(x.a)}</span> <span aria-hidden>→</span><span className="sr-only"> changed to </span> <span className="text-ink">{val(x.b)}</span>
        </li>
      ))}
      {d.more > 0 && <li>…and {d.more.toLocaleString()} more change{d.more === 1 ? "" : "s"}</li>}
    </ul>
  );
}

const dayHeading = (sec: number) => {
  const d = new Date(sec * 1000), t = new Date();
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, t)) return "Today";
  const y = new Date(t); y.setDate(y.getDate() - 1);
  return same(d, y) ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === t.getFullYear() ? undefined : "numeric" });
};
const clock = (sec: number) => new Date(sec * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

/** Entries grouped by day: each day is a heading with a list under it, so screen readers can jump from day to day. */
function Grouped<T extends { id: string; at: number }>({ rows, render, label }: { rows: T[]; render: (r: T) => React.ReactNode; label: string }) {
  const days: { heading: string; rows: T[] }[] = [];
  for (const r of rows) {
    const h = dayHeading(r.at);
    const last = days[days.length - 1];
    if (last && last.heading === h) last.rows.push(r); else days.push({ heading: h, rows: [r] });
  }
  return (
    <div className="card overflow-hidden" role="region" aria-label={label}>
      {days.map((d) => (
        <section key={d.heading + d.rows[0]!.id}>
          <h2 className="border-b border-line bg-sunken px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{d.heading}</h2>
          <ul>
            {d.rows.map((r) => (
              <li key={r.id} className="flex gap-3 border-b border-line px-4 py-3 text-sm last:border-0">
                <time className="w-12 shrink-0 tabular-nums text-muted" dateTime={new Date(r.at * 1000).toISOString()}>{clock(r.at)}</time>
                <div className="min-w-0 flex-1">{render(r)}</div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** "Show older", and a spoken note of how many rows it added. */
function Older({ has, busy, onMore, note }: { has: boolean; busy: boolean; onMore: () => void; note: string }) {
  return (
    <>
      {has && <button className="btn-ghost w-full sm:w-auto" disabled={busy} onClick={onMore}>{busy ? "Loading…" : "Show older"}</button>}
      <p role="status" className="sr-only">{note}</p>
    </>
  );
}

function Changes() {
  const [params, setParams] = useSearchParams();
  const targetId = params.get("target") ?? "";
  const [group, setGroup] = useState("");
  const [actor, setActor] = useState("");
  const [text, setText] = useState(params.get("q") ?? "");
  const [term, setTerm] = useState(text.trim());
  useEffect(() => { const h = window.setTimeout(() => setTerm(text.trim()), 300); return () => clearTimeout(h); }, [text]);
  const looked = useLastLooked("changes");
  const q = useInfiniteQuery({
    queryKey: ["activity", group, actor, term, targetId], initialPageParam: "", placeholderData: keepPreviousData, // keeps the list (and the "Who" menu) on screen while a filter loads
    queryFn: ({ pageParam }) => api<Page>(`/api/admin/activity?group=${group}&actor=${encodeURIComponent(actor)}&q=${encodeURIComponent(term)}&target=${encodeURIComponent(targetId)}&before=${encodeURIComponent(pageParam)}`),
    getNextPageParam: (p) => p.next ?? undefined,
  });
  const [note, setNote] = useState("");
  const rows = q.data?.pages.flatMap((p) => p.entries) ?? [];
  const people = q.data?.pages[0]?.people ?? [];
  const filtered = !!group || !!actor || !!term || !!targetId;
  const clearAll = () => { setGroup(""); setActor(""); setText(""); setTerm(""); setParams((p) => { const n = new URLSearchParams(p); n.delete("target"); n.delete("q"); return n; }, { replace: true }); };
  const more = async () => { const before = rows.length; const r = await q.fetchNextPage(); const after = r.data?.pages.flatMap((p) => p.entries).length ?? before; setNote(`Loaded ${after - before} older ${after - before === 1 ? "entry" : "entries"}.`); };
  const target = (e: Entry) => {
    if (!e.target) return null;
    const label = ["book", "bundle", "request"].includes(e.targetType ?? "") ? `“${e.target}”` : e.target;
    const gone = e.action === "book.delete" || e.action === "bundle.delete" || e.action === "category.delete" || !e.targetId;
    const to = gone ? null
      : e.targetType === "book" ? `/book/${e.targetId}` : e.targetType === "bundle" ? `/bundle/${e.targetId}`
      : e.targetType === "category" ? `/books?category=${encodeURIComponent(e.targetId!)}`
      : e.targetType === "user" && ["user.create", "user.update", "user.reset_password", "user.view_reading"].includes(e.action) ? `/admin/users?find=${encodeURIComponent(e.target)}` : null;
    return to ? <Link to={to} className="font-medium text-link hover:underline">{label}</Link> : <strong className="font-medium">{label}</strong>;
  };
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <input className="input !w-auto min-w-0 flex-1 !py-1.5 text-sm sm:max-w-xs" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search names and details" aria-label="Search the activity" />
        <select className="input !w-auto !py-1.5 text-sm" value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Kind of change">
          {GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select className="input !w-auto !py-1.5 text-sm" value={actor} onChange={(e) => setActor(e.target.value)} aria-label="Who">
          <option value="">Everyone</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      {targetId && (
        <p className="flex items-center gap-2 text-sm"><span className="text-muted">Showing the history of</span>
          <button className="tap inline-flex max-w-full items-center gap-1.5 rounded-full border border-accent bg-accent/10 px-3 py-1 text-accent" onClick={() => setParams((p) => { const n = new URLSearchParams(p); n.delete("target"); return n; }, { replace: true })} aria-label="Show all activity again"><span className="truncate" dir="auto">{rows[0]?.target ?? "one item"}</span><span aria-hidden>✕</span></button>
        </p>
      )}
      <p role="status" className="text-sm text-muted">{filtered && !q.isLoading && rows.length > 0 ? `${rows.length}${q.hasNextPage ? "+" : ""} ${rows.length === 1 && !q.hasNextPage ? "entry" : "entries"} match.` : ""}</p>
      {q.isLoading ? <RowsSkeleton cover={false} /> : q.isError && !q.data ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load the activity. Check your connection. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>
        : rows.length === 0 ? (
          <div className="card px-6 py-12 text-center text-muted">
            {filtered ? <>Nothing matches these filters.<div className="mt-3"><button className="btn-ghost" onClick={clearAll}>Clear the filters</button></div></> : "Nothing recorded yet. Changes made from now on will show up here."}
          </div>
        ) : (
          <div className={q.isPlaceholderData ? "opacity-60" : ""} aria-busy={q.isPlaceholderData}>
            <Grouped label="Changes" rows={rows} render={(e) => (
              <p>
                {e.at > looked && looked > 0 && <NewTag />}<strong>{e.actor}</strong> {VERB[e.action] ?? e.action}{NOUN[e.targetType ?? ""] ? ` ${NOUN[e.targetType!]}` : ""} {target(e)}
                <Detail detail={e.detail} />
              </p>
            )} />
          </div>
        )}
      <Older has={!!q.hasNextPage} busy={q.isFetchingNextPage} onMore={() => void more()} note={note} />
    </>
  );
}

/** Neighbouring entries that are the same person, kind, device and place on the same day become one line with a count. */
function collapse(rows: SignIn[]): (SignIn & { times: number; first: number })[] {
  const out: (SignIn & { times: number; first: number })[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last.email === r.email && last.kind === r.kind && deviceLabel(last.userAgent) === deviceLabel(r.userAgent) && placeLabel(last.country, last.city) === placeLabel(r.country, r.city) && dayHeading(last.first) === dayHeading(r.at)) { last.times++; last.first = r.at; }
    else out.push({ ...r, times: 1, first: r.at });
  }
  return out;
}

function SignIns() {
  const [failedOnly, setFailedOnly] = useState(false);
  const looked = useLastLooked("signins");
  const q = useInfiniteQuery({
    queryKey: ["signins", failedOnly], initialPageParam: "", placeholderData: keepPreviousData,
    queryFn: ({ pageParam }) => api<SignInPage>(`/api/admin/signins?kind=${failedOnly ? "failed" : ""}&before=${encodeURIComponent(pageParam)}`),
    getNextPageParam: (p) => p.next ?? undefined,
  });
  const [note, setNote] = useState("");
  const raw = q.data?.pages.flatMap((p) => p.entries) ?? [];
  const rows = collapse(raw);
  const failed24 = q.data?.pages[0]?.failed24 ?? 0;
  const more = async () => { const before = raw.length; const r = await q.fetchNextPage(); const after = r.data?.pages.flatMap((p) => p.entries).length ?? before; setNote(`Loaded ${after - before} older ${after - before === 1 ? "entry" : "entries"}.`); };
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <button aria-pressed={failedOnly} onClick={() => setFailedOnly(!failedOnly)} className={`tap rounded-full border px-3 py-1 text-sm ${failedOnly ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>Only wrong-password attempts</button>
        <p role="status" className={failed24 > 0 ? "text-sm font-medium text-amber-700 dark:text-amber-400" : "text-sm text-muted"}>{q.data ? (failed24 > 0 ? `${failed24} wrong-password attempt${failed24 === 1 ? "" : "s"} in the last 24 hours.` : "No wrong-password attempts in the last 24 hours.") : ""}</p>
      </div>
      {q.isLoading ? <RowsSkeleton cover={false} /> : q.isError && !q.data ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load sign-ins. Check your connection. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>
        : rows.length === 0 ? <div className="card px-6 py-12 text-center text-muted">{failedOnly ? "No wrong-password attempts recorded." : "No sign-ins recorded yet."}</div>
        : (
          <div className={q.isPlaceholderData ? "opacity-60" : ""} aria-busy={q.isPlaceholderData}>
            <Grouped label="Sign-ins" rows={rows} render={(s) => (
              <p>
                {s.at > looked && looked > 0 && <NewTag />}<strong>{s.who}</strong> {s.kind === "signin" ? "signed in" : <span className="text-red-700 dark:text-red-400">had a wrong-password attempt</span>}
                {s.times > 1 && <strong className="text-ink"> {s.times} times <span className="font-normal text-muted">(first at {clock(s.first)})</span></strong>}
                <span className="text-muted"> · {deviceLabel(s.userAgent)} · {placeLabel(s.country, s.city)}</span>
              </p>
            )} />
          </div>
        )}
      <Older has={!!q.hasNextPage} busy={q.isFetchingNextPage} onMore={() => void more()} note={note} />
    </>
  );
}

export default function Activity() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "signins" ? "signins" : "changes";
  const go = (t: "changes" | "signins") => setParams(t === "signins" ? { tab: "signins" } : {}, { replace: true });
  const t = (on: boolean) => `tap rounded-full border px-4 py-1.5 text-sm ${on ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`;
  const keys = (e: React.KeyboardEvent) => { // Left/Right/Home/End switch tabs; the pair is one tab stop
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const next = e.key === "Home" ? "changes" : e.key === "End" ? "signins" : tab === "changes" ? "signins" : "changes";
    go(next);
    window.setTimeout(() => document.getElementById(`tab-${next}`)?.focus(), 0);
  };
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Activity</h1>
        <p className="mt-1 text-sm text-muted">What admins and uploaders have changed, and who has signed in. Kept for a year.</p>
      </div>
      <div className="flex gap-2" role="tablist" aria-label="Activity" onKeyDown={keys}>
        <button role="tab" id="tab-changes" aria-selected={tab === "changes"} aria-controls="activity-panel" tabIndex={tab === "changes" ? 0 : -1} className={t(tab === "changes")} onClick={() => go("changes")}>Changes</button>
        <button role="tab" id="tab-signins" aria-selected={tab === "signins"} aria-controls="activity-panel" tabIndex={tab === "signins" ? 0 : -1} className={t(tab === "signins")} onClick={() => go("signins")}>Sign-ins</button>
      </div>
      <div role="tabpanel" id="activity-panel" aria-labelledby={`tab-${tab}`} className="space-y-5">
        {tab === "changes" ? <Changes /> : <SignIns />}
      </div>
    </div>
  );
}
