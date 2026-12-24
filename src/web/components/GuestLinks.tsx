import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Book } from "../lib/api";
import { askConfirm } from "../lib/dialog";
import { ago, deviceLabel, placeLabel } from "../lib/device";

interface GSession { id: string; userAgent: string | null; country: string | null; city: string | null; createdAt: number; lastSeenAt: number; percent: number; seconds: number }
interface GLink { id: string; bookId: string; bookTitle: string; note: string | null; browse: boolean; maxSessions: number; opens: number; lastOpenedAt: number | null; createdAt: number; expiresAt: number; createdBy: string | null; status: "active" | "expired" | "revoked"; sessions: GSession[] }

const day = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const minutes = (s: number) => (s < 60 ? "under a minute" : `${Math.round(s / 60)} min`);
const STATUS = { active: "bg-green-500/15 text-green-700 dark:text-green-400", expired: "bg-sunken text-muted", revoked: "bg-red-500/15 text-red-700 dark:text-red-400" } as const;

/** Every guest link with who has it open right now, and buttons to end one guest or the whole link. */
function LinkList({ links, showBook, invalidate }: { links: GLink[]; showBook: boolean; invalidate: () => void }) {
  const [err, setErr] = useState("");
  const end = useMutation({ mutationFn: (id: string) => api(`/api/guest/sessions/${id}`, { method: "DELETE" }), onSuccess: () => { setErr(""); invalidate(); }, onError: (e: Error) => setErr(e.message) });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/api/guest/links/${id}`, { method: "DELETE" }), onSuccess: () => { setErr(""); invalidate(); }, onError: (e: Error) => setErr(e.message) });
  const forget = useMutation({ mutationFn: (id: string) => api(`/api/guest/links/${id}/record`, { method: "DELETE" }), onSuccess: () => { setErr(""); invalidate(); }, onError: (e: Error) => setErr(e.message) });
  if (!links.length) return <p className="text-sm text-muted">No guest links yet.</p>;
  return (
    <ul className="space-y-3">
      {links.map((l) => (
        <li key={l.id} className="rounded-lg border border-line p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <span className={`mr-2 rounded-full px-2 py-0.5 text-xs ${STATUS[l.status]}`}>{l.status}</span>
              {showBook && <span className="font-medium">{l.bookTitle}</span>}
              {l.note && <span className="text-muted">{showBook ? " · " : ""}“{l.note}”</span>}
            </div>
            {l.status !== "active" && <button type="button" className="btn-ghost !py-1 text-sm" disabled={forget.isPending} onClick={() => forget.mutate(l.id)}>Remove from list</button>}
            {l.status === "active" && <button type="button" className="btn-ghost !py-1 text-sm" disabled={revoke.isPending}
              onClick={async () => { if (await askConfirm(`Stop this link and sign out ${l.sessions.length ? `the ${l.sessions.length} ${l.sessions.length === 1 ? "guest" : "guests"} reading now` : "any guest"}? What they saved is deleted.`, { confirmLabel: "Revoke link", danger: true })) revoke.mutate(l.id); }}>Revoke link</button>}
          </div>
          <p className="mt-1 text-xs text-muted">Made {day(l.createdAt)}{l.createdBy ? ` by ${l.createdBy}` : ""} · {l.status === "expired" ? "expired" : "expires"} {day(l.expiresAt)} · opened {l.opens} {l.opens === 1 ? "time" : "times"}{l.lastOpenedAt ? `, last ${ago(l.lastOpenedAt)}` : ""} · up to {l.maxSessions} {l.maxSessions === 1 ? "device" : "devices"}{l.browse ? " · may browse the library" : ""}</p>
          {l.sessions.length > 0 && (
            <ul className="mt-2 divide-y divide-line rounded-md bg-sunken/50">
              {l.sessions.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span className="min-w-0">
                    <span className="block">{deviceLabel(s.userAgent)} · {placeLabel(s.country, s.city)}</span>
                    <span className="block text-xs text-muted">Opened {ago(s.createdAt)} · active {ago(s.lastSeenAt)} · {s.percent}% read, {minutes(s.seconds)}</span>
                  </span>
                  <button type="button" className="btn-ghost !py-1 text-sm" disabled={end.isPending}
                    onClick={async () => { if (await askConfirm("End this guest’s session? They are signed out at once and what they saved is deleted.", { confirmLabel: "End session", danger: true })) end.mutate(s.id); }}>End session</button>
                </li>
              ))}
            </ul>
          )}
          {l.status === "active" && !l.sessions.length && <p className="mt-2 text-xs text-muted">Nobody has it open right now.</p>}
        </li>
      ))}
      {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
    </ul>
  );
}

/** In a book's Manage section: make a guest link, and see and end the guests reading it. */
export function GuestBook({ book }: { book: Book }) {
  const qc = useQueryClient();
  const key = ["guest-links", book.id];
  const q = useQuery({ queryKey: key, queryFn: () => api<{ enabled: boolean; links: GLink[] }>(`/api/guest/links?bookId=${book.id}`), refetchInterval: 90_000 });
  const [note, setNote] = useState("");
  const [days, setDays] = useState("7");
  const [devices, setDevices] = useState("3");
  const [browse, setBrowse] = useState(false);
  const [made, setMade] = useState<{ url: string; expiresAt: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState("");
  const invalidate = () => { void qc.invalidateQueries({ queryKey: key }); void qc.invalidateQueries({ queryKey: ["guest-admin"] }); };
  const create = useMutation({
    mutationFn: () => api<{ url: string; expiresAt: number }>("/api/guest/links", { method: "POST", json: { bookId: book.id, note, days: Number(days), maxSessions: Number(devices), browse } }),
    onMutate: () => { setErr(""); setCopied(false); },
    onSuccess: (r) => { setMade(r); setNote(""); invalidate(); },
    onError: (e: Error) => setErr(e.message),
  });
  const copy = async () => { try { await navigator.clipboard.writeText(made!.url); setCopied(true); } catch { setCopied(false); } };
  return (
    <div className="max-w-prose space-y-5 text-sm">
      <p className="text-muted">A guest link lets one person read <strong>this book only</strong>, with no account. Unless you tick “browse”, they can’t see anything else in the library. You can end any guest or the whole link at any time. The app gives guests no download button, but anyone who can read a book on screen could still find a way to keep a copy, so share only with people you trust.</p>
      <form className="space-y-3 rounded-lg border border-line p-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <label className="block"><span className="text-muted">Who is it for? (optional, only you see this)</span><input className="input mt-1" value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Ali" /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className="text-muted">Valid for</span>
            <select className="input mt-1" value={days} onChange={(e) => setDays(e.target.value)}>{[1, 3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} {d === 1 ? "day" : "days"}</option>)}</select></label>
          <label className="block"><span className="text-muted">Opens on up to</span>
            <select className="input mt-1" value={devices} onChange={(e) => setDevices(e.target.value)}>{[1, 2, 3, 5, 10].map((d) => <option key={d} value={d}>{d} {d === 1 ? "device" : "devices"}</option>)}</select></label>
        </div>
        <label className="flex cursor-pointer items-start gap-2.5">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked={browse} onChange={(e) => setBrowse(e.target.checked)} />
          <span><span className="font-medium">Let them browse the library</span><span className="block text-xs text-muted">They can look at the covers and details of public books, but can only open this one. Private and premium books stay hidden.</span></span>
        </label>
        <button className="btn !py-1.5" disabled={create.isPending}>{create.isPending ? "Making…" : "Make a guest link"}</button>
        {err && <p role="alert" className="text-red-700 dark:text-red-400">{err}</p>}
      </form>
      {made && (
        <div role="status" className="space-y-2 rounded-lg bg-green-500/10 p-3">
          <p className="font-medium text-green-800 dark:text-green-300">Link ready. Copy it now: it is shown only once.</p>
          <div className="flex gap-2"><input readOnly className="input font-mono text-xs" value={made.url} onFocus={(e) => e.currentTarget.select()} aria-label="Guest link" /><button type="button" className="btn-ghost shrink-0" onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</button></div>
          <p className="text-xs text-muted">Valid until {day(made.expiresAt)}. Anyone who has this address can read the book, so send it only to the person it is for.</p>
        </div>
      )}
      <section className="space-y-2"><h3 className="font-medium">Links for this book</h3>
        {q.isLoading ? <p className="text-muted">Loading…</p> : <LinkList links={q.data?.links ?? []} showBook={false} invalidate={invalidate} />}
      </section>
    </div>
  );
}

/** In Settings (admins): the switch, and every guest link and guest across the library. */
export function GuestAdmin() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["guest-admin"], queryFn: () => api<{ enabled: boolean; links: GLink[] }>("/api/guest/admin"), refetchInterval: 90_000 });
  const [err, setErr] = useState("");
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api("/api/guest/admin", { method: "PUT", json: { enabled } }),
    onSuccess: () => { setErr(""); void qc.invalidateQueries({ queryKey: ["guest-admin"] }); void qc.invalidateQueries({ queryKey: ["guest-status"] }); void qc.invalidateQueries({ queryKey: ["guest-links"] }); },
    onError: (e: Error) => setErr(e.message),
  });
  const clear = useMutation({
    mutationFn: () => api<{ removed: number }>("/api/guest/admin/clear-finished", { method: "POST", json: {} }),
    onSuccess: (r) => { setErr(""); setNote(r.removed ? `Cleared ${r.removed} finished ${r.removed === 1 ? "link" : "links"}.` : "Nothing to clear."); void qc.invalidateQueries({ queryKey: ["guest-admin"] }); void qc.invalidateQueries({ queryKey: ["guest-links"] }); },
    onError: (e: Error) => setErr(e.message),
  });
  const [note, setNote] = useState("");
  const d = q.data;
  const finished = d?.links.filter((l) => l.status !== "active").length ?? 0;
  const live = d?.links.reduce((n, l) => n + l.sessions.length, 0) ?? 0;
  return (
    <section className="card space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-serif text-lg font-bold">Guest sharing</h2><span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs text-amber-700 dark:text-amber-400">Experimental · admin</span></div>
      <p className="text-sm text-muted">Lets you (and the person who uploaded a book) send a link that opens one book for someone with no account. The guest can read that book and nothing else. Make links from a book’s Manage section, under Guests. Anyone with the address can read, so each link has an end date and a limit on devices.</p>
      {!d ? <p className="text-sm text-muted">Loading…</p> : <>
        <label className="flex items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5" checked={d.enabled} disabled={toggle.isPending}
          onChange={async (e) => { const on = e.target.checked; if (on || live === 0 || await askConfirm(`Switch guest sharing off? The ${live} ${live === 1 ? "guest" : "guests"} reading now are signed out and what they saved is deleted.`, { confirmLabel: "Switch off", danger: true })) toggle.mutate(on); }} />
          <span className="font-medium">{d.enabled ? "Guest sharing is on" : "Guest sharing is off"}</span></label>
        {d.enabled && <>
          <p className="text-sm text-muted">{live} {live === 1 ? "guest" : "guests"} active now · {d.links.filter((l) => l.status === "active").length} active {d.links.filter((l) => l.status === "active").length === 1 ? "link" : "links"}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-ghost !py-1.5 text-sm" disabled={!finished || clear.isPending}
              onClick={async () => { if (await askConfirm(`Remove ${finished} expired or revoked ${finished === 1 ? "link" : "links"} from the list? Active links are not touched. The Activity log keeps its record.`, { confirmLabel: "Clear", danger: true })) clear.mutate(); }}>Clear finished links{finished ? ` (${finished})` : ""}</button>
            <span className="text-xs text-muted">Finished links also disappear on their own 30 days after they end.</span>
            {note && <span role="status" className="text-xs text-muted">{note}</span>}
          </div>
          <LinkList links={d.links} showBook invalidate={() => { void qc.invalidateQueries({ queryKey: ["guest-admin"] }); void qc.invalidateQueries({ queryKey: ["guest-links"] }); }} />
        </>}
      </>}
      {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
    </section>
  );
}
