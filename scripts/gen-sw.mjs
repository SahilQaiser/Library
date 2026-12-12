// Fills in the service worker's file list and version after `vite build`, writing dist/client/sw.js.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, relative, sep } from "node:path";

const root = "dist/client";
const skip = [/^\.assetsignore$/, /^_headers$/, /^sw\.js$/, /^assets\/vendor\/pdfjs\/(cmaps|standard_fonts)\//];
const files = [];
(function walk(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(relative(root, p).split(sep).join("/"));
  }
})(root);
const list = files.filter((f) => !skip.some((r) => r.test(f))).sort();
const urls = ["/", ...list.filter((f) => f !== "index.html").map((f) => `/${f}`)];
const version = createHash("sha256").update(JSON.stringify(list.map((f) => [f, statSync(join(root, f)).size]))).digest("hex").slice(0, 12);
const out = readFileSync("scripts/sw.template.js", "utf8").replace("__VERSION__", version).replace("__PRECACHE__", JSON.stringify(urls));
writeFileSync(join(root, "sw.js"), out);
console.log(`sw.js: ${urls.length} files precached, version ${version}`);
