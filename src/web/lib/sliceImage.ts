// Long screenshots (a whole chapter in one picture) are too tall to read reliably in one go, so they are cut into pieces.
// Cuts are made on a blank row between paragraphs, never through a line of text.

const TARGET = 2200; // px: about where each piece should end
const SEARCH = 700; // how far back from the target to look for a blank row

/** True for a row with no ink: every sampled pixel is close to the page colour (so the grey comment bubbles don't count as ink). */
function blankRows(data: Uint8ClampedArray, w: number, h: number): boolean[] {
  const lum = (i: number) => data[i]! * 0.3 + data[i + 1]! * 0.59 + data[i + 2]! * 0.11;
  const sample: number[] = [];
  for (let y = 0; y < h; y += Math.max(1, Math.floor(h / 200))) sample.push(lum((y * w + 2) * 4));
  sample.sort((a, b) => a - b);
  const bg = sample[Math.floor(sample.length / 2)]!;
  const out: boolean[] = [];
  for (let y = 0; y < h; y++) {
    let ink = false;
    for (let x = 0; x < w; x += 2) { if (Math.abs(lum((y * w + x) * 4) - bg) > 70) { ink = true; break; } }
    out.push(!ink);
  }
  return out;
}

/** Returns the file as is when it is short enough, otherwise a list of JPEG pieces in reading order. */
export async function sliceTall(file: File): Promise<File[]> {
  if (!file.type.startsWith("image/") || file.type === "image/heic" || file.type === "image/heif") return [file];
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return [file];
  try {
    if (bmp.height <= TARGET * 1.4) return [file];
    const full = document.createElement("canvas");
    full.width = bmp.width; full.height = bmp.height;
    const g = full.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(bmp, 0, 0);
    const blank = blankRows(g.getImageData(0, 0, bmp.width, bmp.height).data, bmp.width, bmp.height);
    const cuts: number[] = [0];
    while (bmp.height - cuts[cuts.length - 1]! > TARGET * 1.3) {
      const from = cuts[cuts.length - 1]!;
      let cut = from + TARGET;
      for (let y = from + TARGET; y > from + TARGET - SEARCH; y--) { if (blank[y] && blank[y - 1] && blank[y + 1]) { cut = y; break; } }
      cuts.push(cut);
    }
    cuts.push(bmp.height);
    const base = file.name.replace(/\.[^.]+$/, "");
    const pieces: File[] = [];
    for (let i = 0; i < cuts.length - 1; i++) {
      const h = cuts[i + 1]! - cuts[i]!;
      const c = document.createElement("canvas");
      c.width = bmp.width; c.height = h;
      c.getContext("2d")!.drawImage(full, 0, cuts[i]!, bmp.width, h, 0, 0, bmp.width, h);
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.88));
      if (!blob) return [file];
      pieces.push(new File([blob], `${base}-${String(i + 1).padStart(2, "0")}.jpg`, { type: "image/jpeg" }));
    }
    return pieces;
  } finally { bmp.close(); }
}

/** File names in natural order (page2 before page10), the way people expect screenshots to be read. */
export const byName = (a: File, b: File) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
