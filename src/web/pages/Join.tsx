import { useState, type FormEvent } from "react";
import { usePageTitle } from "../lib/pageTitle";
import PasswordInput from "../components/PasswordInput";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type User } from "../lib/api";
import { clearOfflineData } from "../lib/offline";

/** Where an invite link lands: choose a name, email and password, and you're in. */
export default function Join() {
  usePageTitle("Join the library");
  const { token = "" } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const invite = useQuery({ queryKey: ["invite", token], queryFn: () => api<{ valid: boolean; note: string | null }>(`/api/invite/${encodeURIComponent(token)}`), retry: false });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password !== again) { setError("The two passwords don’t match."); return; }
    setBusy(true); setError("");
    try {
      await api(`/api/invite/${encodeURIComponent(token)}`, { method: "POST", json: { name, email, password } });
      await clearOfflineData();
      const { user } = await api<{ user: User }>("/api/auth/me");
      qc.setQueryData(["me"], user);
      nav("/", { replace: true });
    } catch (err: any) { setError(err.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-6 p-4">
      <div className="text-center">
        <img src="/icon.svg" alt="" width={56} height={56} className="mx-auto mb-3 h-14 w-14 rounded-xl shadow-lg" />
        <h1 className="font-serif text-3xl font-bold">Library</h1>
        <p className="mt-1 text-muted">You’ve been invited to join.</p>
      </div>
      {invite.isLoading ? <p className="text-muted">Checking your invite…</p> : invite.isError ? (
        <div className="card w-full max-w-sm space-y-3 p-6 text-center">
          <p role="alert" className="text-sm">{(invite.error as Error).message}</p>
          <Link to="/login" className="btn-ghost inline-flex">Go to sign in</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6 shadow-sm">
          <h2 className="font-serif text-xl font-bold">Create your account</h2>
          <label className="block space-y-1 text-sm"><span className="text-muted">Your name</span>
            <input className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></label>
          <label className="block space-y-1 text-sm"><span className="text-muted">Email</span>
            <input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
          <label className="block space-y-1 text-sm"><span className="text-muted">Choose a password (at least 10 characters)</span>
            <PasswordInput autoComplete="new-password" minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          <label className="block space-y-1 text-sm"><span className="text-muted">Type it again</span>
            <PasswordInput autoComplete="new-password" minLength={10} value={again} onChange={(e) => setAgain(e.target.value)} required /></label>
          {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
          <button className="btn w-full !py-2.5" disabled={busy}>{busy ? "Creating…" : "Join the library"}</button>
        </form>
      )}
    </div>
  );
}
