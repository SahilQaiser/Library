import { useEffect, useRef, useState } from "react";
import { PREFS_CHANGED, setPref } from "./prefs";

/** The whole app's look: light, dark, or "read" (a warm sepia that's easy on the eyes). The reader keeps its own themes. */
export type AppTheme = "light" | "dark" | "read";
export const THEME_COLORS: Record<AppTheme, string> = { light: "#f4f1ea", dark: "#16130f", read: "#f1e6cf" }; // the browser's address-bar colour

const current = (): AppTheme => {
  const c = document.documentElement.classList;
  return c.contains("dark") ? "dark" : c.contains("read") ? "read" : "light";
};
const fromStore = (): AppTheme => {
  try { const t = localStorage.getItem("theme"); return t === "dark" || t === "read" ? t : "light"; } catch { return "light"; }
};

export function useTheme() {
  const [theme, setTheme] = useState<AppTheme>(current);
  const first = useRef(true);
  useEffect(() => {
    const c = document.documentElement.classList;
    c.toggle("dark", theme === "dark");
    c.toggle("read", theme === "read");
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[theme]);
    // only a change made here is a choice: starting up in the system's theme must not overwrite what the account has
    if (first.current) { first.current = false; return; }
    setPref("theme", theme);
    if (fromStore() === theme) window.dispatchEvent(new Event(PREFS_CHANGED)); // the other places showing the theme (menu, Settings) follow
  }, [theme]);
  // another device changed it
  useEffect(() => {
    const on = () => setTheme(fromStore());
    window.addEventListener(PREFS_CHANGED, on);
    return () => window.removeEventListener(PREFS_CHANGED, on);
  }, []);
  return [theme, setTheme] as const;
}
