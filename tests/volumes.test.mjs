import { test } from "node:test";
import assert from "node:assert/strict";
import { volumeSlots, ranges } from "../src/web/lib/volumes.ts";

const vols = (...ns) => ns.map((n, i) => ({ id: `b${i}`, seriesIndex: n }));

test("volumes: gaps between the first and last whole volume are reported", () => {
  const r = volumeSlots(vols(1, 2, 4, 7));
  assert.deepEqual(r.missing, [3, 5, 6]);
  assert.equal(r.slots.length, 7);
  assert.equal(r.slots[3].id, "b2"); // volume 4
  assert.equal(r.slots[2].id, null); // volume 3 is missing
});

test("volumes: a complete run has nothing missing; volume 0 starts the run", () => {
  assert.deepEqual(volumeSlots(vols(1, 2, 3)).missing, []);
  const z = volumeSlots(vols(0, 1, 3));
  assert.equal(z.slots[0].n, 0);
  assert.deepEqual(z.missing, [2]);
});

test("volumes: extras like 1.5 or unnumbered books never count as gaps", () => {
  const r = volumeSlots(vols(1, 1.5, 2, null));
  assert.deepEqual(r.missing, []);
  assert.equal(r.extras, 2);
});

test("volumes: not enough numbers, or numbers that aren't volumes, show nothing", () => {
  assert.equal(volumeSlots(vols(3)), null);
  assert.equal(volumeSlots(vols(null, null)), null);
  assert.equal(volumeSlots(vols(1, 1999)), null);
});

test("volumes: ranges are joined", () => {
  assert.equal(ranges([3, 5, 6, 7, 10]), "3, 5–7, 10");
  assert.equal(ranges([]), "");
});
