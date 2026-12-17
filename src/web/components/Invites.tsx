import { useState } from "react";
import { confirmThen } from "../lib/dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";

interface Invite { id: string; note: string | null; role: string; premium: boolean; canUpload: boolean; createdAt: number; expiresAt: number; status: "open" | "used" | "expired"; usedAt: number | null; usedBy: string | null }

/** One-time links that let a person join and choose their own password. */
export default function Invites() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["invites"], queryFn: () => api<{ invites: Invite[] }>("/api/admin/invites") });
  const [note, setNote] = useState("");
  const [role, setRole] = useState("member");
  const [premium, setPremium] = useState(false);
  const [canUpload, setCanUpload] = useState(false);
  const [days, setDays] = useState("7");
  const [link, setLink] = useState<{ url: string; until: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState("");

  const create = useMutation({
    mutationFn: () => api<{ token: string; expiresAt: number }>("/api/admin/invites", { method: "POST", json: { note, role, premium, canUpload, days: Number(days) } }),
    onSuccess: (r) => { setLink({ url: `${location.origin}/join/${r.token}`, until: r.expiresAt }); setCopied(false); setNote(""); setErr(""); qc.invalidateQueries({ queryKey: ["invites"] }); },
    onError: (e: Error) => setErr(e.message),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/api/admin/invites/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["invites"] }),
  });
  const copy = async () => { try { await navigator.clipboard.writeText(link!.url); setCopied(true); } catch { setErr("Couldn’t copy. Select the link and copy it by hand."); } };
  const when = (s: number) => new Date(s * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const field = "block text-sm";

  return (
    <div className="space-y-4 rounded-2xl border border-line bg-surface p-4">
      <div>
        <h2 className="font-serif text-lg font-bold">Invite someone</h2>
        <p className="text-sm text-muted">Make a link, send it however you like, and they choose their own name, email and password. The link works once, then it’s gone.</p>
      </div>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <label className={`${field} sm:col-span-2`}><span className="text-muted">Who is it for? (only you see this)</span>
          <input className="input mt-1" value={note} onChange={(e) => setNote(e.target.value)} maxLength={100} placeholder="e.g. Sara, from the book club" /></label>
        <label className={field}><span className="text-muted">Role</span>
          <select className="input mt-1" value={role} onChange={(e) => setRole(e.target.value)}><option value="member">Member</option><option value="admin">Admin</option></select></label>
        <label className={field}><span className="text-muted">Link valid for</span>
          <select className="input mt-1" value={days} onChange={(e) => setDays(e.target.value)}><option value="1">1 day</option><option value="3">3 days</option><option value="7">7 days</option><option value="30">30 days</option></select></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={premium} onChange={(e) => setPremium(e.target.checked)} />Premium member</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={canUpload} onChange={(e) => setCanUpload(e.target.checked)} />Can upload books</label>
        <button className="btn sm:col-span-2" disabled={create.isPending}>{create.isPending ? "Making the link…" : "Make invite link"}</button>
      </form>
      {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
      {link && (
        <div role="status" className="rounded-lg bg-green-500/10 p-3 text-sm text-green-800 dark:text-green-300">
          <p>Here is the link. It’s shown only now, so copy it before you leave this page. Valid until {when(link.until)}.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input readOnly className="input !w-auto min-w-0 flex-1 font-mono text-xs" value={link.url} onFocus={(e) => e.target.select()} aria-label="Invite link" />
            <button className="btn !py-1.5" onClick={copy}>{copied ? "Copied ✓" : "Copy link"}</button>
          </div>
        </div>
      )}
      {!!list.data?.invites.length && (
        <ul className="divide-y divide-line rounded-lg border border-line text-sm">
          {list.data.invites.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
              <span className="min-w-0 flex-1 truncate">{i.note || "Invite"} <span className="text-muted">· {i.role}{i.premium ? ", premium" : ""}{i.canUpload ? ", uploads" : ""}</span></span>
              <span className={`text-xs ${i.status === "open" ? "text-green-700 dark:text-green-400" : "text-muted"}`}>
                {i.status === "open" ? `open until ${when(i.expiresAt)}` : i.status === "used" ? `used ${when(i.usedAt!)}${i.usedBy ? ` by ${i.usedBy}` : ""}` : "expired"}
              </span>
              {i.status === "open" && <button className="text-xs text-red-700 hover:underline dark:text-red-400" disabled={revoke.isPending} onClick={() => confirmThen("Cancel this invite link? It will stop working.", () => revoke.mutate(i.id), { confirmLabel: "Cancel invite", danger: true })}>Cancel</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
