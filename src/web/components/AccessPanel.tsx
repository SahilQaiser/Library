import { useEffect, useState } from "react";
import { StatusIcon } from "./StatusIcon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";

type Visibility = "public" | "premium" | "private";
interface UserRow { id: string; email: string; name: string | null; role: "admin" | "member"; premium: boolean; disabled: boolean }

const OPTIONS: { value: Visibility; label: string; hint: string }[] = [
  { value: "public", label: "Everyone", hint: "All members can see it." },
  { value: "premium", label: "Premium members", hint: "Only premium members (and admins). Other members never see it." },
  { value: "private", label: "Specific people", hint: "Only the people you pick below (and admins). Everyone else never sees it." },
];

/**
 * Admin-only: who can see a book or a bundle. Restricted items are fully hidden from everyone else:
 * not in the library, search, lists or downloads.
 */
export default function AccessPanel({ id, kind = "book" }: { id: string; kind?: "book" | "bundle" }) {
  const qc = useQueryClient();
  const base = kind === "book" ? `/api/books/${id}/access` : `/api/bundles/${id}/access`;
  const access = useQuery({ queryKey: ["access", kind, id], queryFn: () => api<{ visibility: Visibility; userIds: string[] }>(base) });
  const users = useQuery({ queryKey: ["users"], queryFn: () => api<{ users: UserRow[] }>("/api/admin/users") });
  const [visibility, setVisibility] = useState<Visibility>("public");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (access.data) { setVisibility(access.data.visibility); setPicked(new Set(access.data.userIds)); }
  }, [access.data]);

  const save = useMutation({
    mutationFn: () => {
      // only people who are actually listed (active members) are saved; stale ids (disabled or promoted users) are dropped
      const listed = new Set((users.data?.users ?? []).filter((u) => u.role === "member" && !u.disabled).map((u) => u.id));
      return api(base, { method: "PUT", json: { visibility, userIds: users.data ? [...picked].filter((i) => listed.has(i)) : [...picked] } });
    },
    onSuccess: () => {
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
      qc.invalidateQueries({ queryKey: ["access", kind, id] });
      qc.invalidateQueries({ queryKey: [kind === "book" ? "book" : "bundle"] });
      qc.invalidateQueries({ queryKey: ["books"] });
      qc.invalidateQueries({ queryKey: ["bundles"] });
    },
  });

  const people = (users.data?.users ?? []).filter((u) => u.role === "member" && !u.disabled);
  const toggle = (uid: string) => setPicked((s) => { const n = new Set(s); if (n.has(uid)) n.delete(uid); else n.add(uid); return n; });
  const dirty = !access.data || access.data.visibility !== visibility || (visibility === "private" && (access.data.userIds.length !== picked.size || access.data.userIds.some((i) => !picked.has(i))));
  const what = kind === "book" ? "book" : "bundle";

  return (
    <section className="card max-w-prose p-4">
      <h2 className="font-serif text-lg font-bold">Who can see this {what}</h2>
      <p className="text-xs text-muted">
        Admin only. People without access can’t see this {what} anywhere{kind === "book" ? ": not in the library, search, lists or downloads" : ""}.
        {kind === "bundle" && " Each volume also keeps its own setting, so people only see the volumes they are allowed to."}
      </p>
      <div className="mt-3 space-y-2">
        {OPTIONS.map((o) => (
          <label key={o.value} className={`flex cursor-pointer items-start gap-3 rounded-md border p-2.5 ${visibility === o.value ? "border-accent bg-accent/5" : "border-line"}`}>
            <input type="radio" name={`vis-${kind}-${id}`} className="mt-1 accent-[var(--c-accent)]" checked={visibility === o.value} onChange={() => setVisibility(o.value)} />
            <span><span className="block text-sm font-medium">{o.label}</span><span className="block text-xs text-muted">{o.hint}</span></span>
          </label>
        ))}
      </div>

      {visibility === "private" && (
        <div className="mt-3">
          <div className="mb-1 text-sm font-medium">Share with ({users.data ? people.filter((p) => picked.has(p.id)).length : picked.size})</div>
          {people.length === 0 ? <p className="text-sm text-muted">There are no member accounts yet. Create users under Admin → Manage users.</p> : (
            <div className="max-h-48 overflow-y-auto rounded-md border border-line">
              {people.map((u) => (
                <label key={u.id} className="flex cursor-pointer items-center gap-3 border-b border-line px-3 py-2 last:border-0 hover:bg-sunken">
                  <input type="checkbox" className="accent-[var(--c-accent)]" checked={picked.has(u.id)} onChange={() => toggle(u.id)} />
                  <span className="min-w-0 flex-1 truncate text-sm">{u.name || u.email}{u.name && <span className="text-muted"> · {u.email}</span>}</span>
                  {u.premium && <span title="Premium member" className="text-amber-600 dark:text-amber-400"><StatusIcon kind="premium" label="Premium member" /></span>}
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="mt-4 flex items-center gap-3">
        <button className="btn" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save access"}</button>
        {saved && <span className="text-sm text-accent">Saved</span>}
        {save.isError && <span className="text-sm text-red-700 dark:text-red-400">{(save.error as Error).message}</span>}
      </div>
    </section>
  );
}
