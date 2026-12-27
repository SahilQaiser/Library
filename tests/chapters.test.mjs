// Chapter files in, one book text out: numbered from the file names, in order.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chaptersToText, numberFromName, splitTitle, flattenMarkdown } from "../src/web/lib/chapters.ts";
import { parseBook } from "../src/web/lib/typeset.ts";

test("numbers come from the file name", () => {
  assert.equal(numberFromName("chapter012.md"), "12");
  assert.equal(numberFromName("3-the-rain.txt"), "3");
  assert.equal(numberFromName("notes.md"), null);
});

test("chapters are sorted by number, not upload order or text order", () => {
  const r = chaptersToText([{ name: "10.md", text: "Ten." }, { name: "2.md", text: "Two." }, { name: "1.txt", text: "One." }]);
  assert.deepEqual(r.chapters.map((c) => c.number), ["1", "2", "10"]);
  assert.equal(r.text, "Chapter 1\n\nOne.\n\nChapter 2\n\nTwo.\n\nChapter 10\n\nTen.");
});

test("a title line in the file becomes the chapter title, once", () => {
  assert.deepEqual(splitTitle("# The Rain\n\nIt fell."), { title: "The Rain", body: "It fell." });
  assert.deepEqual(splitTitle("Chapter 7: The Rain\n\nIt fell."), { title: "The Rain", body: "It fell." });
  assert.deepEqual(splitTitle("Chapter 7\n\nIt fell."), { title: "", body: "It fell." });
  assert.deepEqual(splitTitle("It fell."), { title: "", body: "It fell." });
});

test("files without a number get the next free one; duplicates don't collide", () => {
  const r = chaptersToText([{ name: "1.md", text: "a" }, { name: "intro.md", text: "b" }, { name: "1b.md", text: "c" }]);
  assert.equal(new Set(r.chapters.map((c) => c.number)).size, 3);
  assert.ok(r.chapters.some((c) => c.guessed));
});

test("markdown is flattened and the result parses as chapters", () => {
  assert.equal(flattenMarkdown("**Bold** and _soft_ and [a link](http://x)"), "Bold and *soft* and a link");
  const b = parseBook(chaptersToText([{ name: "1.md", text: "# Rain\n\nHi." }, { name: "2.md", text: "Bye." }]).text);
  assert.equal(b.filter((x) => x.t === "heading").length, 2);
});

test("a multi-digit chapter number is not cut into a title", () => {
  assert.deepEqual(splitTitle("Chapter 10\n\nIt fell."), { title: "", body: "It fell." });
  assert.deepEqual(splitTitle("Chapter 123: The Rain\n\nIt fell."), { title: "The Rain", body: "It fell." });
  assert.deepEqual(splitTitle("# Chapter 11\n\nIt fell."), { title: "", body: "It fell." });
});

test("a character name under the chapter heading is a point-of-view line, not a paragraph", () => {
  const b = parseBook(chaptersToText([{ name: "Chapter 9.md", text: "Chapter 9\n\nCELESTE\n\nMy legs felt like lead.\n\nI made myself walk." }]).text);
  assert.equal(b[0].pov, "CELESTE");
  assert.equal(b[1].cap, true);
  assert.equal(b[1].text, "My legs felt like lead.");
  assert.equal(b.length, 3);
  // an all-caps shout in the middle of a chapter stays a paragraph
  const m = parseBook("Chapter 1\n\nHello there.\n\nSTOP\n\nOk.");
  assert.equal(m.filter((x) => x.t === "p").length, 3);
});
