/** Line icons for the reader's controls. They draw the same on every device, unlike the ☰ ⌕ ★ ✕ glyphs they replace. */
const PATHS = {
  back: "M19 12H5m6-6l-6 6 6 6",
  bookmark: "M6 3h12v18l-6-4.5L6 21z",
  search: "M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-4.5-4.5",
  contents: "M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01",
  fullscreen: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  prev: "M15 18l-6-6 6-6",
  next: "M9 18l6-6-6-6",
  close: "M6 6l12 12M18 6L6 18",
  snap: "M6 2v14a2 2 0 002 2h14M2 6h14a2 2 0 012 2v14",
} as const;
export type ReaderIconName = keyof typeof PATHS;

export function RIcon({ name, size = 20, filled = false }: { name: ReaderIconName; size?: number; filled?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="pointer-events-none">
      <path d={PATHS[name]} />
    </svg>
  );
}
