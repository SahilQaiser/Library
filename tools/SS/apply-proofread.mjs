#!/usr/bin/env node
// Step 2 of the proofreading pass: applies the corrections that proofread.mjs saved, but only the safe ones.
//   node tools/SS/apply-proofread.mjs          (changes two-can-play-full.md, keeps a copy in out/, writes proofread-changes.tsv)
//   DRY=1 node tools/SS/apply-proofread.mjs    (shows what would happen, changes nothing)
// A correction is applied only if its snippet occurs exactly once in its chapter and the change is small
// (at most 2 words more or fewer, at most 35% of the snippet's letters, at most 40 letters). The rest is listed, not applied.
import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const mdPath = join(here, "two-can-play-full.md"), resultsPath = join(here, "out", process.env.RESULTS || "proofread-results.json");
if (!existsSync(resultsPath)) { console.error("No out/proofread-results.json yet. Run proofread.mjs first."); process.exit(1); }
const dry = !!process.env.DRY;
const tag = (process.env.RESULTS || "").replace(/^proofread-results/, "").replace(/\.json$/, ""); // "" for the default run, "-1-64" for RESULTS=proofread-results-1-64.json
const skip = (process.env.SKIP || "").split("|").filter(Boolean).map((x) => { const i = x.indexOf(":"); return { chapter: +x.slice(0, i), text: x.slice(i + 1) }; }); // SKIP="8:around my stomach|14:silver heels" leaves those out
const logPath = join(here, "out", "proofread-applied.json"), key = (f) => `${f.chapter}|${f.find}|${f.replace}`;
const log = new Set(existsSync(logPath) ? JSON.parse(readFileSync(logPath, "utf8")) : []); // what an earlier run already applied
const fixes = Object.values(JSON.parse(readFileSync(resultsPath, "utf8"))).flat();
const md = readFileSync(mdPath, "utf8").replace(/\r\n?/g, "\n"), sp = md.split(/^## Chapter (\d+)\n/m);

const lev = (a, b) => { let p = Array.from({ length: b.length + 1 }, (_, j) => j); for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[b.length]; };
const at = {}; for (let i = 1; i < sp.length; i += 2) at[+sp[i]] = i + 1;
const applied = [], rejected = {};
const reject = (why, f) => (rejected[why] ??= []).push(f);
for (const f of fixes) {
  const i = at[f.chapter];
  if (skip.some((k) => k.chapter === f.chapter && typeof f.find === "string" && f.find.includes(k.text))) { reject("skipped by you (SKIP)", f); continue; }
  if (!i || typeof f.find !== "string" || typeof f.replace !== "string" || !f.find || f.find === f.replace) { reject("invalid", f); continue; }
  const body = sp[i], first = body.indexOf(f.find);
  if (log.has(key(f))) { reject("already applied", f); continue; } // running the script twice is harmless
  if (first < 0) { reject("snippet not found", f); continue; }
  if (body.indexOf(f.find, first + 1) >= 0) { reject("snippet not unique", f); continue; }
  const words = Math.abs(f.find.split(/\s+/).length - f.replace.split(/\s+/).length), d = lev(f.find, f.replace);
  if (words > 2 || d / f.find.length > 0.35 || d > 40) { reject("change too big", f); continue; }
  sp[i] = body.slice(0, first) + f.replace + body.slice(first + f.find.length); applied.push(f);
}

console.log(`${dry ? "[dry run] " : ""}proposed ${fixes.length}, applied ${applied.length} in ${new Set(applied.map((a) => a.chapter)).size} chapters, rejected ${fixes.length - applied.length}.`);
for (const [why, list] of Object.entries(rejected)) { console.log(`- ${why}: ${list.length}`); list.slice(0, 5).forEach((f) => console.log(`    ch ${f.chapter}: ${JSON.stringify(f.find).slice(0, 70)} -> ${JSON.stringify(f.replace).slice(0, 70)}`)); }
if (dry || !applied.length) process.exit(0);
mkdirSync(join(here, "out"), { recursive: true });
copyFileSync(mdPath, join(here, "out", `two-can-play-full.before-proofread${tag}.md`));
let text = ""; for (let k = 0; k < sp.length; k++) text += k % 2 === 1 ? `## Chapter ${sp[k]}\n` : sp[k];
writeFileSync(mdPath, text);
writeFileSync(logPath, JSON.stringify([...log, ...applied.map(key)]));
writeFileSync(join(here, `proofread-changes${tag}.tsv`), "chapter\tbefore\tafter\n" + applied.map((a) => `${a.chapter}\t${a.find.replace(/\s+/g, " ")}\t${a.replace.replace(/\s+/g, " ")}`).join("\n") + "\n");
console.log(`Changed two-can-play-full.md (copy before: out/two-can-play-full.before-proofread${tag}.md). The list of changes: tools/SS/proofread-changes${tag}.tsv`);
console.log("Rebuild the books with: node tools/SS/make-book.mjs");
