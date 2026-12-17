import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { RowsSkeleton } from "../components/Skeleton";
import { confirmThen } from "../lib/dialog";
import { useState } from "react";
import { api } from "../lib/api";
import { ago, deviceLabel, placeLabel } from "../lib/device";

interface Ev { kind: "signin" | "failed"; thisDevice: boolean; userAgent: string | null; country: string | null; city: string | null; at: number }
interface Sess { id: string; current: boolean; name: string | null; userAgent: string | null; country: string | null; city: string | null; createdAt: number; lastSeenAt: number }

const STALE_DAYS = 30; // a sign-in nobody has used for this long is worth a second look
const PHONE = "M7 2h10a1 1 0 011 1v18a1 1 0 01-1 1H7a1 1 0 01-1-1V3a1 1 0 011-1zM11 18h2";
const COMPUTER = "M3 5h18v11H3zM8 21h8M12 16v5";
const idle = (s: Sess) => Math.floor((Date.now() / 1000 - s.lastSeenAt) / 86400);
const idleText = (days: number) => (days >= 14 ? `${Math.round(days / 7)} weeks` : `${days} days`);

const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 50);

/** Where this account is signed in, with a way to sign any device out. */
export default function Sessions() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["sessions"], queryFn: () => api<{ sessions: Sess[] }>("/api/auth/sessions") });
  const act = useQuery({ queryKey: ["activity"], queryFn: () => api<{ events: Ev[] }>("/api/auth/activity"), retry: false });
  const [allEvents, setAllEvents] = useState(false);
  const [ok, setOk] = useState("");
  const [err, setErr] = useState("");
  const [renameErr, setRenameErr] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["sessions"] });
  const one = useMutation({
    mutationFn: (id: string) => api(`/api/auth/sessions/${id}`, { method: "DELETE" }),
    onMutate: () => { setOk(""); setErr(""); },
    onSuccess: () => { setOk("Signed that device out."); refresh(); focusSoon("sessions-msg"); },
    onError: (e: any) => { setErr(e.message); focusSoon("sessions-msg-err"); },
  });
  const others = useMutation({
    mutationFn: () => api<{ signedOut: number }>("/api/auth/sessions/revoke-others", { method: "POST" }),
    onMutate: () => { setOk(""); setErr(""); },
    onSuccess: (r) => { setOk(`Signed out ${r.signedOut} other device${r.signedOut === 1 ? "" : "s"}.`); refresh(); focusSoon("sessions-msg"); },
    onError: (e: any) => { setErr(e.message); focusSoon("sessions-msg-err"); },
  });
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const stopEditing = (id: string) => { setEditing(null); setRenameErr(""); focusSoon(`rename-${id}`); };
  const rename = useMutation({
    mutationFn: (v: { id: string; name: string }) => api(`/api/auth/sessions/${v.id}`, { method: "PATCH", json: { name: v.name } }),
    onMutate: () => { setOk(""); setErr(""); setRenameErr(""); },
    onSuccess: (_r, v) => { setOk("Name saved."); stopEditing(v.id); refresh(); },
    onError: (e: any) => setRenameErr(e.message),
  });
  // This device first, then the rest by when they were last used.
  const list = [...(q.data?.sessions ?? [])].sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt - a.lastSeenAt);
  const others_ = list.filter((s) => !s.current);
  const stale = others_.filter((s) => idle(s) >= STALE_DAYS);
  const nameOf = (s: Sess) => s.name || deviceLabel(s.userAgent);

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div>
        <Link to="/settings" className="tap mb-3 inline-block text-sm text-link hover:underline">← Settings</Link>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Devices &amp; sign-ins</h1>
        <p className="mt-1 text-sm text-muted">Everywhere your account is signed in. If you don’t recognise one, sign it out and <Link to="/change-password" className="text-link hover:underline">change your password</Link>. The place is a rough guess from the network, not an exact address.</p>
      </div>
      {q.data && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">{list.length} device{list.length === 1 ? "" : "s"} signed in{stale.length > 0 && <>, <strong className="text-ink">{stale.length} not used for over a month</strong></>}.</p>
          {others_.length >= 2 && (
            <button className="btn-ghost !border-red-500/40 text-sm !text-red-700 dark:!text-red-400" disabled={others.isPending}
              onClick={() => confirmThen("Sign out every other device? This one stays signed in. The others will need your password to sign in again.", () => others.mutate(), { confirmLabel: "Sign out all", danger: true })}>{others.isPending ? "Signing out…" : "Sign out all other devices"}</button>
          )}
        </div>
      )}
      <p id="sessions-msg" tabIndex={-1} role="status" className={ok ? "rounded-lg bg-green-500/10 p-3 text-sm text-green-800 outline-none dark:text-green-300" : "sr-only"}>{ok}</p>
      {err && <p id="sessions-msg-err" tabIndex={-1} role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-800 outline-none dark:text-red-300">{err}</p>}
      {q.isLoading && <RowsSkeleton cover={false} />}
      {q.isError && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load your devices. Check your connection. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>}
      <ul className="space-y-3" aria-label="Signed-in devices">
        {list.map((s) => (
          <li key={s.id} className="card flex flex-wrap items-start justify-between gap-3 p-4">
            <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-sunken text-muted" aria-hidden>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={/iPhone|iPad|iPod|Android/.test(s.userAgent ?? "") ? PHONE : COMPUTER} /></svg>
            </span>
            <div className="min-w-0 flex-1">
              {editing === s.id ? (
                <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); rename.mutate({ id: s.id, name: draft }); }}>
                  <input autoFocus className="input min-w-0 flex-1 !py-1.5" maxLength={40} value={draft} placeholder={deviceLabel(s.userAgent)} aria-label={`New name for ${nameOf(s)}`}
                         onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Escape" && stopEditing(s.id)} />
                  <button className="btn !py-1.5 text-sm" disabled={rename.isPending}>{rename.isPending ? "Saving…" : "Save"}</button>
                  <button type="button" className="btn-ghost !py-1.5 text-sm" onClick={() => stopEditing(s.id)}>Cancel</button>
                  {renameErr && <p role="alert" className="basis-full text-sm text-red-700 dark:text-red-400">{renameErr}</p>}
                </form>
              ) : (
                <div className="flex flex-wrap items-center gap-x-2">
                  <span className="font-medium">{nameOf(s)}</span>
                  {s.current && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">This device</span>}
                  <button id={`rename-${s.id}`} className="tap rounded px-1 text-sm text-link hover:underline" aria-label={`Rename ${nameOf(s)}`} onClick={() => { setDraft(s.name ?? ""); setRenameErr(""); setEditing(s.id); }}>Rename</button>
                </div>
              )}
              {s.name && editing !== s.id && <div className="text-xs text-muted">{deviceLabel(s.userAgent)}</div>}
              <div className="mt-0.5 text-sm text-muted">{placeLabel(s.country, s.city)}</div>
              <div className="mt-0.5 text-xs text-muted">Signed in {ago(s.createdAt)} · {s.current ? "active now" : `active ${ago(s.lastSeenAt)}`}</div>
              {!s.current && idle(s) >= STALE_DAYS && <div className="mt-1.5 text-sm font-medium text-amber-700 dark:text-amber-400">Not used for {idleText(idle(s))}. If you don’t use this device any more, sign it out.</div>}
            </div>
            {!s.current && <button className="btn-ghost shrink-0 !py-2 text-sm sm:!py-1" disabled={one.isPending} aria-label={`Sign out ${nameOf(s)}, ${placeLabel(s.country, s.city)}`}
              onClick={() => confirmThen(`Sign out ${nameOf(s)} (${placeLabel(s.country, s.city)}, active ${ago(s.lastSeenAt)})? It will need your password to sign in again.`, () => one.mutate(s.id), { confirmLabel: "Sign out", danger: true })}>Sign out</button>}
          </li>
        ))}
      </ul>
      <section aria-labelledby="activity-h" className="pt-2">
        <h2 id="activity-h" className="border-b border-line pb-2 font-serif text-lg font-bold">Recent security activity</h2>
        <p className="mt-2 text-sm text-muted">Sign-ins and wrong-password attempts on your account, for the last 90 days.</p>
        {act.isLoading && <p className="mt-3 text-sm text-muted">Loading…</p>}
        {act.isError && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">Couldn’t load this. <button className="ml-2 underline" onClick={() => void act.refetch()}>Try again</button></p>}
        {act.data && act.data.events.length === 0 && <p className="card mt-3 px-4 py-6 text-center text-sm text-muted">Nothing to report. No sign-ins or wrong-password attempts are recorded.</p>}
        {act.data && act.data.events.length > 0 && (() => {
          const events = act.data.events;
          const week = Date.now() / 1000 - 7 * 86400;
          const failedWeek = events.filter((e) => e.kind === "failed" && e.at >= week).length;
          const shown = allEvents ? events : events.slice(0, 6);
          return (
            <>
              {failedWeek > 0 && <p className="mt-3 rounded-lg bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200"><strong>{failedWeek} wrong-password attempt{failedWeek === 1 ? "" : "s"}</strong> in the last 7 days. If that wasn’t you, <Link to="/change-password" className="underline">change your password</Link>.</p>}
              <ul className="card mt-3 divide-y divide-line overflow-hidden">
                {shown.map((e, i) => (
                  <li key={i} className="flex items-start gap-3 px-4 py-3">
                    <span aria-hidden className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${e.kind === "failed" ? "bg-amber-500/20 text-amber-800 dark:text-amber-300" : "bg-accent/15 text-accent"}`}>{e.kind === "failed" ? "!" : "✓"}</span>
                    <div className="min-w-0 flex-1 text-sm">
                      <div className="font-medium">{e.kind === "failed" ? "Wrong password attempt" : "Signed in"}{e.thisDevice && <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">This device</span>}</div>
                      <div className="text-muted">{deviceLabel(e.userAgent)} · {placeLabel(e.country, e.city)}</div>
                    </div>
                    <time className="shrink-0 text-xs text-muted" dateTime={new Date(e.at * 1000).toISOString()}>{ago(e.at)}</time>
                  </li>
                ))}
              </ul>
              {events.length > 6 && <button className="btn-ghost mt-3 w-full" aria-expanded={allEvents} onClick={() => setAllEvents(!allEvents)}>{allEvents ? "Show fewer" : `Show all ${events.length}`}</button>}
            </>
          );
        })()}
      </section>
    </div>
  );
}
