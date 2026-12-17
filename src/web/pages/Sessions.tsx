import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { RowsSkeleton } from "../components/Skeleton";
import { confirmThen } from "../lib/dialog";
import { useState } from "react";
import { api } from "../lib/api";
import { ago, deviceLabel, placeLabel } from "../lib/device";

interface Sess { id: string; current: boolean; name: string | null; userAgent: string | null; country: string | null; city: string | null; createdAt: number; lastSeenAt: number }

const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 50);

/** Where this account is signed in, with a way to sign any device out. */
export default function Sessions() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["sessions"], queryFn: () => api<{ sessions: Sess[] }>("/api/auth/sessions") });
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
  const list = q.data?.sessions ?? [];
  const many = list.some((s) => !s.current);
  const nameOf = (s: Sess) => s.name || deviceLabel(s.userAgent);

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div>
        <Link to="/settings" className="tap mb-3 inline-block text-sm text-link hover:underline">← Settings</Link>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Devices &amp; sign-ins</h1>
        <p className="mt-1 text-sm text-muted">Everywhere your account is signed in. If you don’t recognise one, sign it out and <Link to="/change-password" className="text-link hover:underline">change your password</Link>. The place is a rough guess from the network, not an exact address.</p>
      </div>
      <p id="sessions-msg" tabIndex={-1} role="status" className={ok ? "rounded-lg bg-green-500/10 p-3 text-sm text-green-800 outline-none dark:text-green-300" : "sr-only"}>{ok}</p>
      {err && <p id="sessions-msg-err" tabIndex={-1} role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-800 outline-none dark:text-red-300">{err}</p>}
      {q.isLoading && <RowsSkeleton cover={false} />}
      {q.isError && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load your devices. Check your connection. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>}
      <ul className="space-y-3">
        {list.map((s) => (
          <li key={s.id} className="card flex flex-wrap items-start justify-between gap-3 p-4">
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
              <div className="mt-0.5 text-xs text-muted">Signed in {ago(s.createdAt)} · active {ago(s.lastSeenAt)}</div>
            </div>
            {!s.current && <button className="btn-ghost shrink-0 !py-2 text-sm sm:!py-1" disabled={one.isPending} aria-label={`Sign out ${nameOf(s)}, ${placeLabel(s.country, s.city)}`}
              onClick={() => confirmThen(`Sign out ${nameOf(s)} (${placeLabel(s.country, s.city)}, active ${ago(s.lastSeenAt)})? It will need your password to sign in again.`, () => one.mutate(s.id), { confirmLabel: "Sign out", danger: true })}>Sign out</button>}
          </li>
        ))}
      </ul>
      {many && <button className="btn-ghost w-full !border-red-500/40 !text-red-700 dark:!text-red-400 sm:w-auto" disabled={others.isPending}
        onClick={() => confirmThen("Sign out every other device? This one stays signed in. The others will need your password to sign in again.", () => others.mutate(), { confirmLabel: "Sign out all", danger: true })}>{others.isPending ? "Signing out…" : "Sign out all other devices"}</button>}
    </div>
  );
}
