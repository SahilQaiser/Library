import { useState } from "react";
import { RowsSkeleton } from "../components/Skeleton";
import { Link } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { deviceLabel, placeLabel } from "../lib/device";

interface Entry { id: string; at: number; actorId: string | null; actor: string; action: string; targetType: string | null; targetId: string | null; target: string | null; detail: string | null }
interface Page { entries: Entry[]; next: string | null; people: { id: string; name: string }[] }
interface SignIn { id: string; kind: "signin" | "failed"; userAgent: string | null; country: string | null; city: string | null; at: number; who: string; email: string }
interface SignInPage { entries: SignIn[]; next: string | null }

const VERB: Record<string, string> = {
  "book.upload": "uploaded", "book.edit": "edited", "book.delete": "deleted", "book.cover": "changed the cover of", "book.bulk_edit": "edited", "book.approve": "approved", "book.recommend": "changed the recommendation of", "book.access": "changed who can see",
  "book.categories": "set the categories of", "book.bulk_categories": "changed categories on",
  "user.create": "created the user", "user.invite": "made an invite link for", "user.join": "joined with an invite link:", "user.update": "updated the user", "user.reset_password": "reset the password of",
  "category.create": "created the category", "category.rename": "renamed a category to", "category.delete": "deleted the category", "category.merge": "merged categories into",
  "bundle.create": "created the bundle", "bundle.edit": "edited the bundle", "bundle.delete": "deleted the bundle",
  "bundle.volumes": "changed the volumes of", "bundle.access": "changed who can see the bundle", "bundle.apply_visibility": "applied visibility to every volume of",
  "request.update": "answered the request for", "storage.purge": "cleared",
};
const NOUN: Record<string, string> = { book: "book", bundle: "bundle", user: "", category: "", request: "", books: "", storage: "" };
const GROUPS = [["", "Everything"], ["book", "Books"], ["user", "Users"], ["category", "Categories"], ["bundle", "Bundles"], ["request", "Requests"], ["storage", "Storage"]] as const;

const dayHeading = (sec: number) => {
  const d = new Date(sec * 1000), t = new Date();
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, t)) return "Today";
  const y = new Date(t); y.setDate(y.getDate() - 1);
  return same(d, y) ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === t.getFullYear() ? undefined : "numeric" });
};
const clock = (sec: number) => new Date(sec * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

function Grouped<T extends { id: string; at: number }>({ rows, render }: { rows: T[]; render: (r: T) => React.ReactNode }) {
  let last = "";
  return (
    <div className="card overflow-hidden">
      {rows.map((r) => {
        const h = dayHeading(r.at); const head = h !== last; last = h;
        return (
          <div key={r.id}>
            {head && <div className="border-b border-line bg-sunken px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{h}</div>}
            <div className="flex gap-3 border-b border-line px-4 py-3 text-sm last:border-0"><span className="w-12 shrink-0 tabular-nums text-muted">{clock(r.at)}</span><div className="min-w-0 flex-1">{render(r)}</div></div>
          </div>
        );
      })}
    </div>
  );
}

function Changes() {
  const [group, setGroup] = useState("");
  const [actor, setActor] = useState("");
  const q = useInfiniteQuery({
    queryKey: ["activity", group, actor], initialPageParam: "",
    queryFn: ({ pageParam }) => api<Page>(`/api/admin/activity?group=${group}&actor=${encodeURIComponent(actor)}&before=${encodeURIComponent(pageParam)}`),
    getNextPageParam: (p) => p.next ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.entries) ?? [];
  const people = q.data?.pages[0]?.people ?? [];
  const target = (e: Entry) => {
    if (!e.target) return null;
    const label = ["book", "bundle", "request"].includes(e.targetType ?? "") ? `“${e.target}”` : e.target;
    const to = e.action === "book.delete" || e.action === "bundle.delete" || !e.targetId ? null
      : e.targetType === "book" ? `/book/${e.targetId}` : e.targetType === "bundle" ? `/bundle/${e.targetId}` : null;
    return to ? <Link to={to} className="font-medium text-link hover:underline">{label}</Link> : <strong className="font-medium">{label}</strong>;
  };
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <select className="input !w-auto !py-1.5 text-sm" value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Kind of change">
          {GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select className="input !w-auto !py-1.5 text-sm" value={actor} onChange={(e) => setActor(e.target.value)} aria-label="Who">
          <option value="">Everyone</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      {q.isLoading ? <RowsSkeleton cover={false} /> : q.isError ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load the activity.</p>
        : rows.length === 0 ? <div className="card px-6 py-12 text-center text-muted">Nothing recorded yet. Changes made from now on will show up here.</div>
        : <Grouped rows={rows} render={(e) => (
            <p>
              <strong>{e.actor}</strong> {VERB[e.action] ?? e.action}{NOUN[e.targetType ?? ""] ? ` ${NOUN[e.targetType!]}` : ""} {target(e)}
              {e.detail && <span className="text-muted"> · {e.detail}</span>}
            </p>
          )} />}
      {q.hasNextPage && <button className="btn-ghost w-full sm:w-auto" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{q.isFetchingNextPage ? "Loading…" : "Show older"}</button>}
    </>
  );
}

function SignIns() {
  const q = useInfiniteQuery({
    queryKey: ["signins"], initialPageParam: "",
    queryFn: ({ pageParam }) => api<SignInPage>(`/api/admin/signins?before=${encodeURIComponent(pageParam)}`),
    getNextPageParam: (p) => p.next ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.entries) ?? [];
  return (
    <>
      {q.isLoading ? <RowsSkeleton cover={false} /> : q.isError ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load sign-ins.</p>
        : rows.length === 0 ? <div className="card px-6 py-12 text-center text-muted">No sign-ins recorded yet.</div>
        : <Grouped rows={rows} render={(s) => (
            <p>
              <strong>{s.who}</strong> {s.kind === "signin" ? "signed in" : <span className="text-red-700 dark:text-red-400">had a wrong-password attempt</span>}
              <span className="text-muted"> · {deviceLabel(s.userAgent)} · {placeLabel(s.country, s.city)}</span>
            </p>
          )} />}
      {q.hasNextPage && <button className="btn-ghost w-full sm:w-auto" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{q.isFetchingNextPage ? "Loading…" : "Show older"}</button>}
    </>
  );
}

export default function Activity() {
  const [tab, setTab] = useState<"changes" | "signins">("changes");
  const t = (on: boolean) => `rounded-full border px-4 py-1.5 text-sm ${on ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`;
  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Activity</h1>
        <p className="mt-1 text-sm text-muted">What admins and uploaders have changed, and who has signed in. Kept for a year.</p>
      </div>
      <div className="flex gap-2" role="tablist">
        <button role="tab" aria-selected={tab === "changes"} className={t(tab === "changes")} onClick={() => setTab("changes")}>Changes</button>
        <button role="tab" aria-selected={tab === "signins"} className={t(tab === "signins")} onClick={() => setTab("signins")}>Sign-ins</button>
      </div>
      {tab === "changes" ? <Changes /> : <SignIns />}
    </div>
  );
}
