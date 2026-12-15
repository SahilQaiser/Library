// Plain text -> sections: the part of "upload a .txt" that decides where the cuts go.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planText, sentences } from "../src/web/lib/txtCore.ts";

const sentence = (i) => `This is sentence number ${i} of the story and it carries on for a little while.`;

test("txt: sentences are not cut at Mr., initials or before a lowercase word", () => {
  const out = sentences("Mr. Smith met J. K. Rowling at 3.5 p.m. in St. Louis. They talked, e.g. about books! Then they left.");
  assert.deepEqual(out, ["Mr. Smith met J. K. Rowling at 3.5 p.m. in St. Louis.", "They talked, e.g. about books!", "Then they left."]);
});

test("txt: one giant line with no breaks becomes even parts, cut between sentences, in paragraphs", () => {
  const raw = Array.from({ length: 6000 }, (_, i) => sentence(i)).join(" "); // ~96,000 words, no newline at all
  const plan = planText(raw, 3000);
  assert.equal(plan.mode, "size");
  assert.ok(plan.sections.length >= 31 && plan.sections.length <= 33, `got ${plan.sections.length} parts`);
  assert.equal(plan.sections[0].title, "Part 1");
  for (const s of plan.sections.slice(0, -1)) assert.ok(s.words >= 3000 && s.words < 3300, `part of ${s.words} words`);
  const all = plan.sections.flatMap((s) => s.paragraphs);
  for (const p of all) { assert.ok(p.length < 1200, "paragraphs stay short"); assert.match(p, /[.!?]$/, "every paragraph ends at a sentence end"); }
  assert.equal(all.join(" ").replace(/\s+/g, " "), raw, "nothing lost or reordered");
});

test("txt: text with no punctuation at all still splits", () => {
  const raw = Array.from({ length: 20000 }, (_, i) => `word${i}`).join(" ");
  const plan = planText(raw, 3000);
  assert.ok(plan.sections.length >= 6);
  assert.equal(plan.sections.flatMap((s) => s.paragraphs).join(" ").split(" ").length, 20000);
});

test("txt: chapter headings are used when the text has them", () => {
  const chapter = (n) => `Chapter ${n}\n\n` + Array.from({ length: 30 }, (_, i) => sentence(i)).join(" ") + "\n\n" + Array.from({ length: 30 }, (_, i) => sentence(i + 40)).join(" ");
  const plan = planText(Array.from({ length: 5 }, (_, i) => chapter(i + 1)).join("\n\n"), 3000);
  assert.equal(plan.mode, "headings");
  assert.deepEqual(plan.sections.map((s) => s.title), ["Chapter 1", "Chapter 2", "Chapter 3", "Chapter 4", "Chapter 5"]);
});

test("txt: hard-wrapped lines are joined into paragraphs", () => {
  const para = (n) => Array.from({ length: 8 }, (_, i) => sentence(n * 10 + i)).join(" ").replace(/(.{1,64})(\s|$)/g, "$1\n").trim();
  const raw = Array.from({ length: 6 }, (_, i) => para(i)).join("\n\n");
  const plan = planText(raw, 3000);
  const all = plan.sections.flatMap((s) => s.paragraphs);
  assert.equal(all.length, 6);
  assert.ok(all.every((p) => !p.includes("\n")));
});

test("txt: a file that isn't UTF-8 text gets a warning", () => {
  assert.ok(planText("caf� ".repeat(400) + ". The end.", 3000).warning);
  assert.equal(planText("A normal little file. It has two sentences.", 3000).warning, undefined);
});

test("txt: a huge unbroken file is planned quickly", () => {
  const raw = Array.from({ length: 60000 }, (_, i) => sentence(i)).join(" "); // ~5 million characters
  const t = Date.now();
  const plan = planText(raw, 3000);
  assert.ok(Date.now() - t < 5000, `took ${Date.now() - t} ms`);
  assert.ok(plan.sections.length > 200);
});
