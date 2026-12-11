export const HL_COLORS = { yellow: "#facc15", green: "#4ade80", blue: "#60a5fa", pink: "#f472b6" } as const;
export type HlColor = keyof typeof HL_COLORS;
export const HL_NAMES = Object.keys(HL_COLORS) as HlColor[];

export interface Highlight {
  id: string; bookId: string; cfi: string; color: HlColor; text: string | null; note: string | null; createdAt: number; updatedAt: number;
}
/** A passage the reader has selected but not yet turned into a highlight. */
export interface Selection { cfi: string; text: string; doc: Document }
