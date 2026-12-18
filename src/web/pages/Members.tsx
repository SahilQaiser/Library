import { useState } from "react";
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
interface Fb { id: string; question: string; answer: string; at: number; who: string }
interface Data { members: M[]; feedback: Fb[] }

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
            <h2 id="fb-h" className="border-b border-line pb-2 font-serif text-lg font-bold">What members said</h2>
            <p className="mt-2 text-sm text-muted">Answers to “What would make you read here more?”, which members see once on their Home page and can skip.</p>
            {d.feedback.length === 0 ? <p className="card mt-3 px-4 py-6 text-center text-sm text-muted">No answers yet.</p> : (
              <ul className="mt-3 space-y-3">
                {d.feedback.map((f) => (
                  <li key={f.id} className="card p-4">
                    <p dir="auto" className="whitespace-pre-line">{f.answer}</p>
                    <p className="mt-2 text-xs text-muted">{f.who} · {ago(f.at)}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
