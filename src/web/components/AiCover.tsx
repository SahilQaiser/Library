import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { AiStatus } from "./AiLimits";

/** Admin-only: draw a cover with Gemini, look at it, and keep it (or not). Nothing is saved until "Use this cover". */
export default function AiCover({ title, authors, description, onUse }: { title: string; authors: string; description?: string | null; onUse: (image: Blob) => void | Promise<void> }) {
  const status = useQuery({ queryKey: ["ai-cover-status"], queryFn: () => api<AiStatus>("/api/ai-cover/status"), staleTime: 300_000 });
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [pic, setPic] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => () => { if (pic) URL.revokeObjectURL(pic.url); }, [pic]);
  if (!status.data?.enabled) return null;

  const generate = async () => {
    setBusy(true); setErr("");
    try {
      const res = await fetch("/api/ai-cover", { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ title, authors, description: description ?? "", hint }) });
      if (!res.ok) { const j = (await res.json().catch(() => null)) as { error?: string } | null; throw new Error(j?.error ?? `Couldn’t make a cover (${res.status}).`); }
      const blob = await res.blob();
      setPic({ blob, url: URL.createObjectURL(blob) });
    } catch (e) { setErr(e instanceof Error ? e.message : "Couldn’t make a cover."); }
    finally { setBusy(false); void qc.invalidateQueries({ queryKey: ["ai-cover-status"] }); }
  };
  const close = () => { setOpen(false); setPic(null); setErr(""); };

  if (!open) return <button type="button" className="btn-ghost !py-1.5 text-sm" onClick={() => setOpen(true)}>✨ Make with AI…</button>;
  return (
    <div className="w-full space-y-2 rounded-lg border border-line p-3 text-sm">
      <label className="block"><span className="text-muted">Style (optional), e.g. “minimalist, deep blue, a lone tree”</span>
        <input className="input mt-1" value={hint} maxLength={300} onChange={(e) => setHint(e.target.value)} /></label>
      <p className="text-xs text-muted">Sends the title, author and description to Google Gemini. Check the spelling in the picture before you keep it.{status.data.cover && ` ${Math.max(0, status.data.cover.cap - status.data.cover.used)} left today.`}</p>
      {pic && <img src={pic.url} alt="Generated cover preview" className="max-h-72 rounded" />}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn !py-1.5" disabled={busy || !title.trim()} onClick={() => void generate()}>{busy ? "Making…" : pic ? "Try again" : "Make cover"}</button>
        {pic && <button type="button" className="btn !py-1.5" disabled={busy} onClick={async () => { setBusy(true); try { await onUse(pic.blob); close(); } finally { setBusy(false); } }}>Use this cover</button>}
        <button type="button" className="btn-ghost !py-1.5" disabled={busy} onClick={close}>Cancel</button>
      </div>
      {!title.trim() && <p className="text-xs text-muted">Add a title first.</p>}
      {err && <p role="alert" className="text-xs text-red-700 dark:text-red-400">{err}</p>}
    </div>
  );
}
