import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { usePageTitle } from "../lib/pageTitle";
import { api, ApiError } from "../lib/api";

/** Where a guest link lands: it opens the one shared book, with no account. */
export default function GuestOpen() {
  usePageTitle("Shared book");
  const { token = "" } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; // opening twice would use up two of the link's places
    started.current = true;
    (async () => {
      try {
        const r = await api<{ bookId: string; member?: boolean }>("/api/guest/open", { method: "POST", json: { token } });
        await qc.invalidateQueries({ queryKey: ["me"] });
        nav(r.member ? `/book/${r.bookId}` : `/read/${r.bookId}`, { replace: true });
      } catch (e) { setError(e instanceof ApiError || e instanceof Error ? e.message : "Couldn’t open this link."); }
    })();
  }, [token, nav, qc]);
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-4 p-8 text-center">
      {error ? (<>
        <p className="font-serif text-xl font-bold">This link can’t be opened</p>
        <p role="alert" className="max-w-sm text-sm text-muted">{error}</p>
        <Link to="/login" className="text-sm text-link underline">Sign in to the library</Link>
      </>) : <p className="text-muted">Opening the book…</p>}
    </div>
  );
}
