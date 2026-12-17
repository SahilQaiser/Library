import { useEffect, useRef, useState, type ReactNode } from "react";
import { useFocusTrap } from "../lib/useFocusTrap";

/** A button that opens a list of actions: a dropdown on a computer, a bottom sheet on a phone. Esc closes, Up/Down move, focus is kept inside and returned. */
export default function Menu({ label, children, align = "right", buttonClass = "flex items-center gap-1 rounded-md px-2.5 py-1.5 text-sm hover:bg-sunken", ariaLabel }: { label: ReactNode; children: (close: () => void) => ReactNode; align?: "left" | "right"; buttonClass?: string; ariaLabel?: string }) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useFocusTrap(panel, open);
  const arrows = (e: React.KeyboardEvent) => { // Up/Down/Home/End move between the menu items
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("a[href], button")).filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1)].focus();
  };
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);
  return (
    <div className="relative">
      <button className={buttonClass} aria-label={ariaLabel} onClick={() => setOpen((v) => !v)} aria-expanded={open}>{label}</button>
      {open && (
        <>
          <div className="fixed inset-0 z-[36] bg-black/40 sm:bg-transparent" onClick={() => setOpen(false)} />
          <div ref={panel} onKeyDown={arrows} className={`card fixed inset-x-0 bottom-0 z-40 max-h-[85vh] overflow-y-auto !rounded-b-none py-1 shadow-xl sm:absolute sm:inset-x-auto sm:bottom-auto sm:top-full sm:mt-1 sm:max-h-none sm:min-w-48 sm:overflow-hidden sm:!rounded-b-lg ${align === "right" ? "sm:right-0" : "sm:left-0"}`} style={{ paddingBottom: "max(0.25rem, env(safe-area-inset-bottom))" }}>
            <div className="mx-auto my-2 h-1 w-10 rounded-full bg-line sm:hidden" aria-hidden />
            {children(() => setOpen(false))}
          </div>
        </>
      )}
    </div>
  );
}
