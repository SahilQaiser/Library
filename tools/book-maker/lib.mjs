// The thinking parts of the book maker, kept free of image and OCR libraries so they can be tested on their own.

/** A lone capital T before a lowercase word is Tesseract misreading the pronoun "I" ("T am sorry"). */
export function fixText(s) {
  return s
    .replace(/(^|[\s"“‘'(])T(?= [a-z])/g, "$1I")
    .replace(/[ \t]+/g, " ")
    .replace(/ +\n/g, "\n")
    .trim();
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const DASHES = /^[\s\-–—_=~*•·.]{1,12}$/; // a "line" Tesseract made out of a rule or ornament, not words

/**
 * Lines (with their position on the page) plus the scene-break marks found in the picture become paragraphs.
 * A paragraph ends where the gap to the next line is clearly bigger than the usual gap between lines of one paragraph.
 * lines: [{ y0, y1, text }]   rules: [{ y }]
 */
export function paragraphs(lines, rules = []) {
  const real = lines.filter((l) => l.text.trim() && !DASHES.test(l.text.trim()))
    .filter((l) => !rules.some((r) => r.y >= l.y0 - 4 && r.y <= l.y1 + 4)); // a rule Tesseract also saw as text
  const events = [...real.map((l) => ({ k: "line", y: l.y0, l })), ...rules.map((r) => ({ k: "rule", y: r.y }))].sort((a, b) => a.y - b.y);
  const gaps = [];
  for (let i = 1; i < real.length; i++) { const g = real[i].y0 - real[i - 1].y1; if (g > 0) gaps.push(g); }
  // The usual gap between two lines of one paragraph is the small end of all the gaps (many paragraphs are a single line,
  // so the middle value would be a paragraph gap). Take a low percentile, ignoring tiny measuring noise.
  const sorted = gaps.filter((g) => g >= 3).sort((a, b) => a - b);
  const within = sorted.length ? sorted[Math.floor(sorted.length * 0.1)] : 12;
  const limit = within * 1.9 + 4; // a paragraph gap is about three times the line gap, so this sits well between the two
  const out = [];
  let cur = [], prev = null;
  const flush = () => { if (cur.length) out.push(cur.join(" ")); cur = []; };
  for (const e of events) {
    if (e.k === "rule") { flush(); if (out[out.length - 1] !== "---") out.push("---"); prev = null; continue; }
    if (prev && e.l.y0 - prev.y1 > limit) flush();
    cur.push(e.l.text.trim()); prev = e.l;
  }
  flush();
  return out.join("\n\n");
}

/**
 * Looks for thin horizontal marks on their own (a "---" scene break). rows[y] = { count, min, max } of the dark pixels in that row.
 * Text is at least ~15 px tall; a dash line is only a few rows high.
 */
export function findRules(rows, width) {
  const found = [];
  let y = 0;
  while (y < rows.length) {
    if (!rows[y].count) { y++; continue; }
    let end = y, min = rows[y].min, max = rows[y].max;
    while (end + 1 < rows.length && rows[end + 1].count) { end++; min = Math.min(min, rows[end].min); max = Math.max(max, rows[end].max); }
    const height = end - y + 1, w = max - min + 1;
    if (height <= 7 && w >= 24 && w <= width * 0.45) found.push({ y: Math.round((y + end) / 2), y0: y, y1: end });
    y = end + 1;
  }
  return found;
}

/** Where to cut a tall picture: on a blank row near the target height, never through a line of text. */
export function cutRows(blank, target = 2200, search = 700) {
  const cuts = [0];
  while (blank.length - cuts[cuts.length - 1] > target * 1.3) {
    const from = cuts[cuts.length - 1];
    let cut = from + target;
    for (let y = from + target; y > from + target - search; y--) if (blank[y] && blank[y - 1] && blank[y + 1]) { cut = y; break; }
    cuts.push(cut);
  }
  cuts.push(blank.length);
  return cuts;
}

/** Joins the text of two screenshots; a paragraph that was cut by the screen edge is stitched back together. */
export function joinParts(prev, next) {
  if (!prev.trim()) return next.trim();
  if (!next.trim()) return prev.trim();
  const last = prev.trimEnd().split(/\n\n/).pop() ?? "";
  if (last !== "---" && !/^(chapter\b|#)/i.test(last) && !/[.!?…"”’)]$/.test(last) && /^[a-z]/.test(next.trimStart())) return `${prev.trimEnd()} ${next.trimStart()}`;
  return `${prev.trimEnd()}\n\n${next.trimStart()}`;
}
