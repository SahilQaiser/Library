import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { RowsSkeleton } from "../components/Skeleton";
import { askPrompt, confirmThen } from "../lib/dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Link, useSearchParams } from "react-router-dom";
import Invites from "../components/Invites";
import { ago } from "../lib/device";
import UserReading from "../components/UserReading";
import { fmtBytes } from "./Storage";

interface Row { id: string; email: string; name: string | null; role: "admin" | "member"; premium: boolean; can_upload: boolean; research_search: boolean; uploads: number; quota_bytes: number | null; used_bytes: number; quota_request: boolean; quota_note: string | null; disabled: boolean; must_change_password: boolean; created_at: number; last_active: number | null; }

const joined = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const DORMANT_DAYS = 30;
const ONLINE_SECONDS = 10 * 60; // sign-in activity is recorded every 5 minutes, so "active in the last 10 minutes" means online
const online = (u: Row) => !u.disabled && u.last_active !== null && Date.now() / 1000 - u.last_active < ONLINE_SECONDS;
const dormant = (u: Row) => !u.disabled && (u.last_active === null || Date.now() / 1000 - u.last_active > DORMANT_DAYS * 86400);
const VIEWS: { id: string; label: string; test: (u: Row) => boolean }[] = [
  { id: "all", label: "Everyone", test: () => true },
  { id: "admin", label: "Admins", test: (u) => u.role === "admin" },
  { id: "online", label: "Online now", test: online },
  { id: "temp", label: "Temporary password", test: (u) => !u.disabled && u.must_change_password },
  { id: "noupload", label: "Can’t upload", test: (u) => u.role === "member" && !u.can_upload },
  { id: "space", label: "Asked for more space", test: (u) => u.quota_request },
  { id: "dormant", label: "Not active for a month", test: dormant },
  { id: "disabled", label: "Disabled", test: (u) => u.disabled },
];
/** A green dot and the words "Online now", or when they were last online. The words carry the meaning; the dot is only a hint. */
const Presence = ({ u }: { u: Row }) => online(u)
  ? <span className="inline-flex items-center gap-1.5 font-medium text-green-700 dark:text-green-400"><span aria-hidden className="h-2 w-2 rounded-full bg-green-500" />Online now</span>
  : <span className="text-muted">{u.last_active ? `Last online ${ago(u.last_active)}` : "No recent activity"}</span>;

const genPassword = () => {
  const a = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...a)).replace(/[+/=]/g, "x").slice(0, 14);
};

export default function Users() {
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ["users"], queryFn: () => api<{ users: Row[]; defaultQuota: number; globalUploads: boolean }>("/api/admin/users"), refetchInterval: 300_000 }); // refreshed every five minutes while you look (and again when you come back to the tab), so "online" stays fairly honest without reading the user table every minute
  const [form, setForm] = useState({ email: "", name: "", role: "member", tempPassword: genPassword() });
  const [notice, setNotice] = useState<{ text: string; password?: string } | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null); // null: not tried, true: copied, false: the browser refused
  const [ok, setOk] = useState("");
  const noticeRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [adding, setAdding] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [readId, setReadId] = useState<string | null>(null); // whose reading is open
  const [findParams] = useSearchParams();
  const [filter, setFilter] = useState(findParams.get("find") ?? ""); // "?find=ada@…" arrives from the Activity page
  const [view, setView] = useState("all");
  const [error, setError] = useState("");
  const reload = () => qc.invalidateQueries({ queryKey: ["users"] });
  const clear = () => { setOk(""); setError(""); };
  // A temporary password is shown once and the box sits at the top of the page: bring it into view so it can't be missed.
  useEffect(() => { if (notice) { noticeRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); noticeRef.current?.focus({ preventScroll: true }); } }, [notice]);
  useEffect(() => { if (error) { errorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); errorRef.current?.focus({ preventScroll: true }); } }, [error]);
  const copyPassword = async (pw: string) => {
    try { await navigator.clipboard.writeText(pw); setCopied(true); } catch { setCopied(false); }
  };

  const create = useMutation({
    mutationFn: () => api("/api/admin/users", { method: "POST", json: form }),
    onSuccess: () => {
      setNotice({ text: `Created ${form.email}. Temporary password:`, password: form.tempPassword }); setCopied(null); setAdding(false);
      setError("");
      setForm({ email: "", name: "", role: "member", tempPassword: genPassword() });
      reload();
    },
    onMutate: () => { clear(); },
    onError: (e: any) => { setError(e.message); setNotice(null); },
  });
  const patch = useMutation({
    mutationFn: ({ id, done: _done, ...b }: { id: string; done: string; role?: string; disabled?: boolean; premium?: boolean; canUpload?: boolean; researchSearch?: boolean; quotaMb?: number | null; declineQuota?: boolean }) => api(`/api/admin/users/${id}`, { method: "PATCH", json: b }),
    onMutate: () => { clear(); },
    onSuccess: (_r, v) => { setOk(v.done); reload(); },
    onError: (e: any) => setError(e.message),
  });
  const reset = useMutation({
    mutationFn: ({ id, tempPassword }: { id: string; tempPassword: string }) => api(`/api/admin/users/${id}/reset-password`, { method: "POST", json: { tempPassword } }),
    onMutate: () => { clear(); },
    onSuccess: (_, v) => { setNotice({ text: "New temporary password:", password: v.tempPassword }); setCopied(null); setError(""); reload(); },
    onError: (e: any) => setError(e.message),
  });

  const uploadsInfo = (u: Row) =>
    u.role === "admin" || u.can_upload || users.data?.globalUploads
      ? (u.uploads > 0
          ? <Link to={`/books?uploader=${u.id}`} className="text-link hover:underline" title="Show this person's uploads">{u.uploads} {u.uploads === 1 ? "book" : "books"}</Link>
          : <span className="text-muted">{u.role === "admin" ? "—" : "none yet"}</span>)
      : <span className="text-muted">can't upload</span>;
  const limitOf = (u: Row) => u.quota_bytes ?? users.data?.defaultQuota ?? 0;
  const spaceInfo = (u: Row) => u.role === "admin" ? null : (
    <span className={`block text-xs ${u.used_bytes > limitOf(u) ? "text-red-700 dark:text-red-400" : "text-muted"}`}>{fmtBytes(u.used_bytes)} of {fmtBytes(limitOf(u))}{u.quota_bytes == null ? "" : " (custom)"}
      {u.quota_request && <span className="ml-1.5 rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-700 dark:text-amber-400" title={u.quota_note ?? undefined}>asked for more space{u.quota_note ? `: “${u.quota_note}”` : ""}</span>}</span>);
  const setLimit = async (u: Row) => {
    const v = await askPrompt(`Storage limit for ${u.email} in MB (now ${Math.round(limitOf(u) / 1048576)} MB). Leave empty for the default of ${Math.round((users.data?.defaultQuota ?? 0) / 1048576)} MB.`, u.quota_bytes == null ? "" : String(Math.round(u.quota_bytes / 1048576)));
    if (v === null) return;
    const n = v.trim() === "" ? null : Number(v);
    if (n !== null && (!Number.isFinite(n) || n < 0)) { setError("Enter a number of megabytes."); return; }
    patch.mutate({ id: u.id, quotaMb: n, done: n === null ? `${u.email} is back on the default limit.` : `${u.email} can now store ${n} MB.` });
  };
  const statusInfo = (u: Row) =>
    u.disabled ? <span className="text-red-700 dark:text-red-400">disabled</span>
      : u.must_change_password ? <span className="text-amber-700 dark:text-amber-400">temp password</span> : <span>active</span>;
  const premiumBadge = (u: Row) => u.premium && u.role !== "admin" && <span className="ml-1.5 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-400">⭐ premium</span>;
  const busy = patch.isPending || reset.isPending; // one change at a time, so a double tap can't flip it back
  const act = "btn-ghost !py-2.5 text-sm sm:!py-1.5";
  const actions = (u: Row) => (
    <div id={`manage-${u.id}`} role="group" aria-label={`Manage ${u.email}`} className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
      {u.id !== me?.id && u.role === "member" && <button className={act} disabled={busy} onClick={() => patch.mutate({ id: u.id, canUpload: !u.can_upload, done: u.can_upload ? `Uploads stopped for ${u.email}.` : `Uploads allowed for ${u.email}.` })}>{u.can_upload ? "Stop uploads" : "Allow uploads"}</button>}
      {u.role === "member" && <button className={act} disabled={busy} onClick={() => void setLimit(u)}>Set storage limit</button>}
      {u.role === "member" && u.quota_request && <button className={act} disabled={busy} onClick={() => patch.mutate({ id: u.id, declineQuota: true, done: `Declined the storage request from ${u.email}.` })}>Decline storage request</button>}
      {u.id !== me?.id && <button className={act} disabled={busy} onClick={() => patch.mutate({ id: u.id, researchSearch: !u.research_search, done: u.research_search ? `Saving search history stopped for ${u.email}.` : `Search history is now saved for ${u.email}. They are told in Settings and in the reader.` })}>{u.research_search ? "Stop saving searches" : "Save searches (research)"}</button>}
      {u.id !== me?.id && u.role === "member" && <button className={act} disabled={busy} onClick={() => patch.mutate({ id: u.id, premium: !u.premium, done: u.premium ? `Premium removed from ${u.email}.` : `${u.email} is now premium.` })}>{u.premium ? "Remove premium" : "Make premium"}</button>}
      {u.id !== me?.id && <button className={act} disabled={busy} onClick={() => confirmThen(u.role === "admin" ? `Make ${u.email} a regular member?` : `Make ${u.email} an admin? Admins can manage everything.`, () => patch.mutate({ id: u.id, role: u.role === "admin" ? "member" : "admin", done: u.role === "admin" ? `${u.email} is now a member.` : `${u.email} is now an admin.` }), { confirmLabel: u.role === "admin" ? "Make member" : "Make admin", danger: false })}>{u.role === "admin" ? "Make member" : "Make admin"}</button>}
      <button className={act} disabled={busy} onClick={() => confirmThen(u.id === me?.id ? "This is YOUR OWN account. Resetting it signs you out everywhere, and you will need the new temporary password to get back in. Continue?" : `Reset the password for ${u.email}? They are signed out everywhere and must sign in with a new temporary password. You will see it once, so be ready to pass it on.`, () => reset.mutate({ id: u.id, tempPassword: genPassword() }), { confirmLabel: "Reset password", danger: true })}>Reset password</button>
      {u.id !== me?.id && <button className={`${act} ${u.disabled ? "" : "!border-red-500/40 !text-red-700 dark:!text-red-400"}`} disabled={busy} onClick={() => { const go = () => patch.mutate({ id: u.id, disabled: !u.disabled, done: u.disabled ? `${u.email} can sign in again.` : `${u.email} is disabled and signed out.` }); if (u.disabled) go(); else confirmThen(`Disable ${u.email}? They are signed out and can't sign in until you enable them again.`, go); }}>{u.disabled ? "Enable account" : "Disable account"}</button>}
      {u.id === me?.id && <p className="col-span-2 text-xs text-muted sm:w-full">This is you. Role and access can’t be changed on your own account.</p>}
    </div>
  );
  const manage = (u: Row) => (
    <span className="inline-flex flex-wrap gap-2">
      <button className="btn-ghost !py-2 text-sm sm:!py-1" aria-expanded={readId === u.id} aria-controls={`reading-${u.id}`} aria-label={`Reading by ${u.email}`} onClick={() => setReadId(readId === u.id ? null : u.id)}>Reading <span aria-hidden>{readId === u.id ? "▴" : "▾"}</span></button>
      <button className="btn-ghost !py-2 text-sm sm:!py-1" aria-expanded={openId === u.id} aria-controls={`manage-${u.id}`} aria-label={`Manage ${u.email}`} onClick={() => setOpenId(openId === u.id ? null : u.id)}>Manage <span aria-hidden>{openId === u.id ? "▴" : "▾"}</span></button>
    </span>
  );
  const all = users.data?.users ?? [];
  const test = VIEWS.find((v) => v.id === view)!.test;
  const list = all.filter((u) => test(u) && (!filter.trim() || `${u.email} ${u.name ?? ""}`.toLowerCase().includes(filter.trim().toLowerCase())));
  const filtered = view !== "all" || !!filter.trim();
  const label = "block text-sm";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Users <span className="text-base font-normal text-muted">({users.data?.users.length ?? 0})</span></h1>
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost !py-2 text-sm sm:!py-1.5" aria-expanded={inviting} onClick={() => setInviting((v) => !v)}>{inviting ? "Close invites" : "✉ Invite link"}</button>
          <button className="btn !py-2 text-sm sm:!py-1.5" aria-expanded={adding} onClick={() => setAdding((v) => !v)}>{adding ? "Close" : "＋ Add user"}</button>
        </div>
      </div>
      {inviting && <Invites />}
      {adding && (
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); create.mutate(); }} className="grid gap-4 rounded-2xl border border-line bg-surface p-4 sm:grid-cols-2">
          <label className={label}><span className="text-muted">Email</span><input className="input mt-1" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required autoFocus /></label>
          <label className={label}><span className="text-muted">Name (optional)</span><input className="input mt-1" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className={label}><span className="text-muted">Role</span>
            <select className="input mt-1" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </select></label>
          <label className={label}><span className="text-muted">Temporary password (they change it at first sign-in)</span>
            <span className="mt-1 flex gap-2"><input className="input font-mono" value={form.tempPassword} onChange={(e) => setForm({ ...form, tempPassword: e.target.value })} minLength={10} required /><button type="button" className="btn-ghost shrink-0 text-sm" onClick={() => setForm({ ...form, tempPassword: genPassword() })}>Make another</button></span></label>
          <button className="btn sm:col-span-2" disabled={create.isPending}>Create user</button>
        </form>
      )}
      {notice && (
        <div ref={noticeRef} tabIndex={-1} role="status" className="rounded-lg bg-green-500/10 p-3 text-sm text-green-800 outline-none dark:text-green-300">
          <p>{notice.text}</p>
          {notice.password && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="rounded bg-surface px-2 py-1 font-mono text-base text-ink">{notice.password}</code>
              <button className="btn-ghost !py-1 text-sm" onClick={() => void copyPassword(notice.password!)}>{copied ? "Copied ✓" : "Copy"}</button>
              <span className="text-xs">{copied === false ? "Couldn’t copy. Select the password and copy it by hand." : "Share it securely. It is shown only now."}</span>
            </div>
          )}
          <button className="mt-2 text-xs underline" onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}
      <p role="status" className={ok ? "rounded-lg bg-green-500/10 p-3 text-sm text-green-800 dark:text-green-300" : "sr-only"}>{ok}</p>
      {error && <p ref={errorRef} tabIndex={-1} role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-800 outline-none dark:text-red-300">{error}</p>}
      {all.length > 1 && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show">
          {VIEWS.filter((v) => v.id === "all" || v.id === view || all.some(v.test)).map((v) => (
            <button key={v.id} aria-pressed={view === v.id} onClick={() => setView(v.id)}
              className={`tap rounded-full border px-3 py-1 text-sm ${view === v.id ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>{v.label} <span className="tabular-nums opacity-75">{all.filter(v.test).length}</span></button>
          ))}
        </div>
      )}
      <details className="text-sm text-muted">
        <summary className="tap cursor-pointer py-1 text-link hover:underline">What do these words mean?</summary>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li><strong className="text-ink">Admin</strong>: can manage everyone and everything, and counts as premium.</li>
          <li><strong className="text-ink">Premium</strong>: can see books marked premium and share premium-only lists. Everyone else sees only public books and what is shared with them.</li>
          <li><strong className="text-ink">Can’t upload</strong>: reads and organises, but can’t add books.</li>
          <li><strong className="text-ink">Temp password</strong>: still has the password you gave them. They must choose their own at the next sign-in.</li>
          <li><strong className="text-ink">Online now</strong>: active in the last 10 minutes (a signed-in tab left open counts). <strong className="text-ink">Last online</strong> is the latest sign-in activity or reading. Someone who has signed out of every device and hasn’t read since shows “no recent activity”.</li>
        </ul>
      </details>
      <p role="status" className={filtered ? "text-sm text-muted" : "sr-only"}>{filtered && users.data ? `Showing ${list.length} of ${all.length} people.` : ""}</p>
      {((users.data?.users.length ?? 0) > 6 || !!filter) && <input className="input sm:max-w-xs" type="search" placeholder="Find a user" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find a user" />}
      {users.isLoading && <RowsSkeleton cover={false} />}
      {users.isError && !users.data && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load the users. Check your connection. <button className="ml-2 underline" onClick={() => void users.refetch()}>Try again</button></p>}
      {users.data && !list.length && <p className="text-muted">No users match.</p>}

      {/* phones: one card per person */}
      <div className="space-y-3 sm:hidden">
        {list.map((u) => (
          <div key={u.id} className="card p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate font-medium">{u.name || u.email}{u.id === me?.id && <span className="text-muted"> (you)</span>}</div>
                {u.name && <div className="truncate text-sm text-muted">{u.email}</div>}
              </div>
              <div className="shrink-0 text-sm">{statusInfo(u)}</div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              <span>{u.role}{premiumBadge(u)}</span>
              <span>·</span>
              <span>{uploadsInfo(u)}{spaceInfo(u)}</span>
            </div>
            <div className="mt-1 text-xs"><Presence u={u} /><span className="text-muted"> · Joined {joined(u.created_at)}</span></div>
            <div className="mt-3">{manage(u)}</div>
            {readId === u.id && <div id={`reading-${u.id}`} className="mt-3 border-t border-line pt-3"><UserReading id={u.id} label={u.name || u.email} /></div>}
            {openId === u.id && <div className="mt-3 border-t border-line pt-3">{actions(u)}</div>}
          </div>
        ))}
      </div>

      {/* larger screens: table */}
      <div className="hidden overflow-x-auto rounded-2xl border border-line sm:block">
        <table className="w-full text-left text-sm">
          <thead className="bg-surface text-muted"><tr><th scope="col" className="p-3">User</th><th scope="col">Role</th><th scope="col">Uploads</th><th scope="col">Online</th><th scope="col">Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {list.map((u) => (
              <Fragment key={u.id}>
                <tr className={`border-t border-line ${openId === u.id ? "bg-sunken/50" : ""}`}>
                  <td className="p-3"><div className="font-medium">{u.name || u.email}{u.id === me?.id && <span className="font-normal text-muted"> (you)</span>}</div>{u.name && <div className="text-muted">{u.email}</div>}<div className="text-xs text-muted">Joined {joined(u.created_at)}</div></td>
                  <td className="pr-4">{u.role}{premiumBadge(u)}</td>
                  <td className="pr-4">{uploadsInfo(u)}{spaceInfo(u)}</td>
                  <td className="pr-4"><Presence u={u} /></td>
                  <td>{statusInfo(u)}</td>
                  <td className="whitespace-nowrap p-3 text-right">{manage(u)}</td>
                </tr>
                {readId === u.id && <tr className="bg-sunken/50"><td colSpan={6} id={`reading-${u.id}`} className="px-3 pb-3"><UserReading id={u.id} label={u.name || u.email} /></td></tr>}
                {openId === u.id && <tr className="bg-sunken/50"><td colSpan={6} className="px-3 pb-3">{actions(u)}</td></tr>}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
