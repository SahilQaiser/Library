import { useEffect, useState } from "react";

// Chrome/Edge/Android fire this once when the app can be installed; keep it so a button can use it later.
interface InstallEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> }
let deferred: InstallEvent | null = null;
const subs = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e as InstallEvent; subs.forEach((f) => f()); });
  window.addEventListener("appinstalled", () => { deferred = null; subs.forEach((f) => f()); });
}

const DISMISSED = "install.dismissed";
export const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export function useInstall() {
  const [, bump] = useState(0);
  useEffect(() => { const f = () => bump((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  const installed = isStandalone();
  const ios = isIos() && !installed;
  const canPrompt = !!deferred && !installed;
  const dismissedAt = Number(localStorage.getItem(DISMISSED) || 0);
  return {
    /** an install button or instructions make sense here */
    available: !installed && (canPrompt || ios),
    ios, canPrompt,
    /** don't pester: hidden for 30 days after "Not now" */
    snoozed: Date.now() - dismissedAt < 30 * 24 * 3600 * 1000,
    snooze: () => { localStorage.setItem(DISMISSED, String(Date.now())); bump((n) => n + 1); },
    install: async () => {
      if (!deferred) return;
      await deferred.prompt();
      const r = await deferred.userChoice.catch(() => null);
      deferred = null;
      if (r?.outcome === "dismissed") localStorage.setItem(DISMISSED, String(Date.now()));
      bump((n) => n + 1);
    },
  };
}
