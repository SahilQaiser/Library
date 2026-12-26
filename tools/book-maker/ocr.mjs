// Screenshots in, plain book text out. Uses Tesseract on this computer: nothing is sent anywhere.
import sharp from "sharp";
import { createWorker } from "tesseract.js";
import { fileURLToPath } from "node:url";
import { cutRows, findRules, fixText, joinParts, paragraphs } from "./lib.mjs";

const PAD = 24; // white border around each piece: Tesseract reads text at the very edge badly
const cache = fileURLToPath(new URL("./.cache", import.meta.url));

export async function startOcr() {
  const w = await createWorker("eng", 1, { cachePath: cache });
  await w.setParameters({ user_defined_dpi: "300" }); // screenshots carry no resolution; this stops a warning on every piece
  return w;
}

/** One screenshot: only dark ink is kept (this removes grey comment bubbles), it is cut into pieces between paragraphs, each piece is read. */
export async function readImage(worker, file, { threshold = 110, onPiece = () => {} } = {}) {
  const { data, info } = await sharp(file).rotate().flatten({ background: "#ffffff" }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height;
  const sample = []; for (let i = 0; i < data.length; i += Math.max(1, Math.floor(data.length / 5000))) sample.push(data[i]);
  const dark = sample.sort((a, b) => a - b)[Math.floor(sample.length / 2)] < 110; // dark mode: flip so the text is dark on light
  const bin = Buffer.alloc(w * h);
  for (let i = 0; i < bin.length; i++) { const v = dark ? 255 - data[i] : data[i]; bin[i] = v < threshold ? 0 : 255; }

  const rows = [], blank = [];
  for (let y = 0; y < h; y++) {
    let count = 0, min = w, max = -1;
    for (let x = 0; x < w; x++) if (bin[y * w + x] === 0) { count++; if (x < min) min = x; if (x > max) max = x; }
    rows.push({ count, min, max }); blank.push(count === 0);
  }
  const rules = findRules(rows, w);
  const cuts = cutRows(blank);
  const lines = [], low = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const top = cuts[i], hh = cuts[i + 1] - top;
    const png = await sharp(bin.subarray(top * w, (top + hh) * w), { raw: { width: w, height: hh, channels: 1 } })
      .extend({ top: PAD, bottom: PAD, left: PAD, right: PAD, background: "#ffffff" }).png().toBuffer();
    const { data: d } = await worker.recognize(png, {}, { blocks: true });
    for (const b of d.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) {
      const t = l.text.trim(); if (!t) continue;
      lines.push({ y0: l.bbox.y0 - PAD + top, y1: l.bbox.y1 - PAD + top, text: t });
      if (l.confidence < 80) low.push({ text: t, conf: Math.round(l.confidence) });
    }
    onPiece(i + 1, cuts.length - 1);
  }
  return { text: fixText(paragraphs(lines, rules)), low, pieces: cuts.length - 1, rules: rules.length };
}

export { joinParts };
