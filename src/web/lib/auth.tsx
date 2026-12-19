import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { clearOfflineData } from "./offline";
import { forgetPrefs, startPrefsSync } from "./prefs";
import { forgetResearchStatus } from "./research";
import { api, ApiError, setUnauthorizedHandler, type User } from "./api";

const LAST_USER = "auth.lastUser";
interface Ctx { user: User | null; loading: boolean; failed: boolean; retry: () => void; refresh: () => Promise<void>; logout: () => Promise<void>; }
const AuthCtx = createContext<Ctx>(null!);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        const { user } = await api<{ user: User }>("/api/auth/me");
        try { localStorage.setItem(LAST_USER, JSON.stringify(user)); } catch { /* private mode */ }
        return user;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) { localStorage.removeItem(LAST_USER); return null; }
        // no network at all (not a server answer): stay signed in as the last known user so saved books can be read
        if (!(e instanceof ApiError)) { try { const u = JSON.parse(localStorage.getItem(LAST_USER) ?? "null"); if (u) return u as User; } catch { /* fall through */ } }
        throw e;
      }
    },
    staleTime: 60_000,
    // a network blip or a 5xx is retried; only a real 401 means "signed out"
    retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status < 500),
  });
  // any request that comes back 401 anywhere in the app signs the user out of the UI too
  useEffect(() => {
    setUnauthorizedHandler(() => qc.setQueryData(["me"], null));
    return () => setUnauthorizedHandler(null);
  }, [qc]);
  // keep display settings in step with the account while someone is signed in
  const signedInAs = data?.id;
  useEffect(() => (signedInAs ? startPrefsSync() : undefined), [signedInAs]);
  const value: Ctx = {
    user: data ?? null,
    loading: isLoading,
    failed: isError && !data,
    retry: () => { void refetch(); },
    refresh: () => qc.invalidateQueries({ queryKey: ["me"] }),
    logout: async () => {
      await api("/api/auth/logout", { method: "POST" }).catch(() => {});
      localStorage.removeItem(LAST_USER);
      forgetPrefs(); forgetResearchStatus(); // the next person starts from their own settings
      await clearOfflineData(); // saved books and cached pages belong to this account, not the next person on the device
      // sign the UI out first, then drop everything else cached for this person (clearing "me" itself would detach the provider)
      qc.setQueryData(["me"], null);
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
    },
  };
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
