import { useState, type FormEvent, type KeyboardEvent } from "react";
import { useAuth } from "../lib/auth";
import { useTheme } from "../lib/theme";
import { THEMES } from "../components/AccountItems";
import { PIN_MAX, PIN_MIN, TIMEOUTS, checkPin, getConfig, lockNow, removeLock, setPin, setTimeoutMinutes, validPin } from "../lib/appLock";

/** Per-device settings. For now: the PIN lock. */
export default function Settings() {
  const { user } = useAuth();
  const [theme, setTheme] = useTheme();
  const [, bump] = useState(0);
  const refresh = () => bump((n) => n + 1);
  const cfg = user ? getConfig(user.id) : null;
  const [pin, setPinText] = useState("");
  const [again, setAgain] = useState("");
  const [current, setCurrent] = useState("");
  const [timeout, setTimeoutValue] = useState(cfg?.timeout ?? 1);
  const [mode, setMode] = useState<"idle" | "change" | "off">("idle");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 0);
  /** Back to the resting state: forget anything typed so a PIN never lingers in the page. */
  const resetForm = (to: "idle" | "change" | "off" = "idle", focusId?: string) => {
    setPinText(""); setAgain(""); setCurrent(""); setMode(to);
    if (focusId) focusSoon(focusId);
  };
  const err = msg && !msg.ok ? msg.text : "";
  const ok = msg?.ok ? msg.text : "";
  const themeKeys = (e: KeyboardEvent) => { // arrows move between the themes; one tab stop for the group
    const i = THEMES.findIndex((t) => t.id === theme);
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const n = e.key === "Home" ? 0 : e.key === "End" ? THEMES.length - 1 : (i + step + THEMES.length) % THEMES.length;
    setTheme(THEMES[n].id); focusSoon(`theme-${THEMES[n].id}`);
  };
  const digits = (v: string) => v.replace(/\D/g, "").slice(0, PIN_MAX);
  const field = "input !w-full text-lg tracking-[0.4em] sm:!w-40 sm:text-base";

  async function turnOn(e: FormEvent) {
    e.preventDefault(); setMsg(null);
    if (!validPin(pin)) { focusSoon("pin-new"); return setMsg({ ok: false, text: `Choose ${PIN_MIN} to ${PIN_MAX} digits.` }); }
    if (pin !== again) { focusSoon("pin-again"); return setMsg({ ok: false, text: "The two PINs don’t match." }); }
    if (cfg) {
      const r = await checkPin(user!.id, current);
      if (!r.ok) { focusSoon("pin-current"); return setMsg({ ok: false, text: r.waitMs ? "Too many wrong PINs. Wait a moment and try again." : "Your current PIN isn’t right." }); }
    }
    setBusy(true);
    try { await setPin(user!.id, pin, timeout); resetForm("idle", "pin-state"); setMsg({ ok: true, text: cfg ? "Your PIN was changed." : "PIN lock is on for this device." }); refresh(); }
    catch (err: any) { setMsg({ ok: false, text: err.message }); }
    finally { setBusy(false); }
  }
  async function turnOff(e: FormEvent) {
    e.preventDefault(); setMsg(null);
    const r = await checkPin(user!.id, current);
    if (!r.ok) { focusSoon("pin-off"); return setMsg({ ok: false, text: r.waitMs ? "Too many wrong PINs. Wait a moment and try again." : "That PIN isn’t right." }); }
    removeLock(user!.id); resetForm("idle", "pin-heading"); setMsg({ ok: true, text: "PIN lock is off." }); refresh();
  }

  return (
    <div className="space-y-6">
      <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Settings</h1>
      <section className="card max-w-xl space-y-3 p-5 sm:space-y-3">
        <div>
          <h2 className="font-serif text-lg font-bold">Appearance</h2>
          <p className="mt-1 text-sm text-muted">Follows you to every device you sign in on. The reader keeps its own page themes.</p>
        </div>
        <div role="radiogroup" aria-label="Colour theme" onKeyDown={themeKeys} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {THEMES.map((t) => (
            <button key={t.id} id={`theme-${t.id}`} type="button" role="radio" aria-checked={theme === t.id} tabIndex={theme === t.id ? 0 : -1} onClick={() => setTheme(t.id)}
              className={`flex items-center gap-2 rounded-md border px-3 py-2.5 text-left text-sm ${theme === t.id ? "border-accent bg-sunken font-semibold" : "border-line bg-surface hover:bg-sunken"}`}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={t.d} /></svg>{t.label}
            </button>
          ))}
        </div>
      </section>
      <section className="card max-w-xl space-y-5 p-5 sm:space-y-4">
        <div>
          <h2 id="pin-heading" tabIndex={-1} className="font-serif text-lg font-bold outline-none">PIN lock</h2>
          <p className="mt-1 text-sm text-muted">Ask for a PIN when you open the app on this device. It keeps people who pick up your phone out of your library. It is stored only on this device, so set it on each phone or computer where you want it. Forgot it? Sign out and sign in again with your password.</p>
        </div>

        {cfg && mode === "idle" && (
          <div className="space-y-3">
            <p id="pin-state" tabIndex={-1} className="text-sm font-medium text-green-700 outline-none dark:text-green-400">✓ PIN lock is on</p>
            <label className="block text-base sm:text-sm"><span className="block text-muted">Lock the app</span>
              <select className="input mt-1 !w-full sm:!w-auto" value={cfg.timeout} onChange={(e) => { setTimeoutValue(Number(e.target.value)); setTimeoutMinutes(user.id, Number(e.target.value)); refresh(); }}>
                {TIMEOUTS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-1 gap-2.5 sm:flex sm:flex-wrap sm:gap-2">
              <button className="btn-ghost" onClick={lockNow}>Lock now</button>
              <button className="btn-ghost" onClick={() => { resetForm("change", "pin-current"); setMsg(null); }}>Change PIN</button>
              <button className="btn-ghost" onClick={() => { resetForm("off", "pin-off"); setMsg(null); }}>Turn off</button>
            </div>
          </div>
        )}

        {(!cfg || mode === "change") && (
          <form onSubmit={turnOn} className="space-y-3">
            {cfg && <label className="block text-base sm:text-sm"><span className="block text-muted">Current PIN</span>
              <input id="pin-current" className={`${field} mt-1`} type="password" inputMode="numeric" autoComplete="off" value={current} onChange={(e) => setCurrent(digits(e.target.value))} /></label>}
            <label className="block text-base sm:text-sm"><span className="block text-muted">{cfg ? "New PIN" : "Choose a PIN"} ({PIN_MIN}–{PIN_MAX} digits)</span>
              <input id="pin-new" className={`${field} mt-1`} type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(e) => setPinText(digits(e.target.value))} /></label>
            <label className="block text-base sm:text-sm"><span className="block text-muted">Type it again</span>
              <input id="pin-again" className={`${field} mt-1`} type="password" inputMode="numeric" autoComplete="new-password" value={again} onChange={(e) => setAgain(digits(e.target.value))} /></label>
            {!cfg && <label className="block text-base sm:text-sm"><span className="block text-muted">Lock the app</span>
              <select className="input mt-1 !w-full sm:!w-auto" value={timeout} onChange={(e) => setTimeoutValue(Number(e.target.value))}>
                {TIMEOUTS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select></label>}
            {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
            <div className="grid grid-cols-2 gap-2.5 sm:flex sm:gap-2">
              <button className={`btn ${cfg ? "" : "col-span-2 sm:col-auto"}`} disabled={busy || !pin}>{cfg ? "Save new PIN" : "Turn on PIN lock"}</button>
              {cfg && <button type="button" className="btn-ghost" onClick={() => { resetForm("idle", "pin-state"); setMsg(null); }}>Cancel</button>}
            </div>
          </form>
        )}

        {cfg && mode === "off" && (
          <form onSubmit={turnOff} className="space-y-3">
            <label className="block text-base sm:text-sm"><span className="block text-muted">Enter your PIN to turn the lock off</span>
              <input id="pin-off" className={`${field} mt-1`} type="password" inputMode="numeric" autoComplete="off" value={current} onChange={(e) => setCurrent(digits(e.target.value))} /></label>
            {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
            <div className="grid grid-cols-2 gap-2.5 sm:flex sm:gap-2">
              <button className="btn" disabled={!current}>Turn off</button>
              <button type="button" className="btn-ghost" onClick={() => { resetForm("idle", "pin-state"); setMsg(null); }}>Cancel</button>
            </div>
          </form>
        )}

        <p role="status" className={ok ? "text-sm text-green-700 dark:text-green-400" : "sr-only"}>{ok}</p>
      </section>
    </div>
  );
}
