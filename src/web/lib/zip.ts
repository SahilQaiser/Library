/**
 * A small ZIP writer for downloading several books at once. Files are stored as they are (EPUB and PDF are
 * already compressed), so building the archive is cheap and happens entirely on the reader's device.
 */
export interface ZipEntry { name: string; data: Blob }

const MAX_TOTAL = 4 * 1024 * 1024 * 1024 - 64 * 1024 * 1024; // plain ZIP (no ZIP64): stay under 4 GiB
const TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();

/** CRC-32 of a blob, read in pieces so the page stays responsive. */
export async function crc32(data: Blob): Promise<number> {
  let crc = -1;
  const reader = data.stream().getReader();
  let sinceYield = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    for (let i = 0; i < value.length; i++) crc = TABLE[(crc ^ value[i]!) & 0xff]! ^ (crc >>> 8);
    sinceYield += value.length;
    if (sinceYield > 4 * 1024 * 1024) { sinceYield = 0; await new Promise((r) => setTimeout(r, 0)); }
  }
  return (crc ^ -1) >>> 0;
}

function dosTime(d: Date) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Build a ZIP file from the given entries. Names must be unique; `onProgress` gets 0..1. */
export async function makeZip(entries: ZipEntry[], onProgress?: (fraction: number) => void, when = new Date()): Promise<Blob> {
  if (entries.length > 65534) throw new Error("Too many files for one ZIP");
  const total = entries.reduce((n, e) => n + e.data.size, 0);
  if (total > MAX_TOTAL) throw new Error("These books add up to more than 4 GB. Download them in smaller groups.");
  const enc = new TextEncoder();
  const { time, date } = dosTime(when);
  const parts: BlobPart[] = [];
  const central: BlobPart[] = [];
  let cdSize = 0;
  let offset = 0;
  let done = 0;
  for (const e of entries) {
    const name = enc.encode(e.name);
    const crc = await crc32(e.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);       // version needed
    local.setUint16(6, 0x0800, true);   // flags: names are UTF-8
    local.setUint16(8, 0, true);        // method: stored
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, e.data.size, true);
    local.setUint32(22, e.data.size, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(local.buffer, name, e.data);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, time, true);
    cd.setUint16(14, date, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, e.data.size, true);
    cd.setUint32(24, e.data.size, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);     // where this file's local header starts
    central.push(cd.buffer, name);
    cdSize += 46 + name.length;
    offset += 30 + name.length + e.data.size;
    done += e.data.size;
    onProgress?.(total ? done / total : 1);
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
}

/** A safe, unique file name for inside the ZIP. */
export function zipName(wanted: string, taken: Set<string>): string {
  const clean = wanted.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 150) || "book";
  const dot = clean.lastIndexOf(".");
  const stem = dot > 0 ? clean.slice(0, dot) : clean;
  const ext = dot > 0 ? clean.slice(dot) : "";
  let name = clean, n = 2;
  while (taken.has(name.toLowerCase())) name = `${stem} (${n++})${ext}`;
  taken.add(name.toLowerCase());
  return name;
}
