import { makeZip } from "./zip";
import { planText, type Plan } from "./txtCore";
import { sha256 } from "./extract";

/** Section length choices on the Upload page (target words per section). */
export const SECTION_LENGTHS = { short: 1500, medium: 3000, long: 6000 } as const;
export type SectionLength = keyof typeof SECTION_LENGTHS;

export interface Converted { file: File; plan: Plan; title: string }

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const nice = (name: string) => {
  const t = name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim() || "Untitled";
  return /[A-Z]/.test(t) ? t : t.replace(/(^|\s)([a-z])/g, (_, sp, c) => sp + c.toUpperCase()); // "big story" -> "Big Story"
};
const XML = '<?xml version="1.0" encoding="utf-8"?>\n';
const blob = (s: string) => new Blob([s], { type: "text/plain" });

/**
 * Turn a plain-text file into an EPUB, right here in the browser. The result is deterministic (fixed dates, ids from the
 * text), so the same text file always gives the same EPUB and the duplicate check works as usual.
 */
export async function txtToEpub(file: File, length: SectionLength = "medium"): Promise<Converted> {
  const text = await file.text();
  if (!text.trim()) throw new Error("This text file is empty");
  const plan = planText(text, SECTION_LENGTHS[length]);
  const title = nice(file.name);
  const id = (await sha256(file)).slice(0, 32);
  const pad = (i: number) => String(i + 1).padStart(4, "0");

  const pages = plan.sections.map((s, i) => ({
    name: `OEBPS/s${pad(i)}.xhtml`, href: `s${pad(i)}.xhtml`, title: s.title,
    xhtml: `${XML}<html xmlns="http://www.w3.org/1999/xhtml" lang="en" xml:lang="en"><head><meta charset="utf-8"/><title>${esc(s.title)}</title><link rel="stylesheet" href="style.css"/></head><body>` +
      (plan.sections.length > 1 ? `<h2>${esc(s.title)}</h2>` : "") + s.paragraphs.map((p) => `<p>${esc(p)}</p>`).join("") + `</body></html>`,
  }));
  const opf = `${XML}<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="en"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">` +
    `<dc:identifier id="uid">urn:txt:${id}</dc:identifier><dc:title>${esc(title)}</dc:title><dc:language>en</dc:language><meta property="dcterms:modified">2000-01-01T00:00:00Z</meta></metadata>` +
    `<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="style.css" media-type="text/css"/>` +
    pages.map((p, i) => `<item id="s${pad(i)}" href="${p.href}" media-type="application/xhtml+xml"/>`).join("") + `</manifest>` +
    `<spine>${pages.map((_, i) => `<itemref idref="s${pad(i)}"/>`).join("")}</spine></package>`;
  const nav = `${XML}<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en"><head><meta charset="utf-8"/><title>Contents</title></head><body>` +
    `<nav epub:type="toc"><h1>Contents</h1><ol>${pages.map((p) => `<li><a href="${p.href}">${esc(p.title)}</a></li>`).join("")}</ol></nav></body></html>`;
  const css = "body{line-height:1.6}h2{font-size:1.3em;margin:0 0 1.2em}p{margin:0 0 .9em}";
  const container = `${XML}<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;

  const zip = await makeZip([
    { name: "mimetype", data: blob("application/epub+zip") }, // first, and stored as it is, as EPUB requires
    { name: "META-INF/container.xml", data: blob(container) },
    { name: "OEBPS/content.opf", data: blob(opf) },
    { name: "OEBPS/nav.xhtml", data: blob(nav) },
    { name: "OEBPS/style.css", data: blob(css) },
    ...pages.map((p) => ({ name: p.name, data: blob(p.xhtml) })),
  ], undefined, new Date(2000, 0, 1));
  return { file: new File([zip], `${title}.epub`, { type: "application/epub+zip" }), plan, title };
}
