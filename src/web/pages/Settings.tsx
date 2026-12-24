import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { useInstall } from "../lib/install";
import { showAlert } from "../lib/dialog";
import { PREFS_CHANGED, setPref } from "../lib/prefs";
import { THEMES as READER_THEMES, FONTS, MARGINS, DEFAULTS, loadSettings, type Settings as ReaderSettings } from "../lib/readerSettings";
import { useAuth } from "../lib/auth";
import { useTheme } from "../lib/theme";
import { THEMES } from "../components/AccountItems";
import QuoteFontsAdmin from "../components/QuoteFontsAdmin";
import UploadsAdmin from "../components/UploadsAdmin";
import AiLimits from "../components/AiLimits";
import { GuestAdmin } from "../components/GuestLinks";
import { ResearchAdmin, ResearchNotice } from "../components/ResearchPanels";
import { PIN_MAX, PIN_MIN, TIMEOUTS, checkPin, getConfig, lockNow, removeLock, setPin, setTimeoutMinutes, validPin } from "../lib/appLock";

/** A row of choices where exactly one is on. */
function Choice<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: { id: T; label: string }[]; onPick: (v: T) => void }) {
  return (
    <div role="group" aria-label={label}>
      <p className="mb-1 text-sm text-muted" aria-hidden>{label}</p>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onPick(o.id)}
            className={`tap rounded-md border px-3 py-1.5 text-sm ${value === o.id ? "border-accent bg-sunken font-semibold" : "border-line bg-surface hover:bg-sunken"}`}>{o.label}</button>
        ))}
      </div>
    </div>
  );
}

/** The reader's look, set from here too. It is the same account-wide setting as the reader's own Aa panel. */
function ReadingDefaults() {
  const [rs, setRs] = useState<ReaderSettings>(loadSettings);
  useEffect(() => { const on = () => setRs(loadSettings()); window.addEventListener(PREFS_CHANGED, on); return () => window.removeEventListener(PREFS_CHANGED, on); }, []);
  const set = (patch: Partial<ReaderSettings>) => { const n = { ...rs, ...patch }; setRs(n); setPref("reader.settings", JSON.stringify(n)); };
  const t = READER_THEMES[rs.theme];
  const same = JSON.stringify(rs) === JSON.stringify({ ...rs, theme: DEFAULTS.theme, font: DEFAULTS.font, size: DEFAULTS.size, lineHeight: DEFAULTS.lineHeight, justify: DEFAULTS.justify, margin: DEFAULTS.margin, flow: DEFAULTS.flow });
  return (
    <section className="card space-y-4 p-5">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-serif text-lg font-bold">Reading defaults</h2><span className="rounded-full bg-sunken px-2.5 py-0.5 text-xs text-muted">All your devices</span></div>
        <p className="mt-1 text-sm text-muted">How books look when you open them. These are the same settings as the reader’s own “Aa” panel, so a change in either place shows up in both.</p>
      </div>
      <div className="rounded-md border border-line p-4" style={{ background: t.bg, color: t.fg, fontFamily: FONTS[rs.font].css || undefined, fontSize: `${(16 * rs.size) / 100}px`, lineHeight: rs.lineHeight, textAlign: rs.justify ? "justify" : undefined }} aria-hidden>
        It was a bright cold day in April, and the clocks were striking thirteen. The words you read will look like this.
      </div>
      <Choice label="Page colour" value={rs.theme} onPick={(v) => set({ theme: v })} options={(Object.keys(READER_THEMES) as (keyof typeof READER_THEMES)[]).map((id) => ({ id, label: READER_THEMES[id].label }))} />
      <Choice label="Font" value={rs.font} onPick={(v) => set({ font: v })} options={(Object.keys(FONTS) as (keyof typeof FONTS)[]).map((id) => ({ id, label: FONTS[id].label }))} />
      <label className="block text-sm"><span className="mb-1 flex justify-between text-muted"><span>Text size</span><span>{rs.size}%</span></span>
        <input type="range" min={70} max={250} step={5} value={rs.size} onChange={(e) => set({ size: Number(e.target.value) })} className="w-full accent-[var(--c-accent)]" aria-valuetext={`${rs.size} percent`} /></label>
      <label className="block text-sm"><span className="mb-1 flex justify-between text-muted"><span>Line spacing</span><span>{rs.lineHeight.toFixed(1)}</span></span>
        <input type="range" min={1.2} max={2.2} step={0.1} value={rs.lineHeight} onChange={(e) => set({ lineHeight: Number(e.target.value) })} className="w-full accent-[var(--c-accent)]" /></label>
      <Choice label="Side margins" value={rs.margin} onPick={(v) => set({ margin: v })} options={(Object.keys(MARGINS) as (keyof typeof MARGINS)[]).map((id) => ({ id, label: MARGINS[id].label }))} />
      <Choice label="Turning pages" value={rs.flow} onPick={(v) => set({ flow: v })} options={[{ id: "paginated", label: "Pages" }, { id: "scrolled", label: "Scrolling" }]} />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[var(--c-accent)]" checked={rs.justify} onChange={(e) => set({ justify: e.target.checked })} />Even right edge (justified text)</label>
      <button type="button" className="btn-ghost" disabled={same} onClick={() => set({ theme: DEFAULTS.theme, font: DEFAULTS.font, size: DEFAULTS.size, lineHeight: DEFAULTS.lineHeight, justify: DEFAULTS.justify, margin: DEFAULTS.margin, flow: DEFAULTS.flow })}>Reset reading defaults</button>
    </section>
  );
}

/** The account chores that live on other pages, in one place. */
function AccountCard() {
  const install = useInstall();
  const row = "tap flex items-center justify-between gap-3 border-t border-line px-1 py-3 first:border-t-0 hover:bg-sunken";
  const arrow = <span aria-hidden className="text-muted">›</span>;
  return (
    <section className="card p-5">
      <h2 className="font-serif text-lg font-bold">Account</h2>
      <ul className="mt-2">
        <li><Link to="/change-password" className={row}><span>Change password</span>{arrow}</Link></li>
        <li><Link to="/sessions" className={row}><span>Devices &amp; sign-ins<span className="block text-sm text-muted">See where you’re signed in and sign out other devices</span></span>{arrow}</Link></li>
        <li><Link to="/offline" className={row}><span>Books saved for offline<span className="block text-sm text-muted">Read without a connection, and free up space</span></span>{arrow}</Link></li>
        {install.available && <li><button type="button" className={`${row} w-full text-left`} onClick={() => { if (install.canPrompt) void install.install(); else void showAlert("In Safari, tap the Share button, then “Add to Home Screen”."); }}><span>Install the app<span className="block text-sm text-muted">Open it from your home screen like any other app</span></span>{arrow}</button></li>}
      </ul>
      <p className="mt-3 border-t border-line pt-3 text-sm text-muted">Your highlights, notes and journal are private to you.</p>
    </section>
  );
}

/** Settings: how it looks, how books read, the PIN lock on this device, and links to the account chores. */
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
  const [showPin, setShowPin] = useState(false);
  if (!user) return null;
  const focusSoon = (id: string) => window.setTimeout(() => document.getElementById(id)?.focus(), 0);
  /** Back to the resting state: forget anything typed so a PIN never lingers in the page. */
  const resetForm = (to: "idle" | "change" | "off" = "idle", focusId?: string) => {
    setPinText(""); setAgain(""); setCurrent(""); setShowPin(false); setMode(to);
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
  const pinType = showPin ? "text" : "password";
  const weak = pin.length >= PIN_MIN && (/^(\d)\1+$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin));
  const showToggle = (
    <label className="flex items-center gap-2 text-base text-muted sm:text-sm"><input type="checkbox" className="h-4 w-4 accent-[var(--c-accent)]" checked={showPin} onChange={(e) => setShowPin(e.target.checked)} />Show what I type</label>
  );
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
    <div className="mx-auto max-w-xl space-y-6">
      <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Settings</h1>
      <section className="card space-y-3 p-5 sm:space-y-3">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-serif text-lg font-bold">Appearance</h2><span className="rounded-full bg-sunken px-2.5 py-0.5 text-xs text-muted">All your devices</span></div>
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
      <ReadingDefaults />
      <section className="card space-y-5 p-5 sm:space-y-4">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="pin-heading" tabIndex={-1} className="font-serif text-lg font-bold outline-none">PIN lock</h2><span className="rounded-full bg-sunken px-2.5 py-0.5 text-xs text-muted">This device only</span></div>
          <p className="mt-1 text-sm text-muted">Ask for a PIN when you open the app on this device.</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
            <li>It keeps people who pick up your phone out of your library.</li>
            <li>It is a screen lock, not encryption. It doesn’t scramble what is saved on the device.</li>
            <li>The PIN stays on this device, so set it on each phone or computer where you want it.</li>
            <li>Forgot it? On the lock screen choose “Forgot PIN? Sign out”, then sign in again with your password. Books saved for offline are removed.</li>
          </ul>
        </div>

        {cfg && mode === "idle" && (
          <div className="space-y-3">
            <p id="pin-state" tabIndex={-1} className="text-sm font-medium text-green-700 outline-none dark:text-green-400">✓ PIN lock is on</p>
            <label className="block text-base sm:text-sm"><span className="block text-muted">Ask for the PIN</span>
              <select className="input mt-1 !w-full sm:!w-auto" value={cfg.timeout} onChange={(e) => { const v = Number(e.target.value); setTimeoutValue(v); setTimeoutMinutes(user.id, v); setMsg({ ok: true, text: `Saved: ${TIMEOUTS.find((t) => t.value === v)?.label.toLowerCase()}.` }); refresh(); }}>
                {TIMEOUTS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-1 gap-2.5 sm:flex sm:flex-wrap sm:gap-2">
              <button className="btn-ghost" onClick={lockNow}>Lock now</button>
              <button className="btn-ghost" onClick={() => { resetForm("change", "pin-current"); setMsg(null); }}>Change PIN</button>
              <button className="btn-ghost text-red-700 dark:text-red-400 sm:ml-auto" onClick={() => { resetForm("off", "pin-off"); setMsg(null); }}>Turn off lock</button>
            </div>
          </div>
        )}

        {(!cfg || mode === "change") && (
          <form onSubmit={turnOn} className="space-y-3">
            {cfg && <label className="block text-base sm:text-sm"><span className="block text-muted">Current PIN</span>
              <input id="pin-current" className={`${field} mt-1`} type={pinType} inputMode="numeric" autoComplete="off" value={current} onChange={(e) => setCurrent(digits(e.target.value))} /></label>}
            <label className="block text-base sm:text-sm"><span className="block text-muted">{cfg ? "New PIN" : "Choose a PIN"} ({PIN_MIN}–{PIN_MAX} digits)</span>
              <input id="pin-new" className={`${field} mt-1`} type={pinType} inputMode="numeric" autoComplete="new-password" value={pin} aria-describedby="pin-weak" onChange={(e) => setPinText(digits(e.target.value))} /></label>
            <p id="pin-weak" className={weak ? "-mt-1 text-sm text-amber-700 dark:text-amber-400" : "hidden"}>{weak ? "That’s easy to guess. A less obvious PIN protects you better. You can still use it." : ""}</p>
            <label className="block text-base sm:text-sm"><span className="block text-muted">Type it again</span>
              <input id="pin-again" className={`${field} mt-1`} type={pinType} inputMode="numeric" autoComplete="new-password" value={again} onChange={(e) => setAgain(digits(e.target.value))} /></label>
            {!cfg && <label className="block text-base sm:text-sm"><span className="block text-muted">Ask for the PIN</span>
              <select className="input mt-1 !w-full sm:!w-auto" value={timeout} onChange={(e) => setTimeoutValue(Number(e.target.value))}>
                {TIMEOUTS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select></label>}
            {showToggle}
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
              <input id="pin-off" className={`${field} mt-1`} type={pinType} inputMode="numeric" autoComplete="off" value={current} onChange={(e) => setCurrent(digits(e.target.value))} /></label>
            {showToggle}
            {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
            <div className="grid grid-cols-2 gap-2.5 sm:flex sm:gap-2">
              <button className="btn" disabled={!current}>Turn off</button>
              <button type="button" className="btn-ghost" onClick={() => { resetForm("idle", "pin-state"); setMsg(null); }}>Cancel</button>
            </div>
          </form>
        )}

        <p role="status" className={ok ? "text-sm text-green-700 dark:text-green-400" : "sr-only"}>{ok}</p>
      </section>
      {/* <ResearchNotice /> */}
      {user?.role === "admin" && <QuoteFontsAdmin />}
      {user?.role === "admin" && <UploadsAdmin />}
      {user?.role === "admin" && <AiLimits />}
      {user?.role === "admin" && <GuestAdmin />}
      {user?.role === "admin" && <ResearchAdmin />}
      <AccountCard />
    </div>
  );
}
