import { useState, type FormEvent } from "react";
import { usePageTitle } from "../lib/pageTitle";
import { Navigate, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

export default function ChangePassword() {
  usePageTitle("Change password");
  const { user, loading, refresh } = useAuth();
  const nav = useNavigate();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== confirm) return setError("Passwords do not match");
    setBusy(true); setError("");
    try {
      await api("/api/auth/change-password", { method: "POST", json: { current, next } });
      await refresh();
      nav("/", { replace: true });
    } catch (err: any) { setError(err.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl border border-line bg-surface p-6">
        <h1 className="text-xl font-semibold">{user.mustChangePassword ? "Choose a new password" : "Change password"}</h1>
        {user.mustChangePassword && <p className="text-sm text-muted">Your account uses a temporary password. Set your own to continue.</p>}
        <input className="input" type="password" placeholder="Current password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        <input className="input" type="password" placeholder="New password (min 10 characters)" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} minLength={10} required />
        <input className="input" type="password" placeholder="Confirm new password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}
        <button className="btn w-full" disabled={busy}>{busy ? "Saving…" : "Save password"}</button>
      </form>
    </div>
  );
}
