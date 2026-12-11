import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Link } from "react-router-dom";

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
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const reload = () => qc.invalidateQueries({ queryKey: ["users"] });

  const create = useMutation({
    mutationFn: () => api("/api/admin/users", { method: "POST", json: form }),
    onSuccess: () => {
      setNotice(`Created ${form.email}. Temporary password: ${form.tempPassword} — share it securely; they must change it at first login.`);
      setError("");
      setForm({ email: "", name: "", role: "member", tempPassword: genPassword() });
      reload();
    },
    onError: (e: any) => { setError(e.message); setNotice(""); },
  });
  const patch = useMutation({
    mutationFn: ({ id, ...b }: { id: string; role?: string; disabled?: boolean; premium?: boolean; canUpload?: boolean }) => api(`/api/admin/users/${id}`, { method: "PATCH", json: b }),
    onSuccess: reload,
    onError: (e: any) => setError(e.message),
  });
  const reset = useMutation({
    mutationFn: ({ id, tempPassword }: { id: string; tempPassword: string }) => api(`/api/admin/users/${id}/reset-password`, { method: "POST", json: { tempPassword } }),
    onSuccess: (_, v) => { setNotice(`New temporary password: ${v.tempPassword}`); setError(""); reload(); },
    onError: (e: any) => setError(e.message),
  });

  const uploadsInfo = (u: Row) =>
    u.role === "admin" || u.can_upload
      ? (u.uploads > 0
          ? <Link to={`/?uploader=${u.id}`} className="text-link hover:underline" title="Show this person's uploads">{u.uploads} {u.uploads === 1 ? "book" : "books"}</Link>
          : <span className="text-muted">{u.role === "admin" ? "—" : "none yet"}</span>)
      : <span className="text-muted">can't upload</span>;
  const statusInfo = (u: Row) =>
    u.disabled ? <span className="text-red-700 dark:text-red-400">disabled</span>
      : u.must_change_password ? <span className="text-amber-700 dark:text-amber-400">temp password</span> : <span>active</span>;
  const premiumBadge = (u: Row) => u.premium && u.role !== "admin" && <span className="ml-1.5 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-400">⭐ premium</span>;
  const actions = (u: Row) => (
    <>
      <button className="btn-ghost !py-2 text-sm sm:!py-1" onClick={() => confirm(u.id === me?.id ? "This is YOUR OWN account. Resetting it signs you out everywhere, and you will need the new temporary password to get back in. Continue?" : `Reset password for ${u.email}?`) && reset.mutate({ id: u.id, tempPassword: genPassword() })}>Reset password</button>
      {u.id !== me?.id && (
        <>
          {u.role === "member" && <button className="btn-ghost !py-2 text-sm sm:!py-1" onClick={() => patch.mutate({ id: u.id, canUpload: !u.can_upload })}>{u.can_upload ? "Stop uploads" : "Allow uploads"}</button>}
          {u.role === "member" && <button className="btn-ghost !py-2 text-sm sm:!py-1" onClick={() => patch.mutate({ id: u.id, premium: !u.premium })}>{u.premium ? "Remove premium" : "Make premium"}</button>}
          <button className="btn-ghost !py-2 text-sm sm:!py-1" onClick={() => patch.mutate({ id: u.id, role: u.role === "admin" ? "member" : "admin" })}>{u.role === "admin" ? "Make member" : "Make admin"}</button>
          <button className="btn-ghost !py-2 text-sm sm:!py-1" onClick={() => patch.mutate({ id: u.id, disabled: !u.disabled })}>{u.disabled ? "Enable" : "Disable"}</button>
        </>
      )}
    </>
  );

  return (
    <div className="space-y-8">
      <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Users</h1>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); create.mutate(); }} className="grid gap-3 rounded-2xl border border-line bg-surface p-4 sm:grid-cols-5">
        <input className="input sm:col-span-2" type="email" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
        <input className="input" placeholder="Name (optional)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
          <option value="member">Member</option>
          <option value="admin">Admin</option>
        </select>
        <input className="input font-mono" value={form.tempPassword} onChange={(e) => setForm({ ...form, tempPassword: e.target.value })} minLength={10} required title="Temporary password" />
        <button className="btn sm:col-span-5" disabled={create.isPending}>Create user</button>
      </form>
      {notice && <p className="rounded-lg bg-green-500/10 p-3 text-sm text-green-800 dark:text-green-300">{notice}</p>}
      {error && <p className="rounded-lg bg-red-500/10 p-3 text-sm text-red-800 dark:text-red-300">{error}</p>}
      {/* phones: one card per person */}
      <div className="space-y-4 sm:hidden">
        {users.data?.users.map((u) => (
          <div key={u.id} className="card p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate font-medium">{u.name || u.email}</div>
                {u.name && <div className="truncate text-sm text-muted">{u.email}</div>}
              </div>
              <div className="shrink-0 text-sm">{statusInfo(u)}</div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              <span>{u.role}{premiumBadge(u)}</span>
              <span>·</span>
              <span>{uploadsInfo(u)}</span>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">{actions(u)}</div>
          </div>
        ))}
      </div>

      {/* larger screens: table */}
      <div className="hidden overflow-x-auto rounded-2xl border border-line sm:block">
        <table className="w-full text-left text-sm">
          <thead className="bg-surface text-muted"><tr><th className="p-3">User</th><th>Role</th><th>Uploads</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {users.data?.users.map((u) => (
              <tr key={u.id} className="border-t border-line">
                <td className="p-3">{u.email}{u.name && <span className="text-muted"> · {u.name}</span>}</td>
                <td className="pr-4">{u.role}{premiumBadge(u)}</td>
                <td className="pr-4">{uploadsInfo(u)}</td>
                <td>{statusInfo(u)}</td>
                <td className="space-x-2 whitespace-nowrap p-3 text-right">{actions(u)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
