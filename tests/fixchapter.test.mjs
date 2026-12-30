// Fix a partial book: lining new text up with the end of a chapter, and the chapter labels that go with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chapterMeta, mergeText, parseBookMd, buildBookMd, paragraphsOf, MARK_CUT, needsText, straightQuotes } from "../src/web/lib/fixchapter.ts";

const OURS = [
  "*Anna*",
  "The rain had not stopped for three days, and the river was rising against the old stone wall behind the house.",
  "\"Did you lock the gate?\" Tom asked, pulling his coat tighter around his shoulders. \"Because I heard it banging all night.\"",
  "Anna shook her head slowly and looked out at the grey water creeping toward the garden path.",
].join("\n\n");
const GAP = `${OURS}\n\n> **[MISSING TEXT]** The rest of this chapter is missing from our source: the saved page was cut off partway by the site's security check, so the text above stops where the page stopped.`;
const NEW_TEXT = [
  "Anna shook her head slowly and looked out at the grey water creeping toward the garden path.",
  "\u201CI thought you had,\u201D she said. \u201CI really did.\u201D",
  "Tom sighed and reached for the keys. They went out together into the storm.",
].join("\n\n");

test("chapters are labelled from their notes", () => {
  assert.equal(chapterMeta(OURS).status, "full");
  assert.equal(chapterMeta(GAP).status, "cut-off");
  assert.equal(chapterMeta("One line.\n\n> **[MISSING TEXT]** Only the first paragraph above (free preview) is available.").status, "preview-only");
  assert.equal(chapterMeta("x\n\n> **[DAMAGED TEXT]** fix me").status, "damaged");
  assert.equal(chapterMeta("> **[NOT STORY]** author's note").status, "note");
  assert.equal(chapterMeta(OURS).pov, "Anna");
  assert.ok(needsText("cut-off") && needsText("preview-only") && !needsText("full") && !needsText("note"));
});

test("words ignore the point-of-view line and the notes", () => {
  assert.equal(chapterMeta(GAP).words, chapterMeta(OURS).words);
});

test("text that repeats the end is added without the repeat", () => {
  const r = mergeText(GAP, NEW_TEXT);
  assert.ok(r.ok);
  assert.equal(r.how, "append");
  assert.ok(!r.body.includes("MISSING TEXT"), "the note goes when the text ends cleanly");
  assert.equal(r.body.split("looked out at the grey water").length, 2, "the overlapping paragraph is not repeated");
  assert.ok(r.body.includes('"I thought you had," she said. "I really did."'), "curly quotes become straight");
  assert.ok(r.body.startsWith("*Anna*"));
  assert.ok(r.added > 10);
  assert.ok(r.newText.startsWith('"I thought'));
});

test("text that stops short keeps the missing-text note", () => {
  const r = mergeText(GAP, NEW_TEXT.replace(/ They went out together into the storm\./, " They went out together into the"));
  assert.ok(r.ok && r.cutOff);
  assert.ok(r.body.endsWith(MARK_CUT));
  const forced = mergeText(GAP, NEW_TEXT, { cutOff: true });
  assert.ok(forced.ok && forced.body.endsWith(MARK_CUT));
});

test("a picture of the whole chapter gives the same chapter, with nothing repeated", () => {
  const whole = OURS.replace("*Anna*\n\n", "") + "\n\nThe gate banged once more, and neither of them spoke.";
  const r = mergeText(GAP, whole);
  assert.ok(r.ok);
  assert.ok(r.body.startsWith("*Anna*"), "the point-of-view line stays");
  assert.equal(r.body.split("The rain had not stopped").length, 2);
  assert.ok(r.body.includes("neither of them spoke"));
  const swapped = mergeText(GAP, whole, { force: "replace" });
  assert.ok(swapped.ok && swapped.how === "replace" && swapped.body.startsWith("*Anna*") && !swapped.body.includes("MISSING TEXT"));
});

test("text from somewhere else is refused until you choose", () => {
  const stray = "The market opened early that morning and the fishmongers shouted their prices across the crowded square.";
  const r = mergeText(GAP, stray);
  assert.ok(!r.ok);
  assert.equal(r.reason, "no-overlap");
  const forced = mergeText(GAP, stray, { force: "append" });
  assert.ok(forced.ok && forced.body.includes("fishmongers"));
});

test("a chapter with almost nothing is simply filled", () => {
  const r = mergeText("One short line.\n\n> **[MISSING TEXT]** Only the first paragraph above (free preview) is available.", NEW_TEXT);
  assert.ok(r.ok);
  assert.equal(r.how, "replace");
});

test("a speech that goes on into the next paragraph gets its opening quote", () => {
  const body = 'He began. "First part of the speech, which goes on for a while and does not end here, because there is more to say about it\n\nHe waited a moment and drew a breath of cold air before he said anything at all about it.';
  const r = mergeText(body.split("\n\n")[0] + " and then some more words to reach the length we need here.", 'and then some more words to reach the length we need here.\n\nSecond part of the speech," he finished. "That is all."', {});
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(r.newText.startsWith('"Second part'));
});

test("nothing new, an empty box and author notes are refused with a reason", () => {
  assert.equal(mergeText(GAP, "   ").reason, "empty");
  assert.equal(mergeText("> **[NOT STORY]** note", NEW_TEXT).reason, "note");
  assert.equal(mergeText(GAP, "Anna shook her head slowly and looked out at the grey water creeping toward the garden path.").reason, "nothing-new");
});

test("screenshot slips are listed for a second look", () => {
  const r = mergeText(GAP, NEW_TEXT + "\n\nHe said it twice twice and INs just a thing.");
  assert.ok(r.ok);
  const kinds = r.spots.map((s) => s.kind);
  assert.ok(kinds.includes("repeated word") && kinds.includes("capital inside a word"));
});

test("a book file goes in as chapters and comes back out the same", () => {
  const md = "# Two Can Play\n\n**Rosa Kane**\n\n## Chapter 1\n\nFirst chapter text.\n\n## Chapter 2\n\n*Anna*\n\nSecond chapter text.\n";
  const { intro, chapters } = parseBookMd(md.replace(/\n/g, "\r\n"));
  assert.equal(chapters.length, 2);
  assert.deepEqual(chapters.map((c) => c.n), [1, 2]);
  assert.equal(chapters[1].body, "*Anna*\n\nSecond chapter text.");
  assert.equal(intro, "# Two Can Play\n\n**Rosa Kane**");
  const back = parseBookMd(buildBookMd({ title: "x", author: "y", intro }, chapters));
  assert.deepEqual(back.chapters, chapters);
});

test("paragraphs from a screenshot are joined where the image split a sentence", () => {
  assert.deepEqual(paragraphsOf("He said it was\n\nover and done.\n\nNext one."), ["He said it was over and done.", "Next one."]);
});

test("curly quotes and apostrophes become straight, nothing else changes", () => {
  assert.equal(straightQuotes("\u201CLet\u2019s go,\u201D she said. \u2018Now.\u2019 caf\u00E9 \u2014 ok\u2026"), "\"Let's go,\" she said. 'Now.' café — ok…");
});
