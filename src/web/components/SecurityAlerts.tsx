import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { ago, deviceLabel, placeLabel } from "../lib/device";
import { useOnline } from "../lib/offline";

interface Alert { kind: "signin" | "failed"; userAgent: string | null; country: string | null; city: string | null; at: number }

/** A notice under the header when your account was signed into elsewhere, or someone guessed your password. */
export default function SecurityAlerts() {
  const qc = useQueryClient();
  const online = useOnline();
  const q = useQuery({ queryKey: ["alerts"], queryFn: () => api<{ alerts: Alert[] }>("/api/auth/alerts"), enabled: online, refetchInterval: 300_000, retry: false });
  const seen = useMutation({
    mutationFn: () => api("/api/auth/alerts/seen", { method: "POST" }),
    onSuccess: () => qc.setQueryData(["alerts"], { alerts: [] }),
  });
  const alerts = q.data?.alerts ?? [];
  if (!alerts.length) return null;
  const signins = alerts.filter((a) => a.kind === "signin");
  const failed = alerts.filter((a) => a.kind === "failed");
  const last = signins[0];
  return (
    <div role="status" className="border-b border-amber-300 bg-amber-100 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          {last && <p><strong>New sign-in{signins.length > 1 ? `s (${signins.length})` : ""}:</strong> {deviceLabel(last.userAgent)}, {placeLabel(last.country, last.city)}, {ago(last.at)}.</p>}
          {failed.length > 0 && <p><strong>{failed.length} wrong-password attempt{failed.length === 1 ? "" : "s"}</strong> on your account, most recently {ago(failed[0].at)}.</p>}
        </div>
        <div className="flex gap-3">
          <Link to="/sessions" className="font-medium underline" onClick={() => seen.mutate()}>Review devices</Link>
          <button className="underline" onClick={() => seen.mutate()}>It was me</button>
        </div>
      </div>
    </div>
  );
}
