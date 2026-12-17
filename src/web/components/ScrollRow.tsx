import { useEffect, useRef, useState, type ReactNode } from "react";
import { RIcon } from "./ReaderIcons";

/** A sideways row that scrolls by touch, wheel or keyboard, and shows arrow buttons on a computer when there is more off to the side. */
export default function ScrollRow({ children, className = "" }: { children: ReactNode; className?: string }) {
  const row = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const check = () => setEdge({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", check); ro.disconnect(); };
  }, [children]);
  const by = (dir: 1 | -1) => {
    const el = row.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const arrow = "absolute top-1/3 z-10 hidden h-9 w-9 -translate-y-1/2 place-items-center rounded-full border border-line bg-surface text-ink shadow-md hover:bg-sunken md:grid";
  return (
    <div className="relative">
      <div ref={row} className={`no-scrollbar -mx-5 flex gap-4 overflow-x-auto px-5 pb-2 sm:mx-0 sm:px-0 ${className}`}>{children}</div>
      {edge.left && <button type="button" className={`${arrow} -left-3`} aria-label="Scroll left" onClick={() => by(-1)}><RIcon name="prev" size={18} /></button>}
      {edge.right && <button type="button" className={`${arrow} -right-3`} aria-label="Scroll right" onClick={() => by(1)}><RIcon name="next" size={18} /></button>}
    </div>
  );
}
