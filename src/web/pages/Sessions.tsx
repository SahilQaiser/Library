import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RowsSkeleton } from "../components/Skeleton";
import { confirmThen } from "../lib/dialog";
import { useState } from "react";
import { api } from "../lib/api";
import { ago, deviceLabel, placeLabel } from "../lib/device";

interface Sess { id: string; current: boolean; name: string | null; userAgent: string | null; country: string | null; city: string | null; createdAt: number; lastSeenAt: number }

/** Where this account is signed in, with a way to sign any device out. */
export default function Sessions() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["sessions"], queryFn: () => api<{ sessions: Sess[] }>("/api/auth/sessions") });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["sessions"] });
  const one = useMutation({
    mutationFn: (id: string) => api(`/api/auth/sessions/${id}`, { method: "DELETE" }),
    onSuccess: () => { setMsg({ ok: true, text: "Signed that device out." }); refresh(); },
    onError: (e: any) => setMsg({ ok: false, text: e.message }),
  });
  const others = useMutation({
    mutationFn: () => api<{ signedOut: number }>("/api/auth/sessions/revoke-others", { method: "POST" }),
    onSuccess: (r) => { setMsg({ ok: true, text: `Signed out ${r.signedOut} other device${r.signedOut === 1 ? "" : "s"}.` }); refresh(); },
    onError: (e: any) => setMsg({ ok: false, text: e.message }),
  });
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const rename = useMutation({
    mutationFn: (v: { id: string; name: string }) => api(`/api/auth/sessions/${v.id}`, { method: "PATCH", json: { name: v.name } }),
    onSuccess: () => { setEditing(null); refresh(); },
    onError: (e: any) => setMsg({ ok: false, text: e.message }),
  });
  const list = q.data?.sessions ?? [];
  const many = list.some((s) => !s.current);

  return (
    <div className="max-w-xl space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Devices &amp; sign-ins</h1>
        <p className="mt-1 text-sm text-muted">Everywhere your account is signed in. If you don’t recognise one, sign it out and change your password. The place is a rough guess from the network, not an exact address.</p>
      </div>
      {msg && <p role="status" className={`rounded-lg p-3 text-sm ${msg.ok ? "bg-green-500/10 text-green-800 dark:text-green-300" : "bg-red-500/10 text-red-800 dark:text-red-300"}`}>{msg.text}</p>}
      {q.isLoading && <RowsSkeleton cover={false} />}
      {q.isError && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load your devices. Check your connection.</p>}
      <ul className="space-y-3">
        {list.map((s) => (
          <li key={s.id} className="card flex items-start justify-between gap-3 p-4">
            <div className="min-w-0">
              {editing === s.id ? (
                <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); rename.mutate({ id: s.id, name: draft }); }}>
                  <input autoFocus className="input !py-1.5" maxLength={40} value={draft} placeholder={deviceLabel(s.userAgent)} aria-label="Device name"
                         onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setEditing(null)} />
                  <button className="btn !py-1.5 text-sm" disabled={rename.isPending}>Save</button>
                  <button type="button" className="btn-ghost !py-1.5 text-sm" onClick={() => setEditing(null)}>Cancel</button>
                </form>
              ) : (
              <div className="font-medium">{s.name || deviceLabel(s.userAgent)}{s.current && <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">This device</span>}
                <button className="ml-2 text-xs font-normal text-accent hover:underline" onClick={() => { setDraft(s.name ?? ""); setEditing(s.id); }}>Rename</button></div>
              )}
              {s.name && editing !== s.id && <div className="text-xs text-muted">{deviceLabel(s.userAgent)}</div>}
              <div className="mt-0.5 text-sm text-muted">{placeLabel(s.country, s.city)}</div>
              <div className="mt-0.5 text-xs text-muted">Signed in {ago(s.createdAt)} · active {ago(s.lastSeenAt)}</div>
            </div>
            {!s.current && <button className="btn-ghost shrink-0 !py-2 text-sm sm:!py-1" disabled={one.isPending}
              onClick={() => confirmThen(`Sign out ${s.name || deviceLabel(s.userAgent)}?`, () => one.mutate(s.id), { confirmLabel: "Sign out", danger: true })}>Sign out</button>}
          </li>
        ))}
      </ul>
      {many && <button className="btn-ghost w-full !border-red-500/40 !text-red-700 dark:!text-red-400 sm:w-auto" disabled={others.isPending}
        onClick={() => confirmThen("Sign out every other device? This one stays signed in.", () => others.mutate(), { confirmLabel: "Sign out all", danger: true })}>Sign out all other devices</button>}
    </div>
  );
}
