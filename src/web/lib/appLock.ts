import { useSyncExternalStore } from "react";

/**
 * PIN lock for this device. The PIN never leaves the device: only a salted PBKDF2 hash is kept in localStorage,
 * per account. It keeps someone who picks up an unlocked phone out of the library; the account password stays
 * the real protection (signing out removes the lock, and so does too many wrong guesses).
 */
export const TIMEOUTS: { value: number; label: string }[] = [
  { value: 0, label: "Every time I leave the app" },
  { value: 1, label: "After 1 minute away" },
  { value: 5, label: "After 5 minutes away" },
  { value: 15, label: "After 15 minutes away" },
  { value: 60, label: "After 1 hour away" },
];
export const PIN_MIN = 4, PIN_MAX = 8;

interface Config { salt: string; hash: string; iter: number; len: number; timeout: number }
const ITER = 150_000;
const cfgKey = (u: string) => `applock.v1.${u}`;
const failKey = (u: string) => `applock.fail.${u}`;
const HIDDEN = "applock.hidden";

// ---- locked state, shared with the lock screen ----
let locked = false;
let who = ""; // the account being watched
const subs = new Set<() => void>();
const flagKey = (u: string) => `applock.locked.${u}`;
// the locked state is also kept on disk, so reloading the page can't be used to get past the lock
const setLocked = (v: boolean) => {
  if (who) { if (v) localStorage.setItem(flagKey(who), "1"); else localStorage.removeItem(flagKey(who)); }
  if (locked !== v) { locked = v; subs.forEach((s) => s()); }
};
export const useLocked = () => useSyncExternalStore((s) => { subs.add(s); return () => { subs.delete(s); }; }, () => locked);
export const lockNow = () => setLocked(true);

export function getConfig(userId: string): Config | null {
  try { return JSON.parse(localStorage.getItem(cfgKey(userId)) ?? "null"); } catch { return null; }
}
export const lockEnabled = (userId: string) => !!getConfig(userId);

// ---- hashing ----
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : b)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function derive(pin: string, salt: Uint8Array, iter: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  return b64(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: iter }, key, 256));
}
export const validPin = (pin: string) => /^\d+$/.test(pin) && pin.length >= PIN_MIN && pin.length <= PIN_MAX;

export async function setPin(userId: string, pin: string, timeout: number): Promise<void> {
  if (!validPin(pin)) throw new Error(`Use ${PIN_MIN} to ${PIN_MAX} digits`);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cfg: Config = { salt: b64(salt), hash: await derive(pin, salt, ITER), iter: ITER, len: pin.length, timeout };
  localStorage.setItem(cfgKey(userId), JSON.stringify(cfg));
  localStorage.removeItem(failKey(userId));
}
export function setTimeoutMinutes(userId: string, timeout: number) {
  const c = getConfig(userId);
  if (c) localStorage.setItem(cfgKey(userId), JSON.stringify({ ...c, timeout }));
}
export function removeLock(userId: string) {
  localStorage.removeItem(cfgKey(userId));
  localStorage.removeItem(failKey(userId));
  localStorage.removeItem(flagKey(userId));
  setLocked(false);
}

export type PinResult = { ok: true } | { ok: false; waitMs?: number; signOut?: boolean; left?: number };
const FREE_TRIES = 5, SIGN_OUT_AT = 10;

/** Check a PIN. Wrong guesses slow down (a minute after 5, then doubling) and end the session after 10. */
export async function checkPin(userId: string, pin: string): Promise<PinResult> {
  const cfg = getConfig(userId);
  if (!cfg) return { ok: true };
  const f = JSON.parse(localStorage.getItem(failKey(userId)) ?? '{"count":0,"until":0}') as { count: number; until: number };
  if (f.until > Date.now()) return { ok: false, waitMs: f.until - Date.now() };
  const good = (await derive(pin, unb64(cfg.salt), cfg.iter)) === cfg.hash;
  if (good) { localStorage.removeItem(failKey(userId)); return { ok: true }; }
  const count = f.count + 1;
  if (count >= SIGN_OUT_AT) return { ok: false, signOut: true };
  const until = count >= FREE_TRIES ? Date.now() + 60_000 * 2 ** (count - FREE_TRIES) : 0;
  localStorage.setItem(failKey(userId), JSON.stringify({ count, until }));
  return { ok: false, waitMs: until ? until - Date.now() : undefined, left: count >= FREE_TRIES ? undefined : FREE_TRIES - count };
}
export const unlock = () => { localStorage.removeItem(HIDDEN); setLocked(false); };

/** Start watching the page for this account; returns a stop function. Locks when the app was left long enough. */
export function startWatching(userId: string): () => void {
  who = userId;
  const cfg = () => getConfig(userId);
  const away = () => { const t = Number(localStorage.getItem(HIDDEN) ?? 0); return t ? Date.now() - t : Infinity; };
  const shouldLock = () => { const c = cfg(); return !!c && away() >= c.timeout * 60_000; };
  setLocked(!!cfg() && (localStorage.getItem(flagKey(userId)) === "1" || shouldLock())); // opening the app counts as coming back to it
  const onHide = () => { if (document.visibilityState === "hidden" && cfg() && !locked) localStorage.setItem(HIDDEN, String(Date.now())); };
  const onShow = () => { if (document.visibilityState === "visible" && cfg() && !locked && localStorage.getItem(HIDDEN) && shouldLock()) setLocked(true); };
  const onVis = () => (document.visibilityState === "hidden" ? onHide() : onShow());
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("pagehide", onHide);
  return () => { document.removeEventListener("visibilitychange", onVis); window.removeEventListener("pagehide", onHide); who = ""; };
}
