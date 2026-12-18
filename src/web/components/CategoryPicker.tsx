import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Category } from "../lib/api";
import { useAuth } from "../lib/auth";

/**
 * Checkbox chips for choosing a book's categories. Members see nothing until an admin has created some.
 * Admins can add a missing category right here, and it is ticked straight away.
 */
export default function CategoryPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["categories"], queryFn: () => api<{ categories: Category[] }>("/api/categories") });
  const all = q.data?.categories ?? [];
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const create = useMutation({
    mutationFn: (n: string) => api<{ id: string; name: string }>("/api/categories", { method: "POST", json: { name: n } }),
    onSuccess: (r) => {
      onChange(value.includes(r.id) ? value : [...value, r.id]);
      setMsg(`Added “${r.name}” and ticked it.`); setErr(""); setName(""); setAdding(false);
      void qc.invalidateQueries({ queryKey: ["categories"] });
    },
    onError: (e: Error) => setErr(e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim().replace(/\s+/g, " ");
    if (!n) return;
    setMsg(""); setErr("");
    const have = all.find((c) => c.name.toLowerCase() === n.toLowerCase()); // already there: just tick it
    if (have) { onChange(value.includes(have.id) ? value : [...value, have.id]); setMsg(`“${have.name}” already exists. Ticked it.`); setName(""); setAdding(false); return; }
    create.mutate(n);
  };

  if (!all.length && !isAdmin) return null;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <fieldset className="space-y-1 text-sm">
      <legend className="text-muted">Categories</legend>
      <div className="flex flex-wrap items-center gap-1.5">
        {all.map((c) => (
          <label key={c.id} className={`cursor-pointer rounded-full border px-3 py-1 text-xs focus-within:ring-2 focus-within:ring-link/40 ${value.includes(c.id) ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>
            <input type="checkbox" className="sr-only" checked={value.includes(c.id)} onChange={() => toggle(c.id)} />
            {c.name}
          </label>
        ))}
        {isAdmin && !adding && (
          <button type="button" className="tap rounded-full border border-dashed border-line px-3 py-1 text-xs text-link hover:bg-sunken" onClick={() => { setAdding(true); setMsg(""); setErr(""); }}>
            + {all.length ? "New category" : "Add the first category"}
          </button>
        )}
      </div>
      {isAdmin && adding && (
        // not a nested <form>: this picker sits inside other forms
        <div className="flex flex-wrap items-center gap-2 pt-1" role="group" aria-label="Add a category">
          <input className="input !w-56 !py-1.5 text-sm" value={name} maxLength={50} autoFocus placeholder="New category, e.g. Poetry" aria-label="New category name"
            onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submit(e as unknown as FormEvent); if (e.key === "Escape") { setAdding(false); setName(""); } }} />
          <button type="button" className="btn !py-1.5 text-sm" disabled={create.isPending || !name.trim()} onClick={(e) => submit(e as unknown as FormEvent)}>{create.isPending ? "Adding…" : "Add and tick"}</button>
          <button type="button" className="btn-ghost !py-1.5 text-sm" onClick={() => { setAdding(false); setName(""); setErr(""); }}>Cancel</button>
        </div>
      )}
      <p role="status" className={msg ? "text-xs text-green-700 dark:text-green-400" : "sr-only"}>{msg}</p>
      {err && <p role="alert" className="text-xs text-red-700 dark:text-red-400">{err}</p>}
    </fieldset>
  );
}
