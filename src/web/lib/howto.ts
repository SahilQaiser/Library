/** The how-to guides, shown on the Help page. Add one here and in HowTo.tsx's `GUIDES` to publish a new guide. */
export interface HowTo { id: string; title: string; blurb: string }
export const HOWTOS: HowTo[] = [
  { id: "snap-quote", title: "Share a quote from a scanned book", blurb: "Scanned pages have no text to select, so snap the passage instead." },
  { id: "text-quote", title: "Share a quote from text", blurb: "Turn words you select in an epub or a text PDF into a picture to share." },
  { id: "year-picture", title: "Make a picture of your year with AI", blurb: "Turn your year in reading into a poster you can save and share." },
  { id: "guest-share", title: "Share a book with a guest", blurb: "Send one person a link to read a single book, with no account needed." },
  { id: "read-offline", title: "Read without a network", blurb: "Save a book on your device so it opens with no connection." },
];
