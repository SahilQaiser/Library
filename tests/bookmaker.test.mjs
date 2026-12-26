// The local book maker's decisions: where paragraphs end, where a scene break is, and which OCR slips to fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixText, paragraphs, findRules, cutRows, joinParts } from "../tools/book-maker/lib.mjs";

// lines 40px tall: 19px apart inside a paragraph, 60px apart between paragraphs (as measured on a real screenshot)
const make = (spec) => { let y = 50; return spec.flatMap((p) => { const out = p.map((text) => { const l = { y0: y, y1: y + 40, text }; y += 59; return l; }); y += 41; return out; }); };

test("one-line paragraphs are not merged, wrapped lines are", () => {
  const lines = make([["Chapter 12"], ["If Sera had not", "stood up that night."], ["I pushed it away."], ["It did not matter."], ["I was done loving men.", "Done trusting them.", "Done folding."]]);
  assert.equal(paragraphs(lines), "Chapter 12\n\nIf Sera had not stood up that night.\n\nI pushed it away.\n\nIt did not matter.\n\nI was done loving men. Done trusting them. Done folding.");
});

test("a text of only one-line paragraphs still splits", () => {
  const lines = make([["A."], ["B."], ["C."]]);
  lines.push({ y0: lines[2].y1 + 19, y1: lines[2].y1 + 59, text: "second line of C." }); // one wrapped paragraph somewhere gives the line gap
  assert.equal(paragraphs(lines).split("\n\n").length, 3);
});

test("a scene break found in the picture becomes --- and splits the paragraph", () => {
  const lines = make([["Before."], ["After."]]);
  const mid = (lines[0].y1 + lines[1].y0) / 2;
  assert.equal(paragraphs(lines, [{ y: mid }]), "Before.\n\n---\n\nAfter.");
  assert.equal(paragraphs(lines, [{ y: mid }, { y: mid + 1 }]).match(/---/g).length, 1); // marks found twice in a row collapse into one
});

test("a line Tesseract read as dashes is dropped (the picture's own mark replaces it)", () => {
  const lines = [...make([["Before."]]), { y0: 200, y1: 215, text: "- - -" }, { y0: 300, y1: 340, text: "After." }];
  assert.equal(paragraphs(lines, [{ y: 207 }]), "Before.\n\n---\n\nAfter.");
});

test("thin marks are scene breaks; text lines and tiny dots are not", () => {
  const rows = Array.from({ length: 400 }, () => ({ count: 0, min: 0, max: 0 }));
  for (let y = 10; y < 40; y++) rows[y] = { count: 300, min: 50, max: 900 }; // a text line, 30px tall
  for (let y = 100; y < 103; y++) rows[y] = { count: 40, min: 480, max: 560 }; // "---": 3px tall, 80px wide
  for (let y = 200; y < 203; y++) rows[y] = { count: 4, min: 60, max: 66 }; // a full stop on its own
  for (let y = 300; y < 303; y++) rows[y] = { count: 300, min: 50, max: 1050 }; // a rule across the whole page: not an in-text mark
  assert.deepEqual(findRules(rows, 1080).map((r) => r.y), [101]);
});

test("cuts land on blank rows near the target", () => {
  const blank = Array.from({ length: 7000 }, (_, y) => y % 100 > 80);
  const cuts = cutRows(blank, 2200, 700);
  assert.equal(cuts[0], 0); assert.equal(cuts.at(-1), 7000);
  for (const c of cuts.slice(1, -1)) { assert.ok(blank[c] && blank[c - 1] && blank[c + 1]); assert.ok(c > 1400); }
});

test("OCR slips are fixed without touching real words", () => {
  assert.equal(fixText(`"T am sorry, baby." T love you. Tom said T-shirt.`), `"I am sorry, baby." I love you. Tom said T-shirt.`);
  assert.equal(fixText("a  b \n c"), "a b\n c");
});

test("a paragraph cut by the screen edge is stitched across screenshots", () => {
  assert.equal(joinParts("He walked to the", "door and left.\n\nNext."), "He walked to the door and left.\n\nNext.");
  assert.equal(joinParts("He left.", "She stayed."), "He left.\n\nShe stayed.");
  assert.equal(joinParts("---", "and so"), "---\n\nand so");
});
