// Fix a partial book: add missing text (pasted, or read from screenshots) to the end of one chapter, or replace the chapter.
// Pure functions, shared by the admin page and the worker (the worker uses chapterMeta to label each chapter it saves).
// A chapter body is Markdown without its "## Chapter n" line: an optional "*Pov*" line, paragraphs, and "> **[MISSING TEXT]** ..." notes.

export const MARK_CUT = "> **[MISSING TEXT]** The rest of this chapter is missing from our source: the saved page was cut off partway by the site's security check, so the text above stops where the page stopped.";

export type ChapterStatus = "full" | "cut-off" | "preview-only" | "damaged" | "note";
export interface ChapterMeta { status: ChapterStatus; words: number; pov: string | null }
export interface Spot { kind: string; text: string }

/** Straight quotes, three dots and plain dashes, so text from screenshots matches the rest of the book. */
export const norm = (t: string) => t.replace(/[\u201C\u201D\u201E\u2033]/g, '"').replace(/[\u2018\u2019\u2032]/g, "'").replace(/\u2026/g, "...").replace(/[\u2013\u2014]/g, "-").replace(/\u00A0/g, " ");
/** Curly quotes and apostrophes to straight ones (the book is kept with straight quotes; the typesetter makes them curly when it prints). */
export const straightQuotes = (t: string) => t.replace(/[\u201C\u201D\u201E\u2033]/g, '"').replace(/[\u2018\u2019\u201A\u2032]/g, "'");
const words = (t: string) => t.match(/\S+/g) ?? [];
const wkey = (w: string) => w.toLowerCase().replace(/[^a-z0-9]/g, "");
export const endsClean = (t: string) => /[.!?]["')\]]*$/.test(t.trim());
const quotes = (s: string) => (s.match(/"/g) ?? []).length;

/** What kind of chapter this is, from the notes in it. A chapter with no note is complete. */
export function chapterMeta(body: string): ChapterMeta {
  const status: ChapterStatus = /\[NOT STORY\]/.test(body) ? "note"
    : /\[DAMAGED TEXT\]/.test(body) ? "damaged"
    : /\[MISSING TEXT\]/.test(body) ? (/Only the first paragraph above/.test(body) ? "preview-only" : "cut-off")
    : "full";
  const story = body.replace(/<!--[\s\S]*?-->/g, "").replace(/^>.*$/gm, "").replace(/^\*[^*\n]+\*$/gm, "");
  return { status, words: words(story).length, pov: body.match(/^\*([A-Za-z][A-Za-z .'-]*)\*$/m)?.[1] ?? null };
}
export const needsText = (s: ChapterStatus) => s === "cut-off" || s === "preview-only" || s === "damaged";

/** A book file with "## Chapter n" headings: what came before the first one, then each chapter's number and body. */
export function parseBookMd(md: string): { intro: string; chapters: { n: number; body: string }[] } {
  const parts = md.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/^## Chapter (\d+)[^\n]*\n/m);
  const chapters: { n: number; body: string }[] = [];
  for (let i = 1; i < parts.length; i += 2) chapters.push({ n: Number(parts[i]), body: parts[i + 1]!.trim() });
  return { intro: (parts[0] ?? "").trim(), chapters };
}
export function buildBookMd(b: { title: string; author: string; intro: string }, chapters: { n: number; body: string }[]): string {
  const head = b.intro.trim() || `# ${b.title}\n\n**${b.author}**`;
  return `${head}\n\n${chapters.map((c) => `## Chapter ${c.n}\n\n${c.body.trim()}\n`).join("\n")}`;
}

/** Paragraphs from pasted or screenshot text: straight quotes, lines that only wrapped are joined, a sentence the image split in two is joined. */
export function paragraphsOf(text: string): string[] {
  const ps = norm(text).replace(/\r\n?/g, "\n").split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
  const out: string[] = [];
  for (const p of ps) {
    const prev = out[out.length - 1];
    if (prev !== undefined && !endsClean(prev) && /^[a-z]/.test(p) && !prev.startsWith(">")) out[out.length - 1] = prev + " " + p; else out.push(p);
  }
  return out;
}

/** Splits a chapter body into its leading POV line, its story paragraphs and nothing else (the "> **[...]**" notes are dropped). */
export function splitBody(body: string): { lead: string[]; story: string[] } {
  const lead: string[] = [], story: string[] = [];
  for (const b of body.trim().split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean)) {
    if (/^>\s*\*\*\[/.test(b)) continue;
    if (/^\*[^*\n]+\*$/.test(b) && !story.length) lead.push(b); else story.push(b);
  }
  return { lead, story };
}

/** Where the end of `a` sits inside `b`: the word position in b to carry on after, or null when b does not repeat the end of a. */
export function overlapFrom(a: string, b: string): number | null {
  const aw = words(norm(a)).map(wkey), bw = words(norm(b)).map(wkey), N = Math.min(8, aw.length);
  if (N < 5) return null;
  const tail = aw.slice(-N);
  let best = -1, bestScore = 0;
  for (let p = 0; p + N <= bw.length; p++) { let s = 0; for (let k = 0; k < N; k++) if (bw[p + k] === tail[k]) s++; if (s > bestScore) { bestScore = s; best = p; } }
  if (bestScore >= Math.min(6, N)) return best + N;
  const t5 = aw.slice(-5);
  for (let p = bw.length - 5; p >= 0; p--) { let s = 0; for (let k = 0; k < 5; k++) if (bw[p + k] === t5[k]) s++; if (s === 5) return p + 5; }
  return null;
}
/** True when `b` begins the way `a` does (the new text holds the whole chapter, not just its end). */
export function startMatches(a: string, b: string): boolean {
  const aw = words(norm(a)).map(wkey).slice(0, 10), bw = words(norm(b)).map(wkey);
  if (aw.length < 10) return false;
  for (let p = 0; p < Math.min(8, bw.length - 10); p++) { let s = 0; for (let k = 0; k < 10; k++) if (bw[p + k] === aw[k]) s++; if (s >= 7) return true; }
  return false;
}
/** The paragraphs of `ps` from word position `cut` on (the first may be only the rest of a paragraph). */
export function tailParas(ps: string[], cut: number): string[] {
  let seen = 0; const res: string[] = [];
  for (const p of ps) {
    const w = words(p), n = w.length;
    if (seen + n <= cut) { seen += n; continue; }
    if (seen >= cut) res.push(p);
    else { const rest = w.slice(cut - seen).join(" "); if (rest) res.push(rest); }
    seen += n;
  }
  return res;
}
/** A speech that runs over several paragraphs: when the paragraph before has no closing quote, this one needs an opening quote. */
export function quoteFix(story: string[], add: string[]): string[] {
  let prev = story[story.length - 1] ?? "";
  return add.map((p) => { const fixed = quotes(prev) % 2 === 1 && !p.startsWith('"') ? '"' + p : p; prev = fixed; return fixed; });
}

const ctx = (p: string, i: number) => p.slice(Math.max(0, i - 25), i + 45).replace(/\s+/g, " ");
/** Places in new text worth a second look (typical screenshot-reading slips). */
export function spotsIn(paras: string[]): Spot[] {
  const out: Spot[] = [];
  paras.forEach((p, i) => {
    for (const m of p.matchAll(/\b[a-z]+[A-Z][A-Za-z]*\b|\b[A-Z]{2,}[a-z]+\b/g)) out.push({ kind: "capital inside a word", text: ctx(p, m.index!) });
    for (const m of p.matchAll(/[a-z]{3,}[.!?] [a-z]/g)) out.push({ kind: "sentence starts with a small letter", text: ctx(p, m.index!) });
    for (const m of p.matchAll(/\b(\w+) \1\b/gi)) if (!/^(that|had|very|so|no|yes|ha|now)$/i.test(m[1]!)) out.push({ kind: "repeated word", text: ctx(p, m.index!) });
    for (const m of p.matchAll(/"[A-Za-z]/g)) if (quotes(p.slice(0, m.index!)) % 2 === 1) out.push({ kind: "closing quote stuck to the next word", text: ctx(p, m.index!) });
    if (/\[unreadable\]/i.test(p)) out.push({ kind: "the picture was unreadable here", text: ctx(p, p.search(/\[unreadable\]/i)) });
    if (i < paras.length - 1 && !/[.!?"')\]]$/.test(p)) out.push({ kind: "paragraph without a full stop at the end", text: ctx(p, Math.max(0, p.length - 50)) });
  });
  return out;
}

export type Merge =
  | { ok: true; how: "append" | "replace"; body: string; added: number; cutOff: boolean; newText: string; spots: Spot[] }
  | { ok: false; reason: "empty" | "note" | "no-overlap" | "nothing-new"; message: string };

/**
 * Adds `text` to a chapter. Automatic: if the text repeats the end of what we have, only the new part is added; if it starts like the chapter
 * does, it replaces the chapter. `force` skips the checks ("append" adds it all after the end, "replace" swaps the whole story).
 * `cutOff` keeps the missing-text note (default: kept when the new text stops without a full stop).
 */
export function mergeText(body: string, text: string, o: { force?: "append" | "replace"; cutOff?: boolean } = {}): Merge {
  const shot = paragraphsOf(text);
  if (!shot.length) return { ok: false, reason: "empty", message: "There is no text to add." };
  if (chapterMeta(body).status === "note") return { ok: false, reason: "note", message: "This chapter is marked as an author's note, not story." };
  const { lead, story } = splitBody(body);
  const ours = story.join("\n\n"), joined = shot.join("\n\n");
  let how: "append" | "replace", added: string[];
  if (o.force === "replace" || words(ours).length < 12) { how = "replace"; added = shot; }
  else if (o.force === "append") { how = "append"; added = quoteFix(story, shot); }
  else {
    const cut = overlapFrom(ours, joined);
    if (cut !== null) {
      how = "append"; added = quoteFix(story, tailParas(shot, cut));
      if (!added.length) return { ok: false, reason: "nothing-new", message: "That text ends where the chapter already ends, so there is nothing new in it." };
    } else if (startMatches(ours, joined)) { how = "replace"; added = shot; }
    else return { ok: false, reason: "no-overlap", message: "That text does not continue from where the chapter stops, and does not start like the chapter either. Check the chapter number, or choose how to add it." };
  }
  const cutOff = o.cutOff ?? !endsClean((added[added.length - 1] ?? shot[shot.length - 1])!);
  const paras = how === "replace" ? lead.concat(added) : lead.concat(story, added);
  const out = paras.join("\n\n") + (cutOff ? "\n\n" + MARK_CUT : "");
  const newText = added.join("\n\n");
  const gain = words(paras.join(" ")).length - words(lead.concat(story).join(" ")).length; // net new words in the chapter
  return { ok: true, how, body: out, added: gain, cutOff, newText, spots: spotsIn(added) };
}
