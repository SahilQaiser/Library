import { useQuery } from "@tanstack/react-query";
import { api, type Category } from "../lib/api";

/** Checkbox chips for choosing a book's categories. Renders nothing until an admin has created some. */
export default function CategoryPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const q = useQuery({ queryKey: ["categories"], queryFn: () => api<{ categories: Category[] }>("/api/categories") });
  const all = q.data?.categories ?? [];
  if (!all.length) return null;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <fieldset className="space-y-1 text-sm">
      <legend className="text-muted">Categories</legend>
      <div className="flex flex-wrap gap-1.5">
        {all.map((c) => (
          <label key={c.id} className={`cursor-pointer rounded-full border px-3 py-1 text-xs focus-within:ring-2 focus-within:ring-link/40 ${value.includes(c.id) ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>
            <input type="checkbox" className="sr-only" checked={value.includes(c.id)} onChange={() => toggle(c.id)} />
            {c.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
