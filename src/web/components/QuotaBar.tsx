import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { askPrompt } from "../lib/dialog";
import { fmtBytes } from "../pages/Storage";

export interface QuotaInfo { used: number; limit: number | null; request: { note: string | null; at: number } | null }

/** A member's storage: how much of their limit is used, and a way to ask an admin for more. Admins have no limit and see nothing. */
export default function QuotaBar() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["quota"], queryFn: () => api<QuotaInfo>("/api/quota") });
  const [err, setErr] = useState("");
  const ask = useMutation({
    mutationFn: (note: string) => api("/api/quota/request", { method: "POST", json: { note } }),
    onSuccess: () => { setErr(""); void qc.invalidateQueries({ queryKey: ["quota"] }); },
    onError: (e: Error) => setErr(e.message),
  });
  const d = q.data;
  if (!d || d.limit == null) return null;
  const pct = Math.min(100, Math.round((d.used / Math.max(1, d.limit)) * 100));
  const full = d.used >= d.limit * 0.9;
  return (
    <div className="max-w-prose space-y-1.5 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span>Your space: <strong>{fmtBytes(d.used)}</strong> of {fmtBytes(d.limit)} used</span>
        {d.request ? <span className="text-muted">You asked for more space. An admin will look at it.</span>
          : <button className="text-link underline" disabled={ask.isPending} onClick={async () => { const note = await askPrompt("Ask an admin for more space. Say why, if you like (optional)."); if (note !== null) ask.mutate(note); }}>Ask for more space</button>}
      </div>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={`${pct}% of your space used`} className="h-2 w-full overflow-hidden rounded-full bg-sunken">
        <div className={`h-full ${full ? "bg-red-500" : "bg-accent"}`} style={{ width: `${pct}%` }} />
      </div>
      {err && <p role="alert" className="text-red-700 dark:text-red-400">{err}</p>}
    </div>
  );
}
