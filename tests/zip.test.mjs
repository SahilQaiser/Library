// The ZIP writer used by "Download all as ZIP": build an archive and read it back independently.
import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32 as nodeCrc32 } from "node:zlib";
import { makeZip, zipName, crc32 } from "../src/web/lib/zip.ts";

const u16 = (b, o) => b.readUInt16LE(o), u32 = (b, o) => b.readUInt32LE(o);

/** Minimal reader: central directory -> [{name, crc, size, data}] */
function read(buf) {
  const eocd = buf.length - 22;
  assert.equal(u32(buf, eocd), 0x06054b50, "end-of-archive marker");
  const count = u16(buf, eocd + 10), cdSize = u32(buf, eocd + 12), cdOff = u32(buf, eocd + 16);
  assert.equal(cdOff + cdSize, eocd, "directory ends where the end marker begins");
  const out = [];
  for (let i = 0, p = cdOff; i < count; i++) {
    assert.equal(u32(buf, p), 0x02014b50);
    const crc = u32(buf, p + 16), size = u32(buf, p + 24), nameLen = u16(buf, p + 28), local = u32(buf, p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    assert.equal(u32(buf, local), 0x04034b50);
    const dataStart = local + 30 + u16(buf, local + 26) + u16(buf, local + 28);
    out.push({ name, crc, size, data: buf.subarray(dataStart, dataStart + size) });
    p += 46 + nameLen;
  }
  return out;
}

test("zip: entries, names, sizes and checksums read back correctly", async () => {
  const big = Buffer.alloc(9 * 1024 * 1024, 7); // bigger than one read chunk
  big.write("hello", 100);
  const files = [
    { name: "01 - Physics Monthly – Dec 2026.pdf", data: new Blob([Buffer.from("PDF-ish bytes")]) },
    { name: "02 - empty.epub", data: new Blob([]) },
    { name: "03 - large.epub", data: new Blob([big]) },
  ];
  const seen = [];
  const zip = Buffer.from(await (await makeZip(files, (f) => seen.push(f))).arrayBuffer());
  const got = read(zip);
  assert.deepEqual(got.map((g) => g.name), files.map((f) => f.name));
  for (const [i, g] of got.entries()) {
    const want = Buffer.from(await files[i].data.arrayBuffer());
    assert.equal(g.size, want.length);
    assert.deepEqual(g.data, want);
    assert.equal(g.crc, nodeCrc32(want) >>> 0, `crc of ${g.name}`);
  }
  assert.equal(seen.at(-1), 1);
});

test("zip: crc32 matches a reference, and names are made safe and unique", async () => {
  assert.equal(await crc32(new Blob([Buffer.from("123456789")])), 0xcbf43926); // the standard check value
  const taken = new Set();
  assert.equal(zipName("a/b:c?.pdf", taken), "a_b_c_.pdf");
  assert.equal(zipName("A_B_C_.pdf", taken), "A_B_C_ (2).pdf");
  const evil = zipName("../../etc/passwd", new Set());
  assert.ok(!/[\\/]/.test(evil) && !evil.startsWith("."), `unsafe name: ${evil}`);
});

test("zip: refuses archives that would not fit a plain ZIP", async () => {
  const fake = { size: 3 * 1024 * 1024 * 1024, stream() { throw new Error("should not be read"); } };
  await assert.rejects(() => makeZip([{ name: "a", data: fake }, { name: "b", data: fake }]), /4 GB/);
});
