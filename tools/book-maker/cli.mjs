#!/usr/bin/env node
// Book maker: screenshots (or text) in, a typeset classic-novel PDF out. Runs on this computer only.
//   node tools/book-maker/cli.mjs ocr <folder> [--out book.txt]
//   node tools/book-maker/cli.mjs build <book.txt> --title "Two Can Play" --author "Rosa Kane" [--size Trade] [--out book.pdf]
import { readdirSync, readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { join, resolve, dirname, basename, extname } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { buildBookHtml, PAGE_SIZES } from "../../src/web/lib/typeset.ts";

const args = process.argv.slice(2);
const cmd = args.shift();
const flags = {}, rest = [];
for (let i = 0; i < args.length; i++) { if (args[i].startsWith("--")) flags[args[i].slice(2)] = args[++i]; else rest.push(args[i]); }
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
const die = (m) => { console.error(`\n${m}\n`); process.exit(1); };
const IMG = /\.(png|jpe?g|webp|tiff?|gif|avif)$/i, TXT = /\.(txt|md|markdown)$/i;

const USAGE = `Usage:
  node tools/book-maker/cli.mjs ocr <folder> [--out book.txt] [--threshold 110]
  node tools/book-maker/cli.mjs build <book.txt> --title "..." --author "..." [--subtitle "A Novel"] [--size Trade|A5|A4|Letter] [--out book.pdf]
Put title/author in a book.json next to the files to avoid typing them (flags win).`;

/** title, author, subtitle, size from book.json next to the input, overridden by flags */
const settings = (dir) => {
  let j = {}; const p = join(dir, "book.json");
  if (existsSync(p)) { try { j = JSON.parse(readFileSync(p, "utf8")); } catch { die(`${p} isn't valid JSON.`); } }
  return { title: flags.title ?? j.title ?? "", author: flags.author ?? j.author ?? "", subtitle: flags.subtitle ?? j.subtitle ?? "", size: flags.size ?? j.size ?? "Trade" };
};

async function ocr() {
  const dir = resolve(rest[0] ?? ""); if (!rest[0] || !existsSync(dir) || !statSync(dir).isDirectory()) die(`Give the folder of screenshots.\n${USAGE}`);
  const out = resolve(flags.out ?? join(dir, "book.txt"));
  const files = readdirSync(dir).filter((f) => (IMG.test(f) || TXT.test(f)) && resolve(dir, f) !== out).sort(natural); // never read our own output back in
  if (!files.length) die("No screenshots (.png .jpg .webp) or text files (.txt .md) in that folder.");
  const { startOcr, readImage, joinParts } = await import("./ocr.mjs");
  const needOcr = files.some((f) => IMG.test(f));
  const worker = needOcr ? await startOcr() : null;
  let text = "", low = [];
  const t0 = Date.now();
  try {
    for (const [i, f] of files.entries()) {
      process.stdout.write(`[${i + 1}/${files.length}] ${f} `);
      if (TXT.test(f)) { text = joinParts(text, readFileSync(join(dir, f), "utf8")); console.log("(text)"); continue; }
      const r = await readImage(worker, join(dir, f), { threshold: Number(flags.threshold) || 110, onPiece: () => process.stdout.write(".") });
      console.log(` ${r.pieces} piece${r.pieces === 1 ? "" : "s"}, ${r.rules} scene break${r.rules === 1 ? "" : "s"}`);
      text = joinParts(text, r.text); low.push(...r.low.map((l) => ({ ...l, file: f })));
    }
  } finally { await worker?.terminate(); }
  writeFileSync(out, text + "\n");
  console.log(`\nWrote ${out}: ${(text.match(/\S+/g) ?? []).length} words in ${Math.round((Date.now() - t0) / 1000)}s.`);
  if (low.length) { console.log(`\nCheck these ${low.length} line${low.length === 1 ? "" : "s"} (Tesseract was unsure):`); for (const l of low.slice(0, 25)) console.log(`  ${l.file}  [${l.conf}%]  ${l.text.slice(0, 90)}`); }
  console.log(`\nOpen it, fix anything, then:\n  node tools/book-maker/cli.mjs build "${out}" --title "..." --author "..."`);
}

function findBrowser() {
  const c = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  return c.find((p) => p && existsSync(p));
}

function build() {
  const input = resolve(rest[0] ?? ""); if (!rest[0] || !existsSync(input)) die(`Give the book text file.\n${USAGE}`);
  const s = settings(dirname(input));
  if (!(s.size in PAGE_SIZES)) die(`Paper size must be one of: ${Object.keys(PAGE_SIZES).join(", ")}.`);
  const title = s.title || basename(input, extname(input));
  const html = buildBookHtml({ title, author: s.author, subtitle: s.subtitle, size: s.size, text: readFileSync(input, "utf8") });
  const browser = findBrowser(); if (!browser) die("Couldn't find Chrome or Edge. Set CHROME_PATH to its full path.");
  const out = resolve(flags.out ?? join(dirname(input), `${title.replace(/[^\w\- ]+/g, "").trim() || "book"}.pdf`));
  const tmp = mkdtempSync(join(tmpdir(), "book-maker-"));
  try {
    writeFileSync(join(tmp, "book.html"), html);
    const r = spawnSync(browser, ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", `--user-data-dir=${join(tmp, "profile")}`, `--print-to-pdf=${out}`, pathToFileURL(join(tmp, "book.html")).href], { stdio: "pipe", timeout: 180000 });
    if (!existsSync(out)) die(`The browser didn't produce a PDF.\n${r.stderr?.toString().slice(-400) ?? ""}`);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  console.log(`Wrote ${out}  (${s.size}, "${title}"${s.author ? ` by ${s.author}` : ""})`);
}

if (cmd === "ocr") await ocr(); else if (cmd === "build") build(); else die(USAGE);
