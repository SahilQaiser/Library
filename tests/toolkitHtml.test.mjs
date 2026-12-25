// The page Gemini writes is shown in the admin's preview, so it must lose anything active before it gets there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanHtml } from "../src/worker/toolkitHtml.ts";

const page = (body, head = "") => `<!DOCTYPE html><html><head><title>T</title>${head}</head><body>${body}</body></html>`;

test("removes scripts, handlers, javascript links, forms and external files", () => {
  const out = cleanHtml(page(`<h1 onclick="x()">Hi</h1><script>alert(1)</script><a href="javascript:alert(1)">l</a><iframe src="https://e.com"></iframe><form><input></form>`, `<link rel="stylesheet" href="https://e.com/a.css"><style>@import url(https://e.com/x.css); body{color:red}</style>`));
  assert.ok(out);
  assert.doesNotMatch(out, /<script|onclick|javascript:|<iframe|<form|<input|<link|@import/i);
  assert.match(out, /<h1>Hi<\/h1>/);
  assert.match(out, /body\{color:red\}/);
});

test("adds a content-security policy, utf-8 and the paper size", () => {
  const out = cleanHtml(page("<p>x</p>"), "A5");
  assert.match(out, /Content-Security-Policy[^>]*default-src 'none'/);
  assert.match(out, /<meta charset="utf-8">/);
  assert.match(out, /@page\{size:A5\}/);
  assert.match(cleanHtml(page("<p>x</p>"), "Trade"), /size:6in 9in/);
});

test("accepts a reply wrapped in a code fence", () => {
  assert.ok(cleanHtml("```html\n" + page("<p>x</p>") + "\n```"));
});

test("refuses replies that are not a finished page", () => {
  assert.equal(cleanHtml(""), null);
  assert.equal(cleanHtml("Sorry, I can't help with that."), null);
  assert.equal(cleanHtml("<!DOCTYPE html><html><body><p>cut off"), null);
});
