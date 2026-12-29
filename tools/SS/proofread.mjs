#!/usr/bin/env node
// Step 1 of the proofreading pass: asks Gemini for small OCR corrections in two-can-play-full.md. It changes nothing in the book:
// it only writes tools/SS/out/proofread-results.json. Step 2 (apply-proofread.mjs) applies the safe ones.
//   GEMINI_API_KEY=... node tools/SS/proofread.mjs
// Options (environment): FROM=65 (first chapter) · ONLY=70,100 (just these chapters) · BATCH=4 (chapters per request) · CONC=5 (requests at once) · MODEL=gemini-flash-latest
// Gemini returns exact snippets and their fixes, never rewritten chapters, so a wrong answer can be rejected. Finished batches are
// saved as it goes: run it again and it continues where it stopped. Delete out/proofread-results.json to start over.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const key = process.env.GEMINI_API_KEY;
if (!key) { console.error("Set GEMINI_API_KEY in the environment (it is never written to a file)."); process.exit(1); }
const only = (process.env.ONLY || "").split(",").filter(Boolean).map(Number);
const FROM = +process.env.FROM || 65, BATCH = +process.env.BATCH || 4, CONC = +process.env.CONC || 5, MODEL = process.env.MODEL || "gemini-flash-latest";
const out = join(here, "out"); mkdirSync(out, { recursive: true });
const resultsPath = join(out, process.env.RESULTS || "proofread-results.json"); // RESULTS=name.json keeps a separate run apart

const md = readFileSync(join(here, "two-can-play-full.md"), "utf8").replace(/\r\n?/g, "\n");
const sp = md.split(/^## Chapter (\d+)\n/m);
const chapters = [];
for (let i = 1; i < sp.length; i += 2) {
  const n = +sp[i]; if (n < FROM || (only.length && !only.includes(n))) continue;
  const text = sp[i + 1].replace(/^\*[A-Za-z]+\*\n\n/, "").split("\n\n").filter((p) => !p.startsWith(">")).join("\n\n").trim(); // no POV line, no [MISSING TEXT] notes
  if (text.split(/\s+/).length > 40) chapters.push({ n, text });
}
const batches = []; for (let i = 0; i < chapters.length; i += BATCH) batches.push(chapters.slice(i, i + BATCH));

const PROMPT = `You proofread OCR text of a novel. Each chapter below is marked "=== CHAPTER n ===". The text came from OCR and has scattered scanning errors.
Find ONLY scanning errors: a wrong letter or word that the context makes clear (for example "Hold him" for "told him", "Tor" for "for", "she missed" for "she hissed", "Hhad" for "I had"), words split or merged wrongly, a repeated word, stray characters, a missing word that is plainly dropped.
Do NOT change style, grammar, tense, spelling variants, slang, names, or anything that could be the author's choice. Do not rewrite sentences. Be conservative: if unsure, leave it.
Return JSON only: {"fixes":[{"chapter":n,"find":"an exact snippet copied from the text, 3 to 8 words, unique in that chapter, containing the error","replace":"the same snippet corrected"}]}. Use an empty list if there are no errors.`;
const SAFETY = ["HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT"].map((category) => ({ category, threshold: "BLOCK_NONE" })); // it is the author's own adult fiction

async function call(batch, attempt = 1) {
  const text = PROMPT + "\n\n" + batch.map((c) => `=== CHAPTER ${c.n} ===\n${c.text}`).join("\n\n");
  let res;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text }] }], safetySettings: SAFETY, generationConfig: { temperature: 0, maxOutputTokens: 16384, responseMimeType: "application/json", thinkingConfig: { thinkingBudget: 0 } } }),
      signal: AbortSignal.timeout(240000) });
  } catch (e) { if (attempt < 3) return call(batch, attempt + 1); return { err: "network: " + e.message }; }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if ((res.status === 429 || res.status >= 500) && attempt < 4) { await new Promise((r) => setTimeout(r, 4000 * attempt)); return call(batch, attempt + 1); }
    return { err: `${res.status} ${JSON.stringify(data?.error ?? data).slice(0, 200)}` };
  }
  const cand = data?.candidates?.[0]; if (!cand) return { err: "blocked: " + JSON.stringify(data?.promptFeedback ?? {}) };
  try { return { fixes: JSON.parse((cand.content?.parts ?? []).map((p) => p.text ?? "").join("")).fixes ?? [], usage: data.usageMetadata }; }
  catch { return { err: `unreadable answer (${cand.finishReason})` }; }
}

const done = existsSync(resultsPath) ? JSON.parse(readFileSync(resultsPath, "utf8")) : {};
let next = 0, tokensIn = 0, tokensOut = 0; const errors = [];
async function worker() {
  while (next < batches.length) {
    const i = next++, id = batches[i].map((c) => c.n).join(",");
    if (done[id]) continue;
    const r = await call(batches[i]);
    if (r.err) { errors.push(`${id}: ${r.err}`); continue; }
    done[id] = r.fixes; tokensIn += r.usage?.promptTokenCount ?? 0; tokensOut += (r.usage?.candidatesTokenCount ?? 0) + (r.usage?.thoughtsTokenCount ?? 0);
    writeFileSync(resultsPath, JSON.stringify(done));
    if (i % 10 === 0) console.log(`batch ${i + 1} of ${batches.length}`);
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
console.log(`Done: ${chapters.length} chapters in ${batches.length} requests, ${tokensIn} tokens in, ${tokensOut} out, ${Object.values(done).flat().length} fixes proposed in all.`);
if (errors.length) { console.log(`${errors.length} request(s) failed (run again to retry):`); errors.slice(0, 5).forEach((e) => console.log("  " + e)); }
console.log(`Saved to ${resultsPath}. Next: node tools/SS/apply-proofread.mjs`);
