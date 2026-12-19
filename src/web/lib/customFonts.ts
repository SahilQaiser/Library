import { useEffect, useState } from "react";
import { api } from "./api";

/** A font the admin uploaded for the quote pictures. */
export interface CustomFont { id: string; name: string; v: number; hasBold: boolean }
export const CUSTOM_PREFIX = "custom:";
export const isCustomId = (id: string | undefined): id is string => !!id && id.startsWith(CUSTOM_PREFIX);
/** The CSS family a custom font is registered under. */
export const customFamily = (id: string) => `"cf-${id.slice(CUSTOM_PREFIX.length)}"`;

const CHANGED = "custom-fonts-changed";
let cache: CustomFont[] | null = null;
let inflight: Promise<CustomFont[]> | null = null;

export function loadCustomFonts(force = false): Promise<CustomFont[]> {
  if (force) { cache = null; inflight = null; }
  if (cache) return Promise.resolve(cache);
  inflight ??= api<{ fonts: CustomFont[] }>("/api/fonts").then((r) => { cache = r.fonts; return cache; }).catch(() => { inflight = null; return cache ?? []; });
  return inflight;
}
/** After the admin adds or removes a font: everything showing the list refreshes. */
export const customFontsChanged = async () => { await loadCustomFonts(true); window.dispatchEvent(new Event(CHANGED)); };

export function useCustomFonts(): CustomFont[] {
  const [list, setList] = useState<CustomFont[]>(cache ?? []);
  useEffect(() => {
    let dead = false;
    const go = () => void loadCustomFonts().then((l) => { if (!dead) setList(l); });
    go(); window.addEventListener(CHANGED, go);
    return () => { dead = true; window.removeEventListener(CHANGED, go); };
  }, []);
  return list;
}

const registered = new Map<string, Promise<boolean>>();
/** Make a custom font usable (by the page and by the canvas). Resolves false if it isn't there any more or can't be read. */
export function ensureCustomFont(id: string): Promise<boolean> {
  const raw = id.slice(CUSTOM_PREFIX.length);
  return loadCustomFonts().then((list) => {
    const f = list.find((x) => x.id === raw);
    if (!f) return false;
    const key = `${f.id}:${f.v}`;
    let p = registered.get(key);
    if (!p) {
      const family = `cf-${f.id}`;
      const add = async (weight: "regular" | "bold") => {
        const res = await fetch(`/api/fonts/${f.id}/${weight}?v=${f.v}`, { credentials: "same-origin" });
        if (!res.ok) throw new Error("font");
        const face = new FontFace(family, await res.arrayBuffer(), { weight: weight === "bold" ? "700" : "400" });
        await face.load(); document.fonts.add(face);
      };
      p = add("regular").then(() => (f.hasBold ? add("bold") : undefined)).then(() => true, () => false);
      registered.set(key, p);
    }
    return p;
  });
}
