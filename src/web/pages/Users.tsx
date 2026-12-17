import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { RowsSkeleton } from "../components/Skeleton";
import { confirmThen } from "../lib/dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Link } from "react-router-dom";
import Invites from "../components/Invites";

interface Row { id: string; email: string; name: string | null; role: "admin" | "member"; premium: boolean; can_upload: boolean; uploads: number; disabled: boolean; must_change_password: boolean; }

const genPassword = () => {
  const a = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...a)).replace(/[+/=]/g, "x").slice(0, 14);
};

export default function Users() {
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ["users"], queryFn: () => api<{ users: Row[] }>("/api/admin/users") });
  const [form, setForm] = useState({ email: "", name: "", role: "member", tempPassword: genPassword() });
  const [notice, setNotice] = useState<{ text: string; password?: string } | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null); // null: not tried, true: copied, false: the browser refused
  const [ok, setOk] = useState("");
  const noticeRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [adding, setAdding] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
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
    mutationFn: ({ id, done: _done, ...b }: { id: string; done: string; role?: string; disabled?: boolean; premium?: boolean; canUpload?: boolean }) => api(`/api/admin/users/${id}`, { method: "PATCH", json: b }),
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
    u.role === "admin" || u.can_upload
      ? (u.uploads > 0
          ? <Link to={`/books?uploader=${u.id}`} className="text-link hover:underline" title="Show this person's uploads">{u.uploads} {u.uploads === 1 ? "book" : "books"}</Link>
          : <span className="text-muted">{u.role === "admin" ? "—" : "none yet"}</span>)
      : <span className="text-muted">can't upload</span>;
  const statusInfo = (u: Row) =>
    u.disabled ? <span className="text-red-700 dark:text-red-400">disabled</span>
      : u.must_change_password ? <span className="text-amber-700 dark:text-amber-400">temp password</span> : <span>active</span>;
  const premiumBadge = (u: Row) => u.premium && u.role !== "admin" && <span className="ml-1.5 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-400">⭐ premium</span>;
  const busy = patch.isPending || reset.isPending; // one change at a time, so a double tap can't flip it back
  const act = "btn-ghost !py-2.5 text-sm sm:!py-1.5";
  const actions = (u: Row) => (
    <div id={`manage-${u.id}`} role="group" aria-label={`Manage ${u.email}`} className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
      {u.id !== me?.id && u.role === "member" && <button className={act} disabled={busy} onClick={() => patch.mutate({ id: u.id, canUpload: !u.can_upload, done: u.can_upload ? `Uploads stopped for ${u.email}.` : `Uploads allowed for ${u.email}.` })}>{u.can_upload ? "Stop uploads" : "Allow uploads"}</button>}
      {u.id !== me?.id && u.role === "member" && <button className={act} disabled={busy} onClick={() => patch.mutate({ id: u.id, premium: !u.premium, done: u.premium ? `Premium removed from ${u.email}.` : `${u.email} is now premium.` })}>{u.premium ? "Remove premium" : "Make premium"}</button>}
      {u.id !== me?.id && <button className={act} disabled={busy} onClick={() => confirmThen(u.role === "admin" ? `Make ${u.email} a regular member?` : `Make ${u.email} an admin? Admins can manage everything.`, () => patch.mutate({ id: u.id, role: u.role === "admin" ? "member" : "admin", done: u.role === "admin" ? `${u.email} is now a member.` : `${u.email} is now an admin.` }), { confirmLabel: u.role === "admin" ? "Make member" : "Make admin", danger: false })}>{u.role === "admin" ? "Make member" : "Make admin"}</button>}
      <button className={act} disabled={busy} onClick={() => confirmThen(u.id === me?.id ? "This is YOUR OWN account. Resetting it signs you out everywhere, and you will need the new temporary password to get back in. Continue?" : `Reset the password for ${u.email}? They are signed out everywhere and must sign in with a new temporary password. You will see it once, so be ready to pass it on.`, () => reset.mutate({ id: u.id, tempPassword: genPassword() }), { confirmLabel: "Reset password", danger: true })}>Reset password</button>
      {u.id !== me?.id && <button className={`${act} ${u.disabled ? "" : "!border-red-500/40 !text-red-700 dark:!text-red-400"}`} disabled={busy} onClick={() => { const go = () => patch.mutate({ id: u.id, disabled: !u.disabled, done: u.disabled ? `${u.email} can sign in again.` : `${u.email} is disabled and signed out.` }); if (u.disabled) go(); else confirmThen(`Disable ${u.email}? They are signed out and can't sign in until you enable them again.`, go); }}>{u.disabled ? "Enable account" : "Disable account"}</button>}
      {u.id === me?.id && <p className="col-span-2 text-xs text-muted sm:w-full">This is you. Role and access can’t be changed on your own account.</p>}
    </div>
  );
  const manage = (u: Row) => (
    <button className="btn-ghost !py-2 text-sm sm:!py-1" aria-expanded={openId === u.id} aria-controls={`manage-${u.id}`} aria-label={`Manage ${u.email}`} onClick={() => setOpenId(openId === u.id ? null : u.id)}>Manage <span aria-hidden>{openId === u.id ? "▴" : "▾"}</span></button>
  );
  const list = (users.data?.users ?? []).filter((u) => !filter.trim() || `${u.email} ${u.name ?? ""}`.toLowerCase().includes(filter.trim().toLowerCase()));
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
            <input className="input mt-1 font-mono" value={form.tempPassword} onChange={(e) => setForm({ ...form, tempPassword: e.target.value })} minLength={10} required /></label>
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
      {(users.data?.users.length ?? 0) > 6 && <input className="input sm:max-w-xs" type="search" placeholder="Find a user" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find a user" />}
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
              <span>{uploadsInfo(u)}</span>
            </div>
            <div className="mt-3">{manage(u)}</div>
            {openId === u.id && <div className="mt-3 border-t border-line pt-3">{actions(u)}</div>}
          </div>
        ))}
      </div>

      {/* larger screens: table */}
      <div className="hidden overflow-x-auto rounded-2xl border border-line sm:block">
        <table className="w-full text-left text-sm">
          <thead className="bg-surface text-muted"><tr><th className="p-3">User</th><th>Role</th><th>Uploads</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {list.map((u) => (
              <Fragment key={u.id}>
                <tr className={`border-t border-line ${openId === u.id ? "bg-sunken/50" : ""}`}>
                  <td className="p-3">{u.email}{u.name && <span className="text-muted"> · {u.name}</span>}{u.id === me?.id && <span className="text-muted"> (you)</span>}</td>
                  <td className="pr-4">{u.role}{premiumBadge(u)}</td>
                  <td className="pr-4">{uploadsInfo(u)}</td>
                  <td>{statusInfo(u)}</td>
                  <td className="whitespace-nowrap p-3 text-right">{manage(u)}</td>
                </tr>
                {openId === u.id && <tr className="bg-sunken/50"><td colSpan={5} className="px-3 pb-3">{actions(u)}</td></tr>}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
