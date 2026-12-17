import { useState, type FormEvent } from "react";
import { usePageTitle } from "../lib/pageTitle";
import PasswordInput from "../components/PasswordInput";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { clearOfflineData } from "../lib/offline";
import { api, type User } from "../lib/api";
import { useAuth } from "../lib/auth";
import { safeNext } from "../lib/safeNext";


export default function Login() {
  usePageTitle("Sign in");
  const { user } = useAuth();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get("next")); // a shared link sends you here first, then back to it
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={user.mustChangePassword ? "/change-password" : next} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      await api("/api/auth/login", { method: "POST", json: { email, password } });
      await clearOfflineData(); // never show the previous person's saved pages
      const { user } = await api<{ user: User }>("/api/auth/me");
      qc.setQueryData(["me"], user);
      nav(user.mustChangePassword ? "/change-password" : next, { replace: true });
    } catch (err: any) { setError(err.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-6 p-4">
      <div className="text-center">
        <img src="/icon.svg" alt="" width={56} height={56} className="mx-auto mb-3 h-14 w-14 rounded-xl shadow-lg" />
        <h1 className="font-serif text-3xl font-bold">Library</h1>
        <p className="mt-1 text-muted">Your private bookshelf, on every device.</p>
      </div>
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6 shadow-sm">
        <h2 className="font-serif text-xl font-bold">Sign in</h2>
        <label className="block space-y-1 text-sm"><span className="text-muted">Email</span>
          <input className="input" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="block space-y-1 text-sm"><span className="text-muted">Password</span>
          <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
        <button className="btn w-full !py-2.5" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        <details className="text-sm">
          <summary className="cursor-pointer text-center text-link hover:underline">Forgot your password?</summary>
          <p className="mt-2 text-muted">Ask the person who runs this library to reset it. They will give you a temporary password, and you choose your own at your next sign-in.</p>
        </details>
        <p className="text-center text-xs text-muted">Accounts are created by an administrator.</p>
      </form>
    </div>
  );
}
