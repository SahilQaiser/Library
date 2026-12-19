import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { fmtBytes } from "../pages/Storage";

/** For admins: the switch that lets every member upload, each within a storage limit. */
export default function UploadsAdmin() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["uploads-admin"], queryFn: () => api<{ enabled: boolean; defaultBytes: number; openRequests: number }>("/api/quota/admin") });
  const [err, setErr] = useState("");
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api("/api/quota/admin", { method: "PUT", json: { enabled } }),
    onSuccess: () => { setErr(""); void qc.invalidateQueries({ queryKey: ["uploads-admin"] }); void qc.invalidateQueries({ queryKey: ["users"] }); },
    onError: (e: Error) => setErr(e.message),
  });
  const d = q.data;
  return (
    <section className="card space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-serif text-lg font-bold">Uploads for everyone</h2><span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs text-amber-700 dark:text-amber-400">Experimental · admin</span></div>
      <p className="text-sm text-muted">Lets every member upload books without your approval. Each book is public or only for the person who uploaded it (admins always see everything). Each member has {d ? fmtBytes(d.defaultBytes) : "100 MB"} of space unless you set another amount on the Users page, and can ask for more. Turn it off to go back to choosing who may upload, with approval.</p>
      {!d ? <p className="text-sm text-muted">Loading…</p> : <>
        <label className="flex items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5" checked={d.enabled} disabled={toggle.isPending} onChange={(e) => toggle.mutate(e.target.checked)} />
          <span className="font-medium">{d.enabled ? "Everyone can upload" : "Only people you allow can upload"}</span></label>
        {d.openRequests > 0 && <p className="text-sm"><Link to="/admin/users" className="text-link underline">{d.openRequests} {d.openRequests === 1 ? "person has" : "people have"} asked for more space</Link></p>}
      </>}
      {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
    </section>
  );
}
