/** The how-to guides, shown on the Help page. Add one here and in HowTo.tsx's `GUIDES` to publish a new guide. */
export interface HowTo { id: string; title: string; blurb: string }
export const HOWTOS: HowTo[] = [
  { id: "snap-quote", title: "Share a quote from a scanned book", blurb: "Scanned pages have no text to select, so snap the passage instead." },
];
