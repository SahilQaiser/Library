import { useEffect, useRef, useState } from "react";
import { PREFS_CHANGED, setPref } from "./prefs";

export function useDarkMode() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const first = useRef(true);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    // only a change made here is a choice: starting up in the system's theme must not overwrite what the account has
    if (first.current) { first.current = false; return; }
    setPref("theme", dark ? "dark" : "light");
  }, [dark]);
  // another device changed it
  useEffect(() => {
    const on = () => { try { setDark(localStorage.getItem("theme") === "dark"); } catch { /* private mode */ } };
    window.addEventListener(PREFS_CHANGED, on);
    return () => window.removeEventListener(PREFS_CHANGED, on);
  }, []);
  return [dark, setDark] as const;
}
