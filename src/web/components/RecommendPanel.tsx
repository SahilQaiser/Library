import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";

interface U { id: string; email: string; name: string | null; disabled: boolean }

/** Admins: put a book in the "Recommended" row, for everyone or only for people they choose. */
export default function RecommendPanel({ bookId, visibility }: { bookId: string; visibility?: string }) {
  const qc = useQueryClient();
  const cur = useQuery({ queryKey: ["recommend", bookId], queryFn: () => api<{ on: boolean; userIds: string[] }>(`/api/books/${bookId}/recommended`) });
  const people = useQuery({ queryKey: ["users"], queryFn: () => api<{ users: U[] }>("/api/admin/users"), staleTime: 60_000 });
  const [mode, setMode] = useState<"off" | "everyone" | "chosen">("off");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  // start from what is saved
  useEffect(() => { if (cur.data) { setMode(!cur.data.on ? "off" : cur.data.userIds.length ? "chosen" : "everyone"); setPicked(new Set(cur.data.userIds)); } }, [cur.data]);

  const save = useMutation({
    mutationFn: () => api(`/api/books/${bookId}/recommended`, { method: "PUT", json: { on: mode !== "off", userIds: mode === "chosen" ? [...picked] : [] } }),
    onMutate: () => { setMsg(""); setErr(""); },
    onSuccess: () => {
      setMsg(mode === "off" ? "No longer recommended." : mode === "everyone" ? "Recommended to everyone." : `Recommended to ${picked.size} ${picked.size === 1 ? "person" : "people"}.`);
      for (const k of ["recommend", "book", "books"]) void qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: Error) => setErr(e.message),
  });
  const members = (people.data?.users ?? []).filter((u) => !u.disabled);
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const ready = mode !== "chosen" || picked.size > 0;
  const same = !!cur.data && (mode === "off" ? !cur.data.on : mode === "everyone" ? cur.data.on && !cur.data.userIds.length : cur.data.on && cur.data.userIds.length === picked.size && cur.data.userIds.every((i) => picked.has(i)));

  if (cur.isLoading) return <p className="text-sm text-muted">Loading recommendations…</p>;
  if (cur.isError) return <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load the recommendation settings. <button className="underline" onClick={() => void cur.refetch()}>Try again</button></p>;
  return (
    <fieldset className="space-y-2 text-sm">
      <legend className="font-medium">Recommend this book</legend>
      {([["off", "Don’t recommend it"], ["everyone", "To everyone"], ["chosen", "Only to chosen people"]] as const).map(([v, label]) => (
        <label key={v} className="flex items-center gap-2"><input type="radio" name={`rec-${bookId}`} checked={mode === v} onChange={() => setMode(v)} />{label}</label>
      ))}
      {mode === "chosen" && (
        <div className="ml-6 space-y-1 rounded-md bg-sunken/60 p-3" role="group" aria-label="Who sees this recommendation">
          {people.isLoading ? <p className="text-muted">Loading people…</p> : members.map((u) => (
            <label key={u.id} className="flex items-center gap-2"><input type="checkbox" checked={picked.has(u.id)} onChange={() => toggle(u.id)} /><span dir="auto">{u.name || u.email}{u.name ? <span className="text-muted"> · {u.email}</span> : null}</span></label>
          ))}
          {!ready && <p className="text-xs text-amber-800 dark:text-amber-300">Pick at least one person.</p>}
        </div>
      )}
      {mode !== "off" && <p className="text-xs text-muted">It shows in a row near the top of {mode === "chosen" ? "their" : "everyone’s"} main page.{visibility && visibility !== "public" ? ` Only people who are allowed to open this ${visibility === "premium" ? "premium " : "restricted "}book will see it.` : ""}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-ghost" disabled={save.isPending || !ready || same} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save"}</button>
        <span role="status" className={msg ? "text-green-700 dark:text-green-400" : "sr-only"}>{msg}</span>
        {err && <span role="alert" className="text-red-700 dark:text-red-400">{err}</span>}
      </div>
    </fieldset>
  );
}
