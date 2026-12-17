import { useState } from "react";
import { RowsSkeleton } from "./Skeleton";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import Sheet from "./Sheet";

interface Person { id: string; name: string; shared: boolean }

/** Owner's "Share with people": tick the members who may open this list and add books to it. */
export default function ListPeople({ listId, listName, onClose }: { listId: string; listName: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [find, setFind] = useState("");
  const [error, setError] = useState("");
  const key = ["lists", "members", listId];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => api<{ members: Person[] }>(`/api/lists/${listId}/members`) });
  const toggle = useMutation({
    mutationFn: (p: Person) => api(`/api/lists/${listId}/members/${p.id}`, { method: p.shared ? "DELETE" : "PUT" }),
    onSuccess: () => { setError(""); qc.invalidateQueries({ queryKey: ["lists"] }); },
    onError: (e: any) => setError(e.message),
  });
  const needle = find.trim().toLowerCase();
  const shown = (data?.members ?? []).filter((m) => !needle || m.name.toLowerCase().includes(needle));
  const n = data?.members.filter((m) => m.shared).length ?? 0;
  return (
    <Sheet title={`Share “${listName}”`} onClose={onClose}>
      <p className="mb-3 text-sm text-muted">The people you tick can open this list and add or remove books. Books they aren’t allowed to see stay hidden from them.</p>
      <input className="input mb-2" placeholder="Find a member…" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a member" />
      {isLoading && <RowsSkeleton rows={3} />}
      <div className="max-h-[50dvh] overflow-y-auto">
        {shown.map((m) => (
          <label key={m.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-3 hover:bg-sunken sm:py-2">
            <input type="checkbox" className="h-5 w-5 accent-sky-500 sm:h-4 sm:w-4" checked={m.shared} disabled={toggle.isPending} onChange={() => toggle.mutate(m)} />
            <span className="min-w-0 flex-1 truncate">{m.name}</span>
          </label>
        ))}
        {data && !shown.length && <p className="px-2 py-2 text-sm text-muted">{data.members.length ? "No one matches." : "There are no other members yet."}</p>}
      </div>
      <p className="mt-3 text-xs text-muted">{n ? `Shared with ${n} ${n === 1 ? "person" : "people"}.` : "Not shared with anyone yet."}</p>
      {error && <p className="mt-2 text-sm text-red-700 dark:text-red-400">{error}</p>}
    </Sheet>
  );
}
