import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useTheme, type AppTheme } from "../lib/theme";
import { useLibraryName, setLibraryName, MAX_LIBRARY_NAME } from "../lib/libraryName";
import { lockEnabled, lockNow, removeLock } from "../lib/appLock";
import { useInstall } from "../lib/install";
import { askPrompt, showAlert } from "../lib/dialog";
import { Ic, item } from "./NavIcon";

export const THEMES: { id: AppTheme; label: string; d: string }[] = [
  { id: "light", label: "Light mode", d: "M12 8a4 4 0 100 8 4 4 0 000-8zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" },
  { id: "dark", label: "Dark mode", d: "M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" },
  { id: "read", label: "Read mode (warm sepia)", d: "M2 5h6a4 4 0 014 4v11a3 3 0 00-3-3H2zM22 5h-6a4 4 0 00-4 4v11a3 3 0 013-3h7z" },
];

/** The account chores (name, look, PIN, devices, password, sign out): one list for the desktop menu and the phone Me page. */
export default function AccountItems({ close = () => {} }: { close?: () => void }) {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [theme, setTheme] = useTheme();
  const libraryName = useLibraryName();
  const install = useInstall();
  const now = THEMES.find((t) => t.id === theme) ?? THEMES[0]!;
  return (
    <>
      <Link to="/help" className={item} onClick={() => close()}><Ic d="M12 17v.01M9.5 9a2.5 2.5 0 115 0c0 1.7-2.5 2-2.5 4M12 22a10 10 0 100-20 10 10 0 000 20z" />How-to guides</Link>
      {user && lockEnabled(user.id) && <button className={item} onClick={() => { close(); lockNow(); }}><Ic d="M5 11h14v10H5zM8 11V7a4 4 0 018 0v4" />Lock now</button>}
      <button className={item} onClick={async () => { close(); const n = await askPrompt(`Name your library (up to ${MAX_LIBRARY_NAME} characters). It shows next to the logo, only for you. Leave empty to go back to “Library”.`, libraryName); if (n !== null) setLibraryName(n); }}><Ic d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />{libraryName ? "Rename your library" : "Name your library"}</button>
      <div className="flex items-center justify-between gap-3 px-5 py-2.5 text-base sm:px-4 sm:py-2 sm:text-sm">
        <span id="theme-label" className="flex items-center"><Ic d={now.d} />Theme</span>
        <div className="flex overflow-hidden rounded-full border border-line bg-surface" role="group" aria-labelledby="theme-label">
          {THEMES.map((o) => (
            <button key={o.id} type="button" aria-pressed={theme === o.id} aria-label={o.label} title={o.label} onClick={() => setTheme(o.id)}
              className={`tap grid h-8 w-10 place-items-center ${theme === o.id ? "bg-sunken text-ink" : "text-muted hover:text-ink"}`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={o.d} /></svg>
            </button>
          ))}
        </div>
      </div>
      <Link to="/settings" className={item} onClick={close}><Ic d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4" />Settings</Link>
      <Link to="/sessions" className={item} onClick={close}><Ic d="M2 5h20v12H2zM8 21h8M12 17v4" />Devices &amp; sign-ins</Link>
      {install.available && <button className={item} onClick={() => { close(); if (install.canPrompt) void install.install(); else void showAlert("In Safari, tap the Share button, then “Add to Home Screen”."); }}><Ic d="M12 3v12m0 0l-4-4m4 4l4-4M4 21h16" />Install app</button>}
      <Link to="/change-password" className={item} onClick={close}><Ic d="M21 2l-2 2m-7.6 7.6a5.5 5.5 0 11-7.8 7.8 5.5 5.5 0 017.8-7.8zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3" />Change password</Link>
      <button className={`${item} border-t border-line text-red-700 dark:text-red-400`} onClick={async () => { close(); if (user) removeLock(user.id); await logout(); nav("/login"); }}><Ic d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" />Sign out</button>
    </>
  );
}
