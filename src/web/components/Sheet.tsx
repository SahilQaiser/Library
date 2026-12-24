import { useEffect, useRef, type ReactNode } from "react";
import { useFocusTrap } from "../lib/useFocusTrap";
import { useBackToClose } from "../lib/useBackToClose";

/** A bottom sheet on a phone (a centred card on bigger screens). Closes on Escape or a tap outside. */
export default function Sheet({ title, onClose, children, footer, tall }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; tall?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box);
  useBackToClose(onClose); // Back closes the sheet, not the page beneath it
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={title} className={`flex ${tall ? "max-h-[94dvh]" : "max-h-[85dvh]"} w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-line bg-surface shadow-2xl sm:rounded-2xl`}>
        <div className="mx-auto mt-2 h-1 w-9 rounded-full bg-line sm:hidden" aria-hidden />
        <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-3">
          <h2 className="font-serif text-lg font-bold">{title}</h2>
          <button className="tap -mr-2 rounded-md px-2 py-1 text-lg text-muted hover:bg-sunken" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
        {footer && <div className="border-t border-line px-5 py-3" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>{footer}</div>}
      </div>
    </div>
  );
}
