import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { confirmThen } from "../lib/dialog";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

interface Review { userId?: string; name: string; stars: number | null; review: string | null; updatedAt: number; mine: boolean }
interface Shared { count: number; average: number | null; reviews: Review[] }

const Stars = ({ n }: { n: number }) => <span className="text-amber-500" aria-label={`${n} of 5 stars`}>{"★".repeat(n)}<span className="text-line">{"★".repeat(5 - n)}</span></span>;

/** What other readers chose to share about this book. Shows nothing until someone has. */
export default function Reviews({ bookId }: { bookId: string }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["shared-reviews", bookId], queryFn: () => api<Shared>(`/api/ratings/${bookId}/shared`), retry: false });
  const hide = useMutation({
    mutationFn: (userId: string) => api(`/api/ratings/${bookId}/shared/${userId}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["shared-reviews", bookId] }),
  });
  const d = q.data;
  if (!d || !d.reviews.length) return null;
  return (
    <section className="mt-8 max-w-prose" aria-label="What readers say">
      <h2 className="font-serif text-lg font-bold">What readers say</h2>
      {d.average !== null && <p className="mt-1 text-sm text-muted"><span className="font-semibold text-ink">{d.average.toFixed(1)}</span> <Stars n={Math.round(d.average)} /> from {d.count} {d.count === 1 ? "reader" : "readers"}</p>}
      <ul className="mt-3 space-y-3">
        {d.reviews.map((r, i) => (
          <li key={i} className="card px-4 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-2">
              <span className="font-medium" dir="auto">{r.mine ? "You" : r.name}</span>
              {r.stars !== null && <Stars n={r.stars} />}
              <span className="ml-auto text-xs text-muted">{new Date(r.updatedAt * 1000).toLocaleDateString()}</span>
            </div>
            {r.review && <p dir="auto" className="mt-1 whitespace-pre-line leading-relaxed">{r.review}</p>}
            {user?.role === "admin" && r.userId && !r.mine && (
              <button className="mt-1 text-xs text-red-700 hover:underline dark:text-red-400" disabled={hide.isPending} onClick={() => confirmThen(`Take down ${r.name}'s shared note? It stays private to them.`, () => hide.mutate(r.userId!), { confirmLabel: "Take down" })}>Take down</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
