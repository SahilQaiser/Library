// Turns plain book text into a print-ready HTML book, with no AI involved: the same text always gives the same pages.
// The result is shown in a script-less sandboxed preview and saved as a PDF from the browser's print window.

export const PAGE_SIZES = { A4: "A4", A5: "A5", Letter: "letter", Trade: "6in 9in" } as const;
export type PageSize = keyof typeof PAGE_SIZES;

export type Block =
  | { t: "heading"; kicker: string; name: string; pov?: string }
  | { t: "break" }
  | { t: "p"; text: string; cap: boolean; open: boolean }; // cap: drop cap (chapter opening); open: no first-line indent

/** Straight quotes and typewriter dashes become proper typography. Text that is already curly is left alone. */
export function smarten(s: string): string {
  return s
    .replace(/\.\.\./g, "…")
    .replace(/\s?--\s?/g, "—")
    .replace(/(^|[\s(\[{\u2014\u2013-])"/g, "$1\u201C").replace(/"/g, "\u201D")
    .replace(/(^|[\s(\[{\u2014\u2013-])'/g, "$1\u2018").replace(/'/g, "\u2019");
}

const BREAK = /^(?:[-–—*_=~•·]\s*){3,}$|^❦+$/;
const CHAPTER = /^chapter\s+(\S.{0,58})$/i;
/** "CELESTE": a short all-capitals line right under a chapter heading names whose point of view the chapter is told from. */
const POV = /^[A-Z][A-Z'’\-]*(?: [A-Z][A-Z'’\-]*){0,2}$/;
const NAMED = /^(prologue|epilogue|preface|foreword|afterword|introduction|acknowledg(?:e)?ments|part\s+\S.{0,40})$/i;

/** Splits the text into chapter headings, scene breaks and paragraphs. */
export function parseBook(text: string): Block[] {
  const blocks: Block[] = [];
  let fresh = false; // the next paragraph opens a chapter
  let after = false; // the next paragraph follows a heading or break
  for (const raw of text.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/)) {
    const para = raw.split("\n").map((l) => l.trim()).filter(Boolean).join(" ").trim();
    if (!para) continue;
    const last = blocks[blocks.length - 1];
    if (fresh && last?.t === "heading" && !last.pov && POV.test(para) && para.length <= 30) { last.pov = para; continue; }
    const md = para.match(/^#{1,3}\s*(.+)$/);
    const head = md ? md[1]!.trim() : para.length <= 70 && (CHAPTER.test(para) || NAMED.test(para)) ? para : null;
    if (head) {
      const ch = head.match(CHAPTER);
      if (ch) {
        const m = ch[1]!.match(/^(\S+?)\s*[:.\-–—]\s*(.+)$/); // "12: The Rain"
        blocks.push({ t: "heading", kicker: "Chapter", name: m ? `${m[1]}\u2003${m[2]}` : ch[1]! });
      } else blocks.push({ t: "heading", kicker: "", name: head });
      fresh = after = true;
      continue;
    }
    if (BREAK.test(para)) { if (blocks.length && blocks[blocks.length - 1]!.t !== "break") blocks.push({ t: "break" }); after = true; fresh = false; continue; }
    blocks.push({ t: "p", text: para, cap: fresh, open: after });
    fresh = after = false;
  }
  return blocks;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** *italic* (not the censoring stars in words like p**n). */
const italics = (s: string) => s.replace(/(^|[^\w*])\*([^*\n]+?)\*(?![\w*])/g, "$1<em>$2</em>");
const inline = (s: string) => italics(esc(smarten(s)));

export interface BookOptions { title: string; author: string; text: string; size: PageSize; subtitle?: string; lang?: string }

export function buildBookHtml(o: BookOptions): string {
  const title = o.title.trim() || "Untitled", author = o.author.trim();
  const blocks = parseBook(o.text);
  const body: string[] = [];
  let open = false;
  const close = () => { if (open) body.push("</section>"); open = false; };
  for (const b of blocks) {
    if (b.t === "heading") {
      close(); open = true;
      body.push(`<section class="chapter"><header>${b.kicker ? `<div class="kicker">${esc(b.kicker)}</div>` : ""}<h2>${esc(smarten(b.name))}</h2>${b.pov ? `<div class="pov">${esc(b.pov)}</div>` : ""}<div class="orn">❦</div></header>`);
    } else {
      if (!open) { body.push('<section class="chapter plain">'); open = true; }
      body.push(b.t === "break" ? '<div class="brk">❦</div>' : `<p class="${b.cap ? "cap" : b.open ? "open" : ""}">${inline(b.text)}</p>`);
    }
  }
  close();
  const wide = o.size === "A4" || o.size === "Letter";
  return `<!DOCTYPE html><html lang="${esc(o.lang || "en")}"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page{size:${PAGE_SIZES[o.size]};margin:.85in .8in 1in;
 @bottom-center{content:counter(page);font:9.5pt Georgia,"Times New Roman",serif;color:#555}}
@page title{@bottom-center{content:none}}
*{box-sizing:border-box}
html{font-family:Georgia,"Iowan Old Style","Palatino Linotype","Book Antiqua",serif;color:#1e1b1a;font-size:${wide ? 12 : 11}pt;line-height:1.5;hyphens:auto;-webkit-hyphens:auto;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0}
.title{page:title;break-after:page;text-align:center;padding-top:2.3in}
.title .rule{width:1.1in;height:1px;background:#6b1f2f;margin:0 auto}
.title h1{font-weight:400;font-size:2.5em;letter-spacing:.14em;line-height:1.2;margin:.9em 0 .3em;text-transform:uppercase}
.title .sub{font-size:.8em;letter-spacing:.35em;text-transform:uppercase;color:#6b1f2f;margin:1em 0 0}
.title .by{margin-top:2.6in;font-size:1em;letter-spacing:.3em;text-transform:uppercase}
.chapter{page:chapter;break-before:page}
.chapter.plain{page:auto;break-before:auto}
.chapter header{text-align:center;margin:1.5in 0 2.1em;break-after:avoid}
.kicker{font-size:.75em;letter-spacing:.38em;text-transform:uppercase;color:#6b1f2f}
.chapter h2{font-weight:400;font-size:1.9em;letter-spacing:.1em;margin:.25em 0 .1em;text-transform:uppercase;line-height:1.2}
.pov{font-size:.8em;letter-spacing:.45em;text-transform:uppercase;margin:.9em 0 .5em;padding-left:.45em}
.orn{color:#6b1f2f;font-size:1em}
p{margin:0;text-indent:1.4em;text-align:justify;orphans:2;widows:2}
p.open,p.cap{text-indent:0}
p.cap::first-letter{float:left;font-size:3.3em;line-height:.82;padding:.06em .09em 0 0;color:#6b1f2f}
.brk{text-align:center;color:#6b1f2f;margin:1.1em 0;break-inside:avoid;break-after:avoid}
</style></head><body>
<section class="title"><div class="rule"></div><h1>${esc(title)}</h1>${o.subtitle?.trim() ? `<div class="sub">${esc(o.subtitle.trim())}</div>` : ""}${author ? `<div class="by">${esc(author)}</div>` : ""}</section>
${body.join("\n")}
</body></html>`;
}
