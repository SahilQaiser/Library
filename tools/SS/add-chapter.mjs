#!/usr/bin/env node
// Fills in a chapter of two-can-play-full.md from a chapter page of another site (one that serves the text in the page itself).
//   node tools/SS/add-chapter.mjs 65 "https://novelowen.com/n/.../chapter-65-i-stopped-for-your-sake"
//   DRY=1 ...   shows what would change and changes nothing
// What it does: downloads the page, takes the story paragraphs, then lines the new text up with the text we already have for that chapter.
// If our text is a start or a cut-off piece of it, only the missing tail is added (and the [MISSING TEXT] note is removed);
// if nothing lines up, it stops and changes nothing, so a wrong page can never overwrite good text.
// Some pages have lost letters or words. That text is still added, but behind a visible [DAMAGED TEXT] marker, and the chapter is listed in the
// metadata file under damagedChapters, so the worst ones can be fixed first when a better source turns up.
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const { parse } = createRequire(join(here, "..", "book-maker", "package.json"))("node-html-parser"); // already installed for tools/book-maker
const [chapterArg, url] = process.argv.slice(2), dry = !!process.env.DRY;
const n = Number(chapterArg);
if (!n || !/^https?:\/\//.test(url ?? "")) { console.error('Usage: node tools/SS/add-chapter.mjs <chapter number> "<page url>"'); process.exit(1); }
const mdPath = join(here, "two-can-play-full.md");
const die = (m) => { console.error(m); process.exit(1); };

// ---- 1. the new text ----
const res = await fetch(url.replace(/[?&]_rsc=[^&]*/, ""), { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(40000) }).catch((e) => die(`Couldn't fetch the page: ${e.message}`));
if (!res.ok) die(`The page answered ${res.status}.`);
const box = parse(await res.text()).querySelectorAll("div").find((d) => /font-read/.test(d.getAttribute("class") ?? "") && d.querySelector("p"));
if (!box) die("No story text found in that page (is the chapter locked, or is the page built differently?).");
const paras = box.querySelectorAll("p").map((p) => p.text.replace(/\s+/g, " ").trim()).filter(Boolean);
if (paras.length && /^[A-Z]{3,}(?: [A-Z]{3,})? /.test(paras[0])) paras[0] = paras[0].replace(/^[A-Z]{3,}(?: [A-Z]{3,})? /, ""); // a point-of-view name at the start
const text = paras.join(" ")
  .replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/…/g, "...").replace(/[—–]/g, " - ")
  .replace(/([.!?,])"(?=[A-Za-z])/g, '$1" ')          // this kind of page often drops the space after a closing quote
  .replace(/\s+/g, " ").trim();
const newWords = text.split(" ");

// ---- 2. what we have: the story paragraphs before the first [MISSING TEXT] / [DAMAGED TEXT] note ----
const md = readFileSync(mdPath, "utf8").replace(/\r\n?/g, "\n"), sp = md.split(/^## Chapter (\d+)\n/m);
const at = sp.indexOf(String(n)); if (at < 0) die(`Chapter ${n} isn't in the book file.`);
const lines = sp[at + 1].trim().split("\n\n"), pov = /^\*[A-Za-z]+\*$/.test(lines[0]) ? lines.shift() : "";
if (lines.some((l) => l.startsWith("> **[NOT STORY]**"))) die(`Chapter ${n} is marked as an author's note, not story. Not touching it.`);
const noteAt = lines.findIndex((l) => /^> \*\*\[(MISSING|DAMAGED) TEXT\]\*\*/.test(l));
const keep = (noteAt >= 0 ? lines.slice(0, noteAt) : lines).filter((l) => !l.startsWith(">"));
const norm = (w) => w.toLowerCase().replace(/[^a-z0-9]/g, "");
const haveWords = keep.join(" ").split(/\s+/).filter(Boolean);

// ---- 3. line them up: where does our text end inside the new text? ----
let cut = -1, how = "";
if (haveWords.length >= 12) {
  const anchor = haveWords.slice(-8).map(norm);
  let best = 0;
  for (let j = 7; j < newWords.length; j++) { let s = 0; for (let k = 0; k < 8; k++) if (norm(newWords[j - 7 + k]) === anchor[k]) s++; if (s > best) { best = s; cut = j + 1; } }
  if (best < 6) cut = -1; else how = `our last 8 words match the new text (${best}/8)`;
  // the start must agree too, otherwise this is a different chapter
  const head = haveWords.slice(0, 10).map(norm), nh = newWords.slice(0, 10).map(norm);
  if (cut >= 0 && head.filter((w, k) => w === nh[k]).length < 6) { cut = -1; how = ""; }
}
if (cut < 0) die(`Couldn't line the new text up with what we have for chapter ${n}, so nothing was changed.`);
const tail = newWords.slice(cut).join(" ");
console.log(`Chapter ${n}: we have ${haveWords.length} words, the page has ${newWords.length}; ${how}. New words to add: ${tail ? tail.split(" ").length : 0}.`);
if (!tail) { console.log("The page has nothing beyond what we have."); process.exit(0); }

// Some pages have lost letters and words (a sentence that starts in lower case, "He se my clothes"): keep the text, but mark it.
const tailWords = tail.split(" ").length, lowerStarts = [...tail.matchAll(/(?<!\.\.|\b[A-Z][a-z]?|\betc)[.!?]["']? ([a-z][a-z']*)/g)];
const damaged = lowerStarts.length >= 3 && (lowerStarts.length / tailWords) * 100 >= 0.8;
if (damaged) {
  console.log(`WARNING: the new text looks damaged (${lowerStarts.length} sentences start in lower case in ${tailWords} words, which points to lost words or letters). It will be added behind a [DAMAGED TEXT] marker. For example:`);
  for (const m of lowerStarts.slice(0, 5)) console.log("   ..." + tail.slice(Math.max(0, m.index - 30), m.index + 40).replace(/\s+/g, " ") + "...");
}
const complete = /[.!?]["']?$/.test(tail);
console.log(`The new text ${complete ? "ends at the end of a sentence" : "does not end at a sentence end, so it may be cut off too"}.`);

// ---- 4. paragraphs for the new tail (same rules as the rest of the book) ----
const startsQuote = (u) => /^"[A-Za-z'.]/.test(u), endsQuote = (u) => /[.!?,…]"$/.test(u);
const units = (t) => t.split(/(?<=[.!?]"?)\s+(?=["A-Z*'])/).map((s) => s.trim()).filter(Boolean);
function split(p) {
  const us = units(p), out = []; let cur = "";
  us.forEach((u, i) => { if (!cur) { cur = u; return; } const prev = us[i - 1]; let brk;
    if (startsQuote(u)) brk = endsQuote(prev) ? true : cur.length >= 180; else if (endsQuote(prev)) brk = cur.length >= 260; else brk = cur.length >= 520;
    if (brk) { out.push(cur); cur = u; } else cur += " " + u; });
  if (cur) out.push(cur); return out;
}
const MARK = "> **[MISSING TEXT]** The rest of this chapter is missing from our source: the saved page was cut off partway by the site's security check, so the text above stops where the page stopped.";
const DAMAGE = `> **[DAMAGED TEXT]** From here on, the text in our source has lost letters or words (about ${lowerStarts.length} spots). Fix this chapter first when a better source is found.`;
const newBody = [pov, ...keep, ...(damaged ? [DAMAGE] : []), ...split(tail), ...(complete ? [] : [MARK])].filter(Boolean).join("\n\n") + "\n\n";
if (dry) { console.log("[dry run] nothing written. The added part would read:\n\n" + split(tail).join("\n\n").slice(0, 700)); process.exit(0); }
mkdirSync(join(here, "out"), { recursive: true });
copyFileSync(mdPath, join(here, "out", "two-can-play-full.before-add-chapter.md"));
sp[at + 1] = newBody;
let out = ""; for (let k = 0; k < sp.length; k++) out += k % 2 === 1 ? `## Chapter ${sp[k]}\n` : sp[k];
writeFileSync(mdPath, out);

// keep the metadata file in step
try {
  const metaPath = join(here, "two-can-play-full.meta.json"), meta = JSON.parse(readFileSync(metaPath, "utf8")), host = new URL(url).hostname;
  const ch = meta.chapters?.find((c) => c.n === n);
  if (ch) { ch.status = damaged ? "damaged" : complete ? "full" : "cut-off"; ch.words = newBody.split(/\s+/).filter((w) => w && !w.startsWith(">") && !w.startsWith("**")).length; }
  meta.damagedChapters = (meta.damagedChapters ?? []).filter((d) => d.chapter !== n);
  if (damaged) meta.damagedChapters.push({ chapter: n, source: host, suspiciousSpots: lowerStarts.length, note: "text kept, marked [DAMAGED TEXT]; fix first when a better source is found" });
  meta.damagedChapters.sort((a, b) => a.chapter - b.chapter);
  meta.otherSources ??= [];
  let src = meta.otherSources.find((x) => x.site === host);
  if (!src) { src = { site: host, addedWith: "tools/SS/add-chapter.mjs", chapters: [] }; meta.otherSources.push(src); }
  if (!src.chapters.includes(n)) src.chapters.push(n);
  if (meta.summary && meta.chapters) {
    const cnt = (st) => meta.chapters.filter((c) => c.status === st).length;
    Object.assign(meta.summary, { fullText: cnt("full"), cutOff: cnt("cut-off"), damaged: cnt("damaged"), approxWordsOfStory: meta.chapters.reduce((a, c) => a + (c.words || 0), 0) });
  }
  writeFileSync(metaPath, JSON.stringify(meta, null, 2));
} catch { /* no metadata file: nothing to update */ }
console.log(`Chapter ${n} updated (copy before: out/two-can-play-full.before-add-chapter.md). Rebuild the books with: node tools/SS/make-book.mjs`);
