import { test } from "node:test";
import assert from "node:assert/strict";
import { safeNext } from "../src/web/lib/safeNext.ts";

const O = "https://library.example";

test("sign-in redirect: only pages of this app, never another site", () => {
  assert.equal(safeNext("/book/abc?x=1#top", O), "/book/abc?x=1#top");
  assert.equal(safeNext("/", O), "/");
  for (const bad of [null, "", "book/1", "//evil.com", "/\\evil.com", "/\t/evil.com", "/\n/evil.com", "/ /evil.com", "/\r/evil.com", "https://evil.com", "javascript:alert(1)", "/login", "/login?next=/x", "/\u0000/evil.com", "/\\/evil.com"]) {
    assert.equal(safeNext(bad, O), "/", JSON.stringify(bad));
  }
  // an encoded tab stays a harmless path on this site
  assert.equal(safeNext("/%09/evil.com", O), "/%09/evil.com");
});
