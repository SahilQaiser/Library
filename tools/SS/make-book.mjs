#!/usr/bin/env node
// Builds the PDF and the EPUB of the book from two-can-play-full.md. Run it again whenever the .md gets more content.
//   node tools/SS/make-book.mjs            (writes tools/SS/out/Two Can Play.pdf and .epub)
//   node tools/SS/make-book.mjs --no-pdf   (EPUB only)  |  --no-epub  (PDF only)
// The .md is the source of truth. Chapters that only have the free first paragraph end with a "[MISSING TEXT]" line,
// which becomes a short italic note in the book. Needs Node 24 and Chrome or Edge (for the PDF) like tools/book-maker.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { deflateRawSync, crc32 } from "node:zlib";
import { createHash } from "node:crypto";
import { parseBook, smarten } from "../../src/web/lib/typeset.ts";

const here = dirname(fileURLToPath(import.meta.url));
const flags = new Set(process.argv.slice(2));
const meta = existsSync(join(here, "book.json")) ? JSON.parse(readFileSync(join(here, "book.json"), "utf8")) : {}; // title, author, subtitle
const TITLE = meta.title || "Two Can Play", AUTHOR = meta.author || "Rosa Kane";
const out = join(here, "out"); mkdirSync(out, { recursive: true });

// ---- 1. Markdown -> plain book text (what tools/book-maker understands) ----
const md = readFileSync(join(here, "two-can-play-full.md"), "utf8").replace(/\r\n?/g, "\n"); // an editor may save Windows line endings
const MISSING = "[Text missing. Only the first paragraph of this chapter is available so far.]";
const CUTOFF = "[Text missing. The rest of this chapter is not available yet.]";
const DAMAGED = "[Some letters or words are missing in the text below.]";
const NOTSTORY = "[This chapter was an author's note to readers and is not part of the story.]";
const body = md.slice(md.search(/^## Chapter 1\n/m));
const chapters = []; // { n, pov, paras: [{ text, missing }] }
const sp = body.split(/^## Chapter (\d+)\n/m);
for (let i = 1; i < sp.length; i += 2) {
  const n = sp[i], text = sp[i + 1]; const ch = { n: +n, pov: "", paras: [] };
  for (const raw of text.split(/\n\n+/)) {
    const p = raw.trim().replace(/\n/g, " ");
    if (!p || /^<!--[\s\S]*-->$/.test(p)) continue;
    if (/^> \*\*\[DAMAGED TEXT\]\*\*/.test(p)) { ch.paras.push({ text: DAMAGED, missing: true }); continue; }
    if (/^> \*\*\[NOT STORY\]\*\*/.test(p)) { ch.paras.push({ text: NOTSTORY, missing: true }); continue; }
    if (/^> \*\*\[MISSING TEXT\]\*\*/.test(p)) { ch.paras.push({ text: /Only the first paragraph/.test(p) ? MISSING : CUTOFF, missing: true }); continue; }
    const pov = p.match(/^\*([A-Za-z]+)\*$/); if (pov && !ch.paras.length && !ch.pov) { ch.pov = pov[1].toUpperCase(); continue; }
    ch.paras.push({ text: p.replace(/<!--[\s\S]*?-->/g, "").trim(), missing: false });
  }
  chapters.push(ch);
}
const txt = chapters.map((c) => [`Chapter ${c.n}`, c.pov, ...c.paras.map((p) => (p.missing ? `*${p.text}*` : p.text))].filter(Boolean).join("\n\n")).join("\n\n");
const txtPath = join(out, "two-can-play.txt"); writeFileSync(txtPath, txt + "\n");
const real = chapters.filter((c) => !c.paras.some((p) => p.missing)).length;
console.log(`${chapters.length} chapters (${real} with full text, ${chapters.length - real} with a gap marked).`);

// ---- 2. PDF, through the existing book-maker ----
if (!flags.has("--no-pdf")) {
  const pdf = join(out, `${TITLE}.pdf`);
  const r = spawnSync(process.execPath, [join(here, "..", "book-maker", "cli.mjs"), "build", txtPath, "--title", TITLE, "--author", AUTHOR, "--subtitle", meta.subtitle || "", "--out", pdf], { stdio: "inherit" });
  if (r.status !== 0) { console.error("PDF failed."); process.exitCode = 1; }
}

// ---- 3. EPUB 3 (a zip: mimetype first and stored, then the files) ----
if (!flags.has("--no-epub")) {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const inline = (s) => esc(smarten(s)).replace(/(^|[^\w*])\*([^*\n]+?)\*(?![\w*])/g, "$1<em>$2</em>");
  const xhtml = (title, inner) => `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en"><head><meta charset="utf-8"/><title>${esc(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body>${inner}</body></html>`;
  const files = [];
  const add = (name, data, store = false) => files.push({ name, data: Buffer.from(data, "utf8"), store });
  add("mimetype", "application/epub+zip", true);
  add("META-INF/container.xml", `<?xml version="1.0" encoding="utf-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  add("OEBPS/style.css", `body{font-family:Georgia,"Times New Roman",serif;line-height:1.5;margin:0 .6em}
h1.title{text-align:center;margin:30% 0 .2em;font-size:2em;letter-spacing:.08em;text-transform:uppercase;font-weight:400}
p.author{text-align:center;letter-spacing:.2em;text-transform:uppercase;font-size:.9em}
h2{text-align:center;font-weight:400;font-size:1.5em;letter-spacing:.1em;text-transform:uppercase;margin:2.5em 0 .3em;page-break-after:avoid}
p.pov{text-align:center;letter-spacing:.35em;text-transform:uppercase;font-size:.75em;margin:0 0 2em}
p{margin:0;text-indent:1.3em;text-align:justify}
p.first,h2+p,p.pov+p{text-indent:0}
p.missing{text-indent:0;text-align:center;margin-top:1.6em;color:#777;font-size:.85em}
p.brk{text-align:center;text-indent:0;margin:1em 0}`);
  add("OEBPS/title.xhtml", xhtml(TITLE, `<h1 class="title">${esc(TITLE)}</h1><p class="author">${esc(AUTHOR)}</p>`));
  const manifest = [], spine = [], nav = [];
  chapters.forEach((c) => {
    const id = `c${String(c.n).padStart(4, "0")}`;
    const paras = c.paras.map((p) => (p.missing ? `<p class="missing"><em>${esc(p.text)}</em></p>` : /^(?:[-–—*_=~•·]\s*){3,}$/.test(p.text) ? `<p class="brk">❦</p>` : `<p>${inline(p.text)}</p>`)).join("\n");
    add(`OEBPS/${id}.xhtml`, xhtml(`Chapter ${c.n}`, `<h2 id="top">Chapter ${c.n}</h2>${c.pov ? `<p class="pov">${esc(c.pov)}</p>` : ""}\n${paras}`));
    manifest.push(`<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`); spine.push(`<itemref idref="${id}"/>`);
    nav.push(`<li><a href="${id}.xhtml">Chapter ${c.n}</a></li>`);
  });
  add("OEBPS/nav.xhtml", xhtml("Contents", `<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>${nav.join("")}</ol></nav>`));
  const uid = "urn:uuid:" + createHash("sha1").update(`${TITLE}|${AUTHOR}`).digest("hex").replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, "$1-$2-4$3-8$4-$5"); // the same book keeps the same id
  add("OEBPS/content.opf", `<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">${uid}</dc:identifier><dc:title>${esc(TITLE)}</dc:title><dc:creator>${esc(AUTHOR)}</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, "Z")}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="style.css" media-type="text/css"/><item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>${manifest.join("")}</manifest><spine><itemref idref="title"/>${spine.join("")}</spine></package>`);

  // minimal zip writer
  const chunks = [], central = []; let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), crc = crc32(f.data), data = f.store ? f.data : deflateRawSync(f.data), method = f.store ? 0 : 8;
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(method, 8); h.writeUInt16LE(0, 10); h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(f.data.length, 22); h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(method, 10); c.writeUInt16LE(0, 12); c.writeUInt16LE(0x21, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(f.data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    chunks.push(h, name, data); central.push(c, name); offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  const epub = join(out, `${TITLE}.epub`); writeFileSync(epub, Buffer.concat([...chunks, cd, end]));
  console.log(`Wrote ${epub}`);
}
