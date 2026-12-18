import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { confirmThen } from "../lib/dialog";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { ago } from "../lib/device";
import { RowsSkeleton } from "../components/Skeleton";

interface M {
  id: string; name: string | null; email: string; role: "admin" | "member"; disabled: boolean; joinedAt: number; lastActive: number | null;
  seconds7: number; seconds30: number; secondsTotal: number; readDays30: number; started: number; finished: number; pdfs: number; devices: number; phones: number;
  highlights: number; notes: number; journal: number; bookmarks: number; lists: number; ratings: number; requests: number; uploads: number; goals: number; smart: number;
}
type FbStatus = "new" | "planned" | "done" | "archived";
interface Fb { id: string; question: string; answer: string; at: number; who: string; status: FbStatus; note: string | null }
const FB_LABEL: Record<FbStatus, string> = { new: "New", planned: "Planned", done: "Done", archived: "Archived" };
interface Week { start: string; seconds: number; readers: number; finished: number; joined: number }
interface Data { members: M[]; feedback: Fb[]; trend: Week[] }

const hours = (s: number) => (s <= 0 ? "0" : s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${(s / 3600).toFixed(s >= 36000 ? 0 : 1)} h`);
const who = (m: M) => m.name || m.email;
const WEEK = 7 * 86400, MONTH = 30 * 86400;
const nowSec = () => Math.floor(Date.now() / 1000);
const within = (m: M, secs: number) => m.lastActive !== null && nowSec() - m.lastActive < secs;
const FEATURES: { label: string; test: (m: M) => boolean }[] = [
  { label: "Highlights", test: (m) => m.highlights > 0 }, { label: "Notes on highlights", test: (m) => m.notes > 0 }, { label: "Bookmarks", test: (m) => m.bookmarks > 0 },
  { label: "Reading journal", test: (m) => m.journal > 0 }, { label: "Lists", test: (m) => m.lists > 0 }, { label: "Ratings", test: (m) => m.ratings > 0 },
  { label: "A reading goal", test: (m) => m.goals > 0 }, { label: "Smart collections", test: (m) => m.smart > 0 }, { label: "Book requests", test: (m) => m.requests > 0 }, { label: "Uploads", test: (m) => m.uploads > 0 },
];
const featureCount = (m: M) => FEATURES.filter((f) => f.test(m)).length;

/** Where a person is on the way from "has an account" to "reads here regularly". */
function stage(m: M): { label: string; tone: "good" | "warn" | "plain" } {
  if (m.disabled) return { label: "Disabled", tone: "plain" };
  if (m.started === 0 && m.secondsTotal < 60) return { label: m.lastActive ? "Hasn't opened a book yet" : "Never signed in", tone: "warn" };
  if (!within(m, 2 * WEEK) && m.secondsTotal > 0) return { label: "Quiet for a while", tone: "warn" };
  if (m.finished > 0 && within(m, WEEK)) return { label: "Reading regularly", tone: "good" };
  if (m.finished > 0) return { label: "Has finished a book", tone: "plain" };
  return { label: "Getting started", tone: "plain" };
}

/** One measure, week by week: twelve bars, the latest on the right, with the same numbers as text underneath for screen readers. */
function Trend({ title, weeks, pick, show, note }: { title: string; weeks: Week[]; pick: (w: Week) => number; show: (n: number) => string; note?: string }) {
  const vals = weeks.map(pick);
  const max = Math.max(...vals, 1);
  const cur = vals[vals.length - 1] ?? 0, prev = vals[vals.length - 2] ?? 0;
  const dayName = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const change = cur === prev ? "same as the week before" : `${cur > prev ? "up" : "down"} from ${show(prev)} the week before`;
  return (
    <li className="card p-4">
      <div className="flex items-baseline justify-between gap-3"><h3 className="text-sm font-bold">{title}</h3><span className="text-xs text-muted">last 12 weeks</span></div>
      <p className="mt-1"><strong className="font-serif text-2xl tabular-nums">{show(cur)}</strong> <span className="text-sm text-muted">this week, {change}</span></p>
      <div className="mt-3 flex h-16 items-end gap-1" aria-hidden>
        {vals.map((v, i) => <div key={i} className="flex h-full min-w-0 flex-1 items-end" title={`Week from ${dayName(weeks[i]!.start)}: ${show(v)}`}><div className={`w-full rounded-t-[2px] ${i === vals.length - 1 ? "bg-accent" : "bg-accent/55"}`} style={{ height: `${v ? Math.max(5, (v / max) * 100) : 0}%` }} /></div>)}
      </div>
      <div aria-hidden className="mt-1 flex justify-between text-xs text-muted"><span>{dayName(weeks[0]?.start ?? "")}</span><span>now</span></div>
      {note && <p className="mt-1 text-xs text-muted">{note}</p>}
      <ul className="sr-only">{weeks.map((w, i) => <li key={w.start}>Week from {dayName(w.start)}: {show(vals[i]!)}</li>)}</ul>
    </li>
  );
}

/** The answers members sent: sort them, add a private note, archive or delete. */
function Feedback({ items }: { items: Fb[] }) {
  const qc = useQueryClient();
  const [view, setView] = useState<"open" | FbStatus | "all">("open");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["members"] });
  const patch = useMutation({
    mutationFn: (v: { id: string; status?: FbStatus; note?: string; done: string }) => api(`/api/admin/feedback/${v.id}`, { method: "PATCH", json: { status: v.status, note: v.note } }),
    onMutate: () => { setMsg(""); setErr(""); },
    onSuccess: (_r, v) => { setMsg(v.done); setEditing(null); refresh(); },
    onError: (e: Error) => setErr(e.message),
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`/api/admin/feedback/${id}`, { method: "DELETE" }),
    onMutate: () => { setMsg(""); setErr(""); },
    onSuccess: () => { setMsg("Deleted the answer."); refresh(); },
    onError: (e: Error) => setErr(e.message),
  });
  const count = (f: (x: Fb) => boolean) => items.filter(f).length;
  const VIEWS: { id: typeof view; label: string; test: (x: Fb) => boolean }[] = [
    { id: "open", label: "To look at", test: (x) => x.status === "new" || x.status === "planned" },
    { id: "done", label: "Done", test: (x) => x.status === "done" },
    { id: "archived", label: "Archived", test: (x) => x.status === "archived" },
    { id: "all", label: "All", test: () => true },
  ];
  const shown = items.filter(VIEWS.find((v) => v.id === view)!.test);
  const busy = patch.isPending || del.isPending;
  const act = "tap rounded px-2 text-sm text-link hover:underline disabled:opacity-50";
  return (
    <>
      <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Show answers">
        {VIEWS.map((v) => (
          <button key={v.id} aria-pressed={view === v.id} onClick={() => setView(v.id)} className={`tap rounded-full border px-3 py-1 text-sm ${view === v.id ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>{v.label} <span className="tabular-nums opacity-75">{count(v.test)}</span></button>
        ))}
      </div>
      <p role="status" className={msg ? "mt-3 rounded-lg bg-green-500/10 p-3 text-sm text-green-800 dark:text-green-300" : "sr-only"}>{msg}</p>
      {err && <p role="alert" className="mt-3 rounded-lg bg-red-500/10 p-3 text-sm text-red-800 dark:text-red-300">{err}</p>}
      {shown.length === 0 ? <p className="card mt-3 px-4 py-6 text-center text-sm text-muted">{items.length === 0 ? "No answers yet." : view === "open" ? "Nothing waiting. Everything has been dealt with." : "Nothing here."}</p> : (
        <ul className="mt-3 space-y-3">
          {shown.map((f) => (
            <li key={f.id} className="card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span>{f.who} · {ago(f.at)}</span>
                <span className={`rounded-full px-2.5 py-0.5 font-medium ${f.status === "new" ? "bg-accent/15 text-accent" : f.status === "planned" ? "bg-amber-500/15 text-amber-800 dark:text-amber-300" : f.status === "done" ? "bg-green-500/15 text-green-800 dark:text-green-300" : "bg-sunken"}`}>{FB_LABEL[f.status]}</span>
              </div>
              <p dir="auto" className="mt-2 whitespace-pre-line">{f.answer}</p>
              {editing === f.id ? (
                <form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); patch.mutate({ id: f.id, note: draft, done: "Note saved." }); }}>
                  <textarea className="input min-h-16" maxLength={500} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Private note, only admins see it" autoFocus />
                  <div className="flex gap-2"><button className="btn !py-1.5" disabled={busy}>Save note</button><button type="button" className="btn-ghost !py-1.5" onClick={() => setEditing(null)}>Cancel</button></div>
                </form>
              ) : f.note ? <p dir="auto" className="mt-2 rounded-md bg-sunken p-2 text-sm text-muted"><strong className="font-medium text-ink">Note:</strong> {f.note}</p> : null}
              <div className="-mx-2 mt-2 flex flex-wrap items-center gap-x-1">
                {f.status !== "planned" && f.status !== "done" && <button className={act} disabled={busy} aria-label={`Mark the answer from ${f.who} as planned`} onClick={() => patch.mutate({ id: f.id, status: "planned", done: "Marked as planned." })}>Planned</button>}
                {f.status !== "done" && <button className={act} disabled={busy} aria-label={`Mark the answer from ${f.who} as done`} onClick={() => patch.mutate({ id: f.id, status: "done", done: "Marked as done." })}>Done</button>}
                {f.status !== "archived" ? <button className={act} disabled={busy} aria-label={`Archive the answer from ${f.who}`} onClick={() => patch.mutate({ id: f.id, status: "archived", done: "Archived." })}>Archive</button>
                  : <button className={act} disabled={busy} aria-label={`Bring back the answer from ${f.who}`} onClick={() => patch.mutate({ id: f.id, status: "new", done: "Brought back to “To look at”." })}>Restore</button>}
                <button className={act} disabled={busy} aria-label={`${f.note ? "Edit" : "Add"} a note on the answer from ${f.who}`} onClick={() => { setDraft(f.note ?? ""); setEditing(f.id); }}>{f.note ? "Edit note" : "Add note"}</button>
                <button className="tap rounded px-2 text-sm text-red-700 hover:underline disabled:opacity-50 dark:text-red-400" disabled={busy} aria-label={`Delete the answer from ${f.who}`}
                  onClick={() => confirmThen(`Delete this answer from ${f.who}? It is gone for good. Archive it instead to keep it out of the way.`, () => del.mutate(f.id), { confirmLabel: "Delete", danger: true })}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** How people use the app, as counts. The content of highlights, notes and journals is never shown here. */
export default function Members() {
  const q = useQuery({ queryKey: ["members"], queryFn: () => api<Data>("/api/admin/members"), refetchOnWindowFocus: false });
  const [sort, setSort] = useState<"active" | "time" | "joined">("active");
  const d = q.data;
  const all = d?.members ?? [];
  const live = all.filter((m) => !m.disabled);
  const N = live.length;

  const steps: { label: string; test: (m: M) => boolean }[] = [
    { label: "Have an account", test: () => true },
    { label: "Have signed in", test: (m) => m.lastActive !== null },
    { label: "Opened a book", test: (m) => m.started > 0 || m.secondsTotal >= 60 },
    { label: "Read for 10 minutes or more", test: (m) => m.secondsTotal >= 600 },
    { label: "Finished a book", test: (m) => m.finished > 0 },
    { label: "Active in the last 7 days", test: (m) => within(m, WEEK) },
  ];
  const sorted = [...all].sort((a, b) => sort === "time" ? b.seconds30 - a.seconds30 : sort === "joined" ? b.joinedAt - a.joinedAt : (b.lastActive ?? 0) - (a.lastActive ?? 0));
  const pct = (n: number) => (N ? Math.round((n / N) * 100) : 0);
  const tile = (label: string, value: string, note?: string) => <div className="card p-4"><div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div><div className="mt-1 font-serif text-2xl font-bold tabular-nums">{value}</div>{note && <div className="mt-0.5 text-xs text-muted">{note}</div>}</div>;

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0">
          <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Members</h1>
          <p className="mt-1 text-sm text-muted">How people use the app, as counts. It never shows what anyone highlighted or wrote. Opening this page is recorded in the <Link to="/admin/activity" className="text-link hover:underline">activity log</Link>. To manage accounts, go to <Link to="/admin/users" className="text-link hover:underline">Users</Link>.</p>
        </div>
        <button className="btn-ghost ml-auto !py-1.5 text-sm" onClick={() => void q.refetch()} disabled={q.isFetching}>{q.isFetching ? "Refreshing…" : "Refresh"}</button>
      </div>
      {q.isLoading && <RowsSkeleton cover={false} />}
      {q.isError && !d && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load this: {(q.error as Error)?.message || "check your connection"}. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>}
      {d && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {tile("Members", String(N), all.length > N ? `${all.length - N} disabled` : undefined)}
            {tile("Active this week", String(live.filter((m) => within(m, WEEK)).length), `${pct(live.filter((m) => within(m, WEEK)).length)}% of members`)}
            {tile("Active this month", String(live.filter((m) => within(m, MONTH)).length), `${pct(live.filter((m) => within(m, MONTH)).length)}% of members`)}
            {tile("Reading this week", String(live.filter((m) => m.seconds7 >= 60).length), `${hours(live.reduce((a, m) => a + m.seconds7, 0))} in total`)}
          </div>

          {d.trend.length > 0 && (
            <section aria-labelledby="trend-h">
              <h2 id="trend-h" className="border-b border-line pb-2 font-serif text-lg font-bold">Week by week</h2>
              <p className="mt-2 text-sm text-muted">Group totals for each of the last twelve weeks (a week is seven days ending today). With a small group, one person being away for a week moves these a lot, so look at the direction over several weeks, not one bar.</p>
              <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                <Trend title="Members reading" weeks={d.trend} pick={(w) => w.readers} show={String} note="People who read for at least a minute that week." />
                <Trend title="Time read" weeks={d.trend} pick={(w) => w.seconds} show={hours} />
                <Trend title="Books finished" weeks={d.trend} pick={(w) => w.finished} show={String} />
                <Trend title="New members" weeks={d.trend} pick={(w) => w.joined} show={String} />
              </ul>
            </section>
          )}

          <section aria-labelledby="funnel-h">
            <h2 id="funnel-h" className="border-b border-line pb-2 font-serif text-lg font-bold">From joining to reading regularly</h2>
            <p className="mt-2 text-sm text-muted">Each step is the number of members who got that far. The names under a step are the people who reached the step before it but not this one: the ones a friendly message might help.</p>
            <ol className="mt-3 space-y-3">
              {steps.map((s, i) => {
                const n = live.filter(s.test).length;
                const stuck = i === 0 ? [] : live.filter((m) => steps[i - 1]!.test(m) && !s.test(m));
                return (
                  <li key={s.label} className="card p-4">
                    <div className="flex items-baseline justify-between gap-3"><span className="font-medium">{s.label}</span><span className="tabular-nums"><strong>{n}</strong> <span className="text-sm text-muted">of {N} · {pct(n)}%</span></span></div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-sunken" role="img" aria-label={`${n} of ${N} members`}><div className="h-full rounded-full bg-accent" style={{ width: `${pct(n)}%` }} /></div>
                    {stuck.length > 0 && <p className="mt-2 text-sm text-muted">Stopped before this: {stuck.map(who).join(", ")}</p>}
                  </li>
                );
              })}
            </ol>
          </section>

          <section aria-labelledby="feat-h">
            <h2 id="feat-h" className="border-b border-line pb-2 font-serif text-lg font-bold">Which features people use</h2>
            <p className="mt-2 text-sm text-muted">The number of members who have used each one at least once. A feature almost nobody touches may be hard to find, or not needed.</p>
            <ul className="card mt-3 divide-y divide-line overflow-hidden text-sm">
              {FEATURES.map((f) => { const n = live.filter(f.test).length; return (
                <li key={f.label} className="flex items-center gap-3 px-4 py-2.5">
                  <span className="w-40 shrink-0 sm:w-52">{f.label}</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-sunken" aria-hidden><span className="block h-full rounded-full bg-accent" style={{ width: `${pct(n)}%` }} /></span>
                  <span className="w-16 shrink-0 text-right tabular-nums">{n} <span className="text-muted">of {N}</span></span>
                </li>
              ); })}
            </ul>
          </section>

          <section aria-labelledby="people-h">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
              <h2 id="people-h" className="font-serif text-lg font-bold">Each member</h2>
              <label className="flex items-center gap-2 text-sm text-muted">Order
                <select className="input !w-auto !py-1.5" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
                  <option value="active">Last active</option><option value="time">Most reading this month</option><option value="joined">Newest first</option>
                </select>
              </label>
            </div>
            <ul className="mt-3 space-y-3">
              {sorted.map((m) => {
                const st = stage(m);
                return (
                  <li key={m.id} className="card p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0"><div className="truncate font-medium" dir="auto">{who(m)}{m.role === "admin" && <span className="ml-2 rounded-full bg-sunken px-2 py-0.5 text-xs font-normal text-muted">admin</span>}</div>{m.name && <div className="truncate text-sm text-muted">{m.email}</div>}</div>
                      <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${st.tone === "good" ? "bg-green-500/15 text-green-800 dark:text-green-300" : st.tone === "warn" ? "bg-amber-500/15 text-amber-800 dark:text-amber-300" : "bg-sunken text-muted"}`}>{st.label}</span>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
                      {[
                        ["Last active", m.lastActive ? ago(m.lastActive) : "never"], ["Joined", new Date(m.joinedAt * 1000).toLocaleDateString()],
                        ["Read, last 7 days", hours(m.seconds7)], ["Read, last 30 days", `${hours(m.seconds30)}${m.readDays30 ? ` · ${m.readDays30} day${m.readDays30 === 1 ? "" : "s"}` : ""}`],
                        ["Books started", String(m.started)], ["Books finished", String(m.finished)],
                        ["Devices", m.devices ? `${m.devices}${m.phones ? ` (${m.phones} phone${m.phones === 1 ? "" : "s"})` : ""}` : "none"], ["Features used", `${featureCount(m)} of ${FEATURES.length}`],
                      ].map(([k, v]) => <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="tabular-nums">{v}</dd></div>)}
                    </dl>
                  </li>
                );
              })}
            </ul>
          </section>

          <section aria-labelledby="fb-h">
            <h2 id="fb-h" className="border-b border-line pb-2 font-serif text-lg font-bold">What members said{d.feedback.filter((x) => x.status === "new").length > 0 && <span className="ml-2 rounded-full bg-accent px-2 py-0.5 align-middle font-sans text-xs font-semibold text-on-accent">{d.feedback.filter((x) => x.status === "new").length} new</span>}</h2>
            <p className="mt-2 text-sm text-muted">Answers to “What would make you read here more?”, which members see once on their Home page and can skip.</p>
            <Feedback items={d.feedback} />
          </section>
        </>
      )}
    </div>
  );
}
