import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";

interface R { stars: number | null; review: string | null; shared?: boolean }

/** Your own star rating and short note about a book. Private: nobody else sees it. */
export default function Rating({ bookId }: { bookId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["rating", bookId], queryFn: () => api<{ rating: R | null }>(`/api/ratings/${bookId}`) });
  const saved = q.data?.rating;
  const [review, setReview] = useState("");
  useEffect(() => { setReview(saved?.review ?? ""); }, [saved?.review, bookId]);
  const [err, setErr] = useState("");
  const save = useMutation({
    mutationFn: (v: R) => api<{ rating: R | null }>(`/api/ratings/${bookId}`, { method: "PUT", json: v }),
    onSuccess: (r) => { setErr(""); qc.setQueryData(["rating", bookId], r); qc.invalidateQueries({ queryKey: ["books"] }); qc.invalidateQueries({ queryKey: ["shared-reviews", bookId] }); },
    onError: (e: Error) => setErr(e.message || "Couldn’t save. Please try again."),
  });
  const stars = saved?.stars ?? 0;
  const shared = !!saved?.shared;
  const dirty = review.trim() !== (saved?.review ?? "");

  return (
    <section className="mt-6 max-w-prose" aria-label="Your rating">
      <h2 className="font-serif text-lg font-bold">Your rating</h2>
      <div className="mt-1 flex items-center gap-1" role="group" aria-label="Stars">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" disabled={save.isPending || q.isLoading} aria-label={`${n} star${n === 1 ? "" : "s"}`} aria-pressed={stars === n}
            className={`px-0.5 text-3xl leading-none transition ${n <= stars ? "text-amber-500" : "text-line hover:text-amber-400"}`}
            onClick={() => save.mutate({ stars: stars === n ? null : n, review: review.trim() || null, shared })}>★</button>
        ))}
        {stars > 0 && <span className="ml-2 text-sm text-muted">{stars} of 5</span>}
      </div>
      <textarea className="input mt-2 min-h-20" value={review} maxLength={1000} onChange={(e) => setReview(e.target.value)}
        placeholder="A note to yourself about this book (only you can see it)" aria-label="Your note" dir="auto" />
      {!!saved && (
        <label className="mt-2 flex cursor-pointer items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--c-accent)]" checked={shared} disabled={save.isPending}
                 onChange={(e) => save.mutate({ stars: saved.stars, review: saved.review, shared: e.target.checked })} />
          <span>Share my rating and note with other readers<span className="block text-xs text-muted">Off by default. They’d see your name (never your email) next to it. You can switch it off any time.</span></span>
        </label>
      )}
      <div className="mt-1 flex items-center gap-3">
        {dirty && <button className="btn !py-1.5 text-sm" disabled={save.isPending} onClick={() => save.mutate({ stars: saved?.stars ?? null, review: review.trim() || null, shared })}>{save.isPending ? "Saving…" : "Save note"}</button>}
        {err && <span role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</span>}
      </div>
    </section>
  );
}
