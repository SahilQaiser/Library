import { useEffect, useState } from "react";
import { PREFS_CHANGED, setPref } from "./prefs";

/** A name each person gives their own library. It replaces "Library" in their header and follows them between devices. */
export const LIBRARY_NAME_KEY = "library.name";
export const MAX_LIBRARY_NAME = 30;
const CHANGED = "library-name-changed";

export const cleanLibraryName = (v: string) => v.replace(/\s+/g, " ").trim().slice(0, MAX_LIBRARY_NAME);
const read = () => { try { return cleanLibraryName(localStorage.getItem(LIBRARY_NAME_KEY) ?? ""); } catch { return ""; } };

export function setLibraryName(name: string): void {
  setPref(LIBRARY_NAME_KEY, cleanLibraryName(name) || null);
  window.dispatchEvent(new Event(CHANGED));
}

/** The chosen name, or "" when there isn't one. */
export function useLibraryName(): string {
  const [name, setName] = useState(read);
  useEffect(() => {
    const on = () => setName(read());
    window.addEventListener(CHANGED, on);
    window.addEventListener(PREFS_CHANGED, on); // another device changed it
    return () => { window.removeEventListener(CHANGED, on); window.removeEventListener(PREFS_CHANGED, on); };
  }, []);
  return name;
}
