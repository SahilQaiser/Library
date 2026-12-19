import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { AiStatus } from "./AiLimits";
import { askConfirm } from "../lib/dialog";

/**
 * Admin-only: write a description with Gemini into the box next to it. The draft is only put in the editing box;
 * nothing is saved until the admin saves the form as usual. `facts` are details from the library the AI may rely on.
 */
export default function AiDescribe({ kind, name, facts, current, onText }: { kind: "book" | "author" | "bundle"; name: string; facts: string; current: string; onText: (t: string) => void }) {
  const status = useQuery({ queryKey: ["ai-cover-status"], queryFn: () => api<AiStatus>("/api/ai-cover/status"), staleTime: 300_000 });
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false);
  if (!status.data?.enabled) return null;
  const run = async () => {
    if (current.trim() && !(await askConfirm("Replace what’s written with an AI draft? You can still edit it before saving.", { confirmLabel: "Replace" }))) return;
    setBusy(true); setErr(""); setDone(false);
    try { const { text } = await api<{ text: string }>("/api/ai-cover/describe", { method: "POST", json: { kind, name, facts } }); onText(text); setDone(true); }
    catch (e) { setErr(e instanceof Error ? e.message : "Couldn’t write it."); }
    finally { setBusy(false); void qc.invalidateQueries({ queryKey: ["ai-cover-status"] }); }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-sm">
      <button type="button" className="btn-ghost !py-1 text-sm" disabled={busy || !name.trim()} onClick={() => void run()}>{busy ? "Writing…" : "✨ Write with AI"}</button>
      {done && <span role="status" className="text-xs text-muted">Draft added. Check the facts, then save.</span>}
      {err && <span role="alert" className="text-xs text-red-700 dark:text-red-400">{err}</span>}
    </span>
  );
}
