import { api } from "./api";

// Display choices that follow you from device to device: theme, reader settings, list view, which scans are shown
// as single pages. They always live in localStorage (so nothing waits on the network) and are copied to your account;
// for each setting the newest change wins. The PIN lock is deliberately not here: it belongs to the device.
const META = "prefs.meta.v1"; // { t: when each setting last changed here, synced: the change the server already has }
interface Meta { t: Record<string, number>; synced: Record<string, number> }
const FIXED = ["theme", "reader.settings", "library.view", "library.group", "upload.txtLength", "stats.metric", "library.sidebar", "library.name", "quote.style", "quote.shape", "quote.own"];
const isSynced = (k: string) => FIXED.includes(k) || k.startsWith("reader.split.");
export const PREFS_CHANGED = "prefs-changed";

const loadMeta = (): Meta => { try { const m = JSON.parse(localStorage.getItem(META) || "null"); if (m?.t && m?.synced) return m; } catch { /* start fresh */ } return { t: {}, synced: {} }; };
const saveMeta = (m: Meta) => { try { localStorage.setItem(META, JSON.stringify(m)); } catch { /* storage full */ } };
const syncedKeysHere = () => { const out: string[] = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; if (isSynced(k)) out.push(k); } return out; };

let timer: number | undefined;
let signedIn = false;
let busy = false;

/** Save a setting on this device and (soon) to the account. `null` removes it. */
export function setPref(key: string, value: string | null): void {
  try {
    if ((localStorage.getItem(key) ?? null) === value) return; // nothing changed
    if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
  } catch { return; /* private mode: nothing to keep */ }
  if (!isSynced(key)) return;
  const m = loadMeta(); m.t[key] = Date.now(); saveMeta(m);
  schedule();
}

function schedule() {
  if (!signedIn) return;
  clearTimeout(timer);
  timer = window.setTimeout(() => void push(), 2000);
}

/** Send what changed here since the last send. */
async function push(): Promise<void> {
  if (!signedIn || busy || !navigator.onLine) return;
  const m = loadMeta();
  const out: Record<string, { v: string | null; t: number }> = {};
  for (const [k, t] of Object.entries(m.t)) if (t > (m.synced[k] ?? 0)) out[k] = { v: localStorage.getItem(k), t };
  const keys = Object.keys(out).slice(0, 200);
  if (!keys.length) return;
  busy = true;
  try {
    await api("/api/prefs", { method: "PUT", json: { prefs: Object.fromEntries(keys.map((k) => [k, out[k]!])) } });
    const now = loadMeta();
    for (const k of keys) now.synced[k] = Math.max(now.synced[k] ?? 0, out[k]!.t);
    saveMeta(now);
  } catch { /* try again at the next change or visit */ }
  finally { busy = false; }
}

/** Fetch the account's settings, apply any that are newer than ours, then send ours that are newer than the account's. */
export async function syncPrefs(): Promise<void> {
  if (!signedIn || !navigator.onLine) return;
  try {
    const { prefs } = await api<{ prefs: Record<string, { v: string | null; t: number }> }>("/api/prefs");
    const m = loadMeta();
    // settings that already existed on this device before syncing was added: old enough that the account wins, but sent if it has none
    for (const k of syncedKeysHere()) if (m.t[k] === undefined) m.t[k] = 1;
    let changed = false;
    for (const [k, e] of Object.entries(prefs)) {
      if (!isSynced(k) || e.t <= (m.t[k] ?? 0)) continue;
      try { if (e.v === null) localStorage.removeItem(k); else localStorage.setItem(k, e.v); } catch { continue; }
      m.t[k] = e.t; m.synced[k] = e.t; changed = true;
    }
    saveMeta(m);
    if (changed) window.dispatchEvent(new Event(PREFS_CHANGED));
    await push();
  } catch { /* offline or signed out: carry on with what's on this device */ }
}

/** Start syncing for a signed-in person: now, and whenever the app comes back to the front. */
export function startPrefsSync(): () => void {
  signedIn = true;
  void syncPrefs();
  const back = () => { if (document.visibilityState === "visible") void syncPrefs(); };
  document.addEventListener("visibilitychange", back);
  window.addEventListener("online", back);
  return () => { signedIn = false; clearTimeout(timer); document.removeEventListener("visibilitychange", back); window.removeEventListener("online", back); };
}

/** On sign-out: the next person on this device starts from their own account's settings, not these. */
export function forgetPrefs(): void {
  clearTimeout(timer);
  try { for (const k of syncedKeysHere()) localStorage.removeItem(k); localStorage.removeItem(META); } catch { /* nothing to clear */ }
}
