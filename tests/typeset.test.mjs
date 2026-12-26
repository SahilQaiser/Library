// The book layout is deterministic: same text in, same pages out. These check the parts that decide how the text is read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBook, smarten, buildBookHtml } from "../src/web/lib/typeset.ts";

test("straight quotes and dashes become typographic", () => {
  assert.equal(smarten(`"Good morning," he said. "I'm fine -- really..."`), "“Good morning,” he said. “I’m fine—really…”");
  assert.equal(smarten(`'Tis the "end"`), "‘Tis the “end”");
  assert.equal(smarten(`He said—"no"`), "He said—“no”");
});

test("chapters, scene breaks and paragraphs are told apart", () => {
  const b = parseBook(`Chapter 12\n\nIf Sera had not.\nWould I be?\n\n---\n\nI woke up.\n\n***\n\nChapter 13: The Rain\n\nIt fell.`);
  assert.deepEqual(b.map((x) => x.t), ["heading", "p", "break", "p", "break", "heading", "p"]);
  assert.deepEqual(b[0], { t: "heading", kicker: "Chapter", name: "12" });
  assert.equal(b[1].text, "If Sera had not. Would I be?"); // soft-wrapped lines join
  assert.equal(b[1].cap, true);
  assert.equal(b[3].cap, false); assert.equal(b[3].open, true); // after a break: no indent, no drop cap
  assert.equal(b[5].name, "13\u2003The Rain");
});

test("a doubled break and a leading break are not repeated", () => {
  const b = parseBook(`---\n\nText\n\n---\n\n---\n\nMore`);
  assert.deepEqual(b.map((x) => x.t), ["p", "break", "p"]);
});

test("italics work, but censoring stars and ordinary words are left alone", () => {
  const html = buildBookHtml({ title: "T", author: "A", size: "Trade", text: "Chapter 1\n\nShe said *no* and watched p**n. 2*3*4" });
  assert.match(html, /<em>no<\/em>/);
  assert.match(html, /p\*\*n/);
  assert.doesNotMatch(html, /<em>3/);
});

test("the book is escaped and carries title, author and paper size", () => {
  const html = buildBookHtml({ title: `Tom & "Jerry" </style>`, author: "R. K.", size: "A5", text: "Chapter 1\n\n<script>x</script>" });
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /size:A5/);
  assert.match(html, /Tom &amp;/);
  assert.doesNotMatch(html.split("</style>")[0], /<\/style>.*</);
  assert.equal(html.split("</style>").length, 2); // the title can't close the stylesheet
});
