/** Small line icons for a book's status. Drawn the same on every device (emoji are not), and named for screen readers and touch (a tooltip needs a mouse). */
const PATHS = {
  premium: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z",
  private: "M5 11h14v10H5zM8 11V7a4 4 0 018 0v4",
  offline: "M12 3v12m0 0l-4-4m4 4l4-4M4 21h16",
  shared: "M17 21v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M10 11a4 4 0 100-8 4 4 0 000 8zM21 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8",
} as const;
export type StatusKind = keyof typeof PATHS;

export const STATUS_LABEL: Record<StatusKind, string> = { premium: "Premium members only", private: "Restricted to selected people", offline: "Saved for offline reading", shared: "Shared with you" };

export function StatusIcon({ kind, size = 14, label }: { kind: StatusKind; size?: number; label?: string }) {
  return (
    <>
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="inline-block align-[-2px]" aria-hidden><path d={PATHS[kind]} /></svg>
      <span className="sr-only">{label ?? STATUS_LABEL[kind]}</span>
    </>
  );
}
