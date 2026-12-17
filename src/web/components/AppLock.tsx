import { useEffect, useRef, useState } from "react";
import { askConfirm } from "../lib/dialog";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { checkPin, getConfig, removeLock, startWatching, unlock, useLocked } from "../lib/appLock";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];

/** Full-screen PIN prompt shown over everything while the app is locked. */
export default function AppLock() {
  const { user, logout } = useAuth();
  const locked = useLocked();
  const nav = useNavigate();
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => (user ? startWatching(user.id) : undefined), [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (locked) { setPin(""); setMsg(""); box.current?.focus(); } }, [locked]);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setInterval(() => setWait((w) => Math.max(0, w - 1000)), 1000);
    return () => clearInterval(t);
  }, [wait > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!user || !locked) return null;
  const len = getConfig(user.id)?.len ?? 4;

  async function submit(p: string) {
    if (busy || !user) return;
    setBusy(true);
    const r = await checkPin(user.id, p);
    setBusy(false);
    if (r.ok) { unlock(); return; }
    setPin("");
    if (r.signOut) { removeLock(user.id); await logout(); nav("/login"); return; }
    if (r.waitMs) { setWait(r.waitMs); setMsg("Too many wrong PINs."); }
    else setMsg(`Wrong PIN. ${r.left} ${r.left === 1 ? "try" : "tries"} before a wait.`);
  }
  const press = (k: string) => {
    if (busy || wait > 0) return;
    if (k === "⌫") { setPin((p) => p.slice(0, -1)); return; }
    if (!/^\d$/.test(k)) return;
    const next = (pin + k).slice(0, len);
    setPin(next);
    if (next.length === len) void submit(next);
  };
  const forgot = async () => {
    if (!(await askConfirm("Sign out of this device? The PIN lock is removed and you sign in again with your password. Books saved for offline are removed too.", { confirmLabel: "Sign out", danger: true }))) return;
    removeLock(user.id);
    await logout();
    nav("/login");
  };

  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Enter your PIN"
         className="fixed inset-0 z-[1000] flex flex-col items-center justify-center gap-6 bg-page p-6 outline-none"
         onKeyDown={(e) => { if (e.key === "Backspace") press("⌫"); else if (/^\d$/.test(e.key)) press(e.key); }}>
      <img src="/icon.svg" alt="" width={56} height={56} className="h-14 w-14 rounded-xl" />
      <div className="text-center">
        <h1 className="font-serif text-2xl font-bold">Library is locked</h1>
        <p className="mt-1 text-sm text-muted">Enter your PIN</p>
      </div>
      <div className="flex gap-3" aria-live="polite" aria-label={`${pin.length} of ${len} digits entered`}>
        {Array.from({ length: len }, (_, i) => <span key={i} className={`h-3.5 w-3.5 rounded-full border-2 ${i < pin.length ? "border-accent bg-accent" : "border-line"}`} />)}
      </div>
      <p role="alert" className="min-h-5 text-center text-sm text-red-700 dark:text-red-400">
        {wait > 0 ? `${msg} Try again in ${Math.ceil(wait / 1000)}s.` : msg}
      </p>
      <div className="grid w-full max-w-64 grid-cols-3 gap-3">
        {KEYS.map((k, i) => k ? (
          <button key={i} type="button" disabled={busy || wait > 0} onClick={() => press(k)} aria-label={k === "⌫" ? "Delete" : k}
                  className="aspect-square rounded-full border border-line bg-surface text-2xl font-medium active:bg-sunken disabled:opacity-40">{k}</button>
        ) : <span key={i} />)}
      </div>
      <button type="button" className="text-sm text-muted hover:underline" onClick={() => void forgot()}>Forgot PIN? Sign out</button>
    </div>
  );
}
