import { useEffect } from "react";

/** Keeps the screen on while `active`, so a reader never has to touch the screen to stop it locking. Quietly does nothing where the browser can't. */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const acquire = async () => {
      try {
        const l = await navigator.wakeLock.request("screen");
        if (stopped) { void l.release().catch(() => {}); return; }
        lock = l;
      } catch { /* low battery, power saving, or not allowed right now: just let the screen lock as usual */ }
    };
    // the browser drops the lock whenever the page is hidden: take it again on return
    const back = () => { if (document.visibilityState === "visible" && (!lock || lock.released)) void acquire(); };
    void acquire();
    document.addEventListener("visibilitychange", back);
    return () => { stopped = true; document.removeEventListener("visibilitychange", back); void lock?.release().catch(() => {}); lock = null; };
  }, [active]);
}
