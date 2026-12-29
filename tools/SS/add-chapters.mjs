#!/usr/bin/env node
// Runs add-chapter.mjs for a range of chapters, working out each page's link from the site's own chapter list.
//   node tools/SS/add-chapters.mjs 67-80        (chapters 67 to 80)
//   node tools/SS/add-chapters.mjs 67           (just one)
//   DRY=1 node tools/SS/add-chapters.mjs 67-80  (shows what would happen, changes nothing)
// Chapters the site lists as locked are skipped. It waits a little between pages, and stops early if several pages in a row fail.
// Each chapter is handled by add-chapter.mjs, so all its safety checks apply (the text must line up with ours, damaged text is marked).
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const BOOK = process.env.BOOK_URL || "https://novelowen.com/n/two-can-play-novel-27985899173/";
const SEED = process.env.SEED_CHAPTER_URL || `${BOOK}chapter-66-i-opened-the-front-door`; // any chapter page: its page carries the whole chapter list
const m = (process.argv[2] ?? "").match(/^(\d+)(?:-(\d+))?$/);
if (!m) { console.error("Usage: node tools/SS/add-chapters.mjs 67-80   (or a single chapter number)"); process.exit(1); }
const from = +m[1], to = +(m[2] ?? m[1]);
if (to < from || to - from > 200) { console.error("Give a range like 67-80 (at most 200 chapters at a time)."); process.exit(1); }

const get = (u) => fetch(u, { headers: { "user-agent": "Mozilla/5.0", connection: "close" }, signal: AbortSignal.timeout(40000) });
const seed = await get(SEED).catch((e) => { console.error(`Couldn't open ${SEED}: ${e.message}`); process.exit(1); });
const html = (await seed.text()).replace(/\\"/g, '"');
const list = new Map([...html.matchAll(/\{"number":(\d+),"title":"([^"]*)","words":(\d+),"locked":(true|false),"open":(true|false)\}/g)].map((x) => [+x[1], { title: x[2], words: +x[3], locked: x[4] === "true" }]));
if (!list.size) { console.error("Couldn't read the chapter list from the page (the site may have changed)."); process.exit(1); }
console.log(`Chapter list read: ${list.size} chapters (${[...list.values()].filter((c) => c.locked).length} locked).`);
const slug = (t) => t.toLowerCase().replace(/['’]/g, "").replace(/&amp;/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

const rows = []; let failures = 0;
for (let n = from; n <= to; n++) {
  const c = list.get(n);
  if (!c) { rows.push([n, "not in the site's list"]); continue; }
  if (c.locked) { rows.push([n, "locked on the site, skipped"]); continue; }
  const url = `${BOOK}chapter-${n}-${slug(c.title)}`;
  const r = spawnSync(process.execPath, [join(here, "add-chapter.mjs"), String(n), url], { encoding: "utf8", env: process.env, timeout: 120000 });
  const out = (r.stdout ?? "") + (r.stderr ?? "");
  const added = (out.match(/New words to add: (\d+)/) ?? [])[1];
  let note;
  if (r.status === 0 && added === "0") note = "nothing new on the page";
  else if (r.status === 0) note = `${process.env.DRY ? "would add" : "added"} ${added} words${/WARNING: the new text looks damaged \((\d+)/.test(out) ? ` — DAMAGED (${out.match(/damaged \((\d+)/)[1]} spots, marked)` : ""}${/does not end at a sentence end/.test(out) ? " — page looks cut off too" : ""}`;
  else note = "FAILED: " + ((out.match(/^(Couldn't[^\n]*|The page answered[^\n]*|No story text[^\n]*|Chapter \d+ is[^\n]*)/m) ?? [])[0] ?? out.trim().split("\n").slice(-3).join(" | ")).slice(0, 110);
  failures = r.status === 0 || /Couldn't line the new text up/.test(out) ? 0 : failures + 1; // a text that does not line up is a chapter problem, not a site problem
  rows.push([n, note]);
  console.log(`  ${String(n).padStart(3)}  ${c.title.slice(0, 34).padEnd(34)}  ${note}`);
  if (failures >= 3) { console.log("Stopping: 3 pages in a row failed."); break; }
  await new Promise((res) => setTimeout(res, 1200));
}
const ok = rows.filter((r) => /^(added|would add)/.test(r[1])).length;
console.log(`\nDone: ${ok} chapter(s) ${process.env.DRY ? "would be updated" : "updated"}, ${rows.length - ok} not. ${process.env.DRY ? "Nothing was changed (dry run)." : "Rebuild the books with: node tools/SS/make-book.mjs"}`);
