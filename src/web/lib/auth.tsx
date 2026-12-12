import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { clearOfflineData } from "./offline";
import { api, ApiError, setUnauthorizedHandler, type User } from "./api";

interface Ctx { user: User | null; loading: boolean; failed: boolean; retry: () => void; refresh: () => Promise<void>; logout: () => Promise<void>; }
const AuthCtx = createContext<Ctx>(null!);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try { return (await api<{ user: User }>("/api/auth/me")).user; }
      catch (e) { if (e instanceof ApiError && e.status === 401) return null; throw e; }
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
  const value: Ctx = {
    user: data ?? null,
    loading: isLoading,
    failed: isError && !data,
    retry: () => { void refetch(); },
    refresh: () => qc.invalidateQueries({ queryKey: ["me"] }),
    logout: async () => {
      await api("/api/auth/logout", { method: "POST" }).catch(() => {});
      await clearOfflineData(); // saved books and cached pages belong to this account, not the next person on the device
      qc.clear();
      qc.setQueryData(["me"], null);
    },
  };
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
