import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
test("older-browser polyfills behave like the real features", async () => {
const src = readFileSync(new URL("../src/web/polyfills.js", import.meta.url), "utf8");
// take the new features away first, as an old TV browser would lack them
const gone = [[Uint8Array.prototype, ["toHex", "toBase64"]], [Uint8Array, ["fromBase64", "fromHex"]], [Promise, ["withResolvers"]], [Map.prototype, ["getOrInsert", "getOrInsertComputed"]],
  [Set.prototype, ["union", "intersection", "difference", "symmetricDifference", "isSubsetOf", "isSupersetOf", "isDisjointFrom"]], [URL, ["parse"]],
  [Array.prototype, ["at", "findLast", "findLastIndex", "toSorted", "toReversed"]], [String.prototype, ["at", "replaceAll"]], [Object, ["hasOwn"]], [Array, ["fromAsync"]]];
for (const [o, names] of gone) for (const n of names) { try { delete o[n]; } catch {} if (typeof o[n] === "function") Object.defineProperty(o, n, { value: undefined, configurable: true }); }
assert.equal(typeof new Uint8Array(1).toHex, "undefined", "feature removed for the test");
(0, eval)(src);
const b = new Uint8Array([0, 15, 16, 255, 171]);
assert.equal(b.toHex(), "000f10ffab");
assert.deepEqual([...Uint8Array.fromHex("000f10ffab")], [...b]);
assert.equal(b.toBase64(), Buffer.from(b).toString("base64"));
assert.equal(b.toBase64({ alphabet: "base64url", omitPadding: true }), Buffer.from(b).toString("base64url"));
assert.deepEqual([...Uint8Array.fromBase64(Buffer.from(b).toString("base64"))], [...b]);
const w = Promise.withResolvers(); w.resolve(5); assert.equal(await w.promise, 5);
const m = new Map(); assert.equal(m.getOrInsertComputed("a", () => 1), 1); assert.equal(m.getOrInsertComputed("a", () => 2), 1); assert.equal(m.getOrInsert("b", 3), 3);
const s1 = new Set([1, 2, 3]), s2 = new Set([2, 3, 4]);
assert.deepEqual([...s1.intersection(s2)], [2, 3]); assert.deepEqual([...s1.union(s2)], [1, 2, 3, 4]); assert.deepEqual([...s1.difference(s2)], [1]);
assert.deepEqual([...s1.symmetricDifference(s2)].sort(), [1, 4]); assert.ok(new Set([2]).isSubsetOf(s1)); assert.ok(s1.isSupersetOf(new Set([1]))); assert.ok(s1.isDisjointFrom(new Set([9])));
assert.equal(URL.parse("/x", "https://a.b").href, "https://a.b/x"); assert.equal(URL.parse("::bad"), null);
assert.equal([1, 2, 3].at(-1), 3); assert.equal([1, 2, 3, 4].findLast((x) => x < 3), 2); assert.equal([1, 2, 3].findLastIndex((x) => x === 9), -1);
assert.deepEqual([3, 1, 2].toSorted(), [1, 2, 3]); assert.deepEqual([1, 2].toReversed(), [2, 1]);
assert.equal("abc".at(-1), "c"); assert.equal("a.b.c".replaceAll(".", "-"), "a-b-c"); assert.equal("aXbX".replaceAll(/x/gi, "_"), "a_b_"); assert.equal("ab".replaceAll("", "-"), "-a-b-");
assert.equal(Object.hasOwn({ a: 1 }, "a"), true); assert.deepEqual(await Array.fromAsync((async function* () { yield 1; yield 2; })()), [1, 2]);

});
