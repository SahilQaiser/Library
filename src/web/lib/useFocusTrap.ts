import { useEffect, type RefObject } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * While `active`, keep Tab inside `ref`, move focus in when it opens, and give focus back to
 * whatever had it before when it closes. `initial` (optional) picks the element to focus first.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active = true, initial?: string) {
  useEffect(() => {
    if (!active) return;
    const box = ref.current;
    if (!box) return;
    const before = document.activeElement as HTMLElement | null;
    const items = () => Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
    const first = (initial && box.querySelector<HTMLElement>(initial)) || items()[0];
    if (first) first.focus(); else { box.tabIndex = -1; box.focus(); }
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const list = items();
      if (!list.length) { e.preventDefault(); return; }
      const a = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (a === list[0] || !box.contains(a))) { e.preventDefault(); list[list.length - 1].focus(); }
      else if (!e.shiftKey && (a === list[list.length - 1] || !box.contains(a))) { e.preventDefault(); list[0].focus(); }
    };
    box.addEventListener("keydown", key);
    return () => {
      box.removeEventListener("keydown", key);
      if (before && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, [ref, active, initial]);
}
