import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { askConfirm } from "../lib/dialog";
import { forgetResearchStatus } from "../lib/research";

const when = (t: number) => new Date(t * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/** For admins: the research switch, who is included, the saved searches, and a way to download or delete them. */
export function ResearchAdmin() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["research-admin"], queryFn: () => api<{ enabled: boolean; total: number; users: { id: string; email: string; name: string | null; enabled: boolean; count: number }[] }>("/api/research/admin") });
  const [err, setErr] = useState("");
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["research-admin"] }); forgetResearchStatus(); };
  const toggle = useMutation({ mutationFn: (enabled: boolean) => api("/api/research/admin", { method: "PUT", json: { enabled } }), onSuccess: refresh, onError: (e: Error) => setErr(e.message) });
  const wipe = useMutation({ mutationFn: (userId?: string) => api(`/api/research/admin${userId ? `?userId=${encodeURIComponent(userId)}` : ""}`, { method: "DELETE" }), onSuccess: refresh, onError: (e: Error) => setErr(e.message) });
  type Row = { at: number; email: string; bookTitle: string; bookId: string; query: string; hits: number };
  const [view, setView] = useState<{ who: string | "all"; label: string; rows: Row[] | null } | null>(null);
  const show = async (who: string | "all", label: string) => {
    if (view?.who === who) { setView(null); return; } // tapping Show again hides it
    setErr(""); setView({ who, label, rows: null });
    try {
      const { rows } = await api<{ rows: Row[] }>(`/api/research/admin/export?why=view&limit=200${who === "all" ? "" : `&userId=${encodeURIComponent(who)}`}`);
      setView({ who, label, rows });
    } catch (e) { setView(null); setErr(e instanceof Error ? e.message : "Couldn’t load them."); }
  };
  const download = async (userId?: string) => {
    setErr("");
    try {
      const { rows } = await api<{ rows: Row[] }>(`/api/research/admin/export${userId ? `?userId=${encodeURIComponent(userId)}` : ""}`);
      const csv = ["time,user,book,book id,search,results", ...rows.map((r) => [new Date(r.at * 1000).toISOString(), r.email, r.bookTitle, r.bookId, r.query, r.hits].map(csvCell).join(","))].join("\r\n");
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" })); a.download = "book-searches.csv"; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) { setErr(e instanceof Error ? e.message : "Couldn’t download."); }
  };
  const d = q.data;
  return (
    <section className="card space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-serif text-lg font-bold">Research: search history</h2><span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs text-amber-700 dark:text-amber-400">Experimental · admin</span></div>
      <p className="text-sm text-muted">Saves what chosen people search for inside books (the words and which book, not what they read). Turn it on for a person from the Users page. They are told in the reader and in Settings, can see what was saved, and can delete it. Turn this off when you have enough data.</p>
      {!d ? <p className="text-sm text-muted">Loading…</p> : <>
        <label className="flex items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5" checked={d.enabled} disabled={toggle.isPending} onChange={(e) => toggle.mutate(e.target.checked)} />
          <span><span className="font-medium">{d.enabled ? "Saving is on" : "Saving is off"}</span> for the people marked below</span></label>
        {d.users.length === 0 ? <p className="text-sm text-muted">Nobody is included yet. On the Users page, choose “Save searches (research)” for a person.</p> : (
          <ul className="divide-y divide-line rounded-lg border border-line text-sm">
            {d.users.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0"><span className="block truncate">{u.name || u.email}</span><span className="text-xs text-muted">{u.enabled ? "included" : "not included now"} · {u.count} saved</span></span>
                <span className="flex gap-2">
                  {u.count > 0 && <button className="btn-ghost !py-1.5 text-sm" aria-expanded={view?.who === u.id} onClick={() => void show(u.id, u.name || u.email)}>{view?.who === u.id ? "Hide" : "Show"}</button>}
                  {u.count > 0 && <button className="btn-ghost !py-1.5 text-sm" onClick={() => void download(u.id)}>Download</button>}
                  {u.count > 0 && <button className="btn-ghost !py-1.5 text-sm" onClick={async () => { if (await askConfirm(`Delete the ${u.count} saved searches for ${u.email}?`, { confirmLabel: "Delete", danger: true })) { wipe.mutate(u.id); if (view?.who === u.id) setView(null); } }}>Delete</button>}
                </span>
              </li>
            ))}
          </ul>
        )}
        {view && (
          <div className="rounded-lg border border-line p-3 text-sm" aria-live="polite">
            <p className="mb-2 font-medium">{view.who === "all" ? "Everyone" : view.label}{view.rows && <span className="font-normal text-muted"> · latest {view.rows.length}{view.rows.length === 200 ? " (download for all of them)" : ""}</span>}</p>
            {!view.rows ? <p className="text-muted">Loading…</p> : view.rows.length === 0 ? <p className="text-muted">Nothing saved.</p> : (
              <ul className="max-h-72 space-y-1.5 overflow-y-auto">
                {view.rows.map((r, i) => (
                  <li key={i} className="border-b border-line pb-1.5 last:border-0">
                    <span className="break-words">“{r.query}”</span> <span className="text-muted">in {r.bookTitle || "a book"} · {r.hits} result{r.hits === 1 ? "" : "s"}</span>
                    <span className="block text-xs text-muted">{view.who === "all" ? `${r.email} · ` : ""}{when(r.at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost" disabled={!d.total} aria-expanded={view?.who === "all"} onClick={() => void show("all", "Everyone")}>{view?.who === "all" ? "Hide all" : `Show all (${d.total})`}</button>
          <button className="btn-ghost" disabled={!d.total} onClick={() => void download()}>Download all</button>
          <button className="btn-ghost" disabled={!d.total || wipe.isPending} onClick={async () => { if (await askConfirm(`Delete all ${d.total} saved searches? This can’t be undone.`, { confirmLabel: "Delete all", danger: true })) { wipe.mutate(undefined); setView(null); } }}>Delete all</button>
        </div>
        {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
      </>}
    </section>
  );
}

/** For anyone whose searches are being saved (or were): says so, shows what is kept, and lets them delete it. */
export function ResearchNotice() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["research-mine"], queryFn: () => api<{ searchLogging: boolean; count: number; recent: { query: string; bookTitle: string; hits: number; at: number }[] }>("/api/research/mine") });
  const wipe = useMutation({ mutationFn: () => api("/api/research/mine", { method: "DELETE" }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["research-mine"] }) });
  const d = q.data;
  if (!d || (!d.searchLogging && !d.count)) return null;
  return (
    <section className="card space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-serif text-lg font-bold">Research</h2><span className="rounded-full bg-sunken px-2.5 py-0.5 text-xs text-muted">Set by an admin</span></div>
      <p className="text-sm">{d.searchLogging ? "What you search for inside books is being saved for research (the words and which book, not what you read). " : "Saving your searches is turned off now. "}
        {d.count ? `${d.count} saved so far.` : "Nothing saved yet."}</p>
      {d.recent.length > 0 && (
        <details className="text-sm"><summary className="cursor-pointer text-link underline">See what’s saved</summary>
          <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">{d.recent.map((r, i) => <li key={i} className="flex justify-between gap-3"><span className="min-w-0 truncate">“{r.query}” in {r.bookTitle || "a book"}</span><span className="shrink-0 text-xs text-muted">{when(r.at)}</span></li>)}</ul>
        </details>
      )}
      {d.count > 0 && <button className="btn-ghost" disabled={wipe.isPending} onClick={async () => { if (await askConfirm("Delete everything saved about your searches?", { confirmLabel: "Delete", danger: true })) wipe.mutate(); }}>Delete my saved searches</button>}
    </section>
  );
}
