// Several chapter files (.md / .txt) become one book text: each file is one chapter, numbered from its file name.
// The result goes through the same typesetter as the rest of the book maker, so it comes out as one properly formatted PDF.

export interface ChapterFile { name: string; text: string }
export interface ChapterInfo { file: string; number: string; title: string; pov: string; words: number; guessed: boolean }

/** The first number in the file name ("chapter12.md", "012-rain.txt", "Ch 3.md"); null when there isn't one. */
export function numberFromName(name: string): string | null {
  const m = name.replace(/\.[^.]+$/, "").match(/\d+(?:\.\d+)?/);
  return m ? String(Number(m[0])) : null;
}

/** Light Markdown clean-up: the typesetter understands *italics*, paragraphs, and --- scene breaks, so the rest is flattened. */
export function flattenMarkdown(s: string): string {
  return s.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "")
    .replace(/```[^\n]*\n?/g, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*\*|___)(.+?)\1/g, "*$2*").replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, "$1*$2*")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/^>\s?/gm, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+(?=\S)/gm, "")
    .replace(/^#{4,6}\s*/gm, "");
}

/** Pulls a leading title line off a chapter ("# The Rain", "Chapter 12: The Rain", "Chapter 12") and returns what's left. */
export function splitTitle(text: string): { title: string; body: string } {
  const lines = text.trim().split("\n");
  const first = (lines[0] ?? "").trim();
  const md = first.match(/^#{1,3}\s*(.+)$/);
  let head = md ? md[1]!.trim() : /^chapter\b/i.test(first) && first.length <= 70 ? first : "";
  if (!head) return { title: "", body: text.trim() };
  head = head.replace(/^chapter\s+[^\s:.\-–—]+\s*(?:[:.\-–—]\s*)?/i, "").trim(); // drop "Chapter 12:" and keep "The Rain"
  return { title: head.replace(/^[:.\-–—\s]+/, ""), body: lines.slice(1).join("\n").trim() };
}

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** Chapters in number order (file-name order when there are no numbers). Returns the book text plus a summary for checking. */
export function chaptersToText(files: ChapterFile[]): { text: string; chapters: ChapterInfo[] } {
  const rows = files.map((f, i) => ({ f, i, n: numberFromName(f.name) }));
  rows.sort((a, b) => (a.n !== null && b.n !== null && Number(a.n) !== Number(b.n)) ? Number(a.n) - Number(b.n) : natural(a.f.name, b.f.name));
  const chapters: ChapterInfo[] = [], parts: string[] = [];
  const used = new Set<string>();
  let next = 1;
  for (const { f, n } of rows) {
    let number = n, guessed = false;
    if (number === null || used.has(number)) { while (used.has(String(next))) next++; number = String(next); guessed = true; }
    used.add(number);
    const { title, body } = splitTitle(flattenMarkdown(f.text));
    parts.push(`Chapter ${number}${title ? `: ${title}` : ""}\n\n${body}`);
    chapters.push({ file: f.name, number, title, pov: body.split(/\n[ \t]*\n/, 1)[0]!.trim().match(/^[A-Z][A-Z'’\-]*(?: [A-Z][A-Z'’\-]*){0,2}$/)?.[0] ?? "", words: (body.match(/\S+/g) ?? []).length, guessed });
  }
  return { text: parts.join("\n\n"), chapters };
}
