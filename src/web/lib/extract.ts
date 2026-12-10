import { makeBook } from "../../../vendor/foliate-js/view.js";

export type Format = "epub" | "mobi" | "azw3" | "pdf";

export interface Extracted {
  sha256: string;
  format: Format;
  title: string;
  authors: string[];
  series: string | null;
  seriesIndex: number | null;
  description: string | null;
  language: string | null;
  publisher: string | null;
  cover: Blob | null;
}

export function detectFormat(name: string): Format | null {
  const ext = name.split(".").pop()?.toLowerCase();
  if (ext === "epub" || ext === "mobi" || ext === "pdf") return ext;
  if (ext === "azw3" || ext === "azw") return "azw3";
  return null;
}

export async function sha256(file: Blob): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// foliate metadata fields can be strings, language maps, or {name} objects.
const text = (x: any): string | null => {
  if (x == null) return null;
  if (typeof x === "string") return x.trim() || null;
  if (Array.isArray(x)) return x.map(text).filter(Boolean).join(", ") || null;
  if (typeof x === "object") return text(x.name ?? Object.values(x)[0]);
  return String(x);
};
const list = (x: any): string[] => {
  if (x == null) return [];
  const arr = Array.isArray(x) ? x : [x];
  return arr.map(text).filter((s): s is string => !!s);
};

async function toWebp(blob: Blob, maxWidth = 400): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, maxWidth / bmp.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return await new Promise((res) => canvas.toBlob(res, "image/webp", 0.82));
  } catch {
    return null;
  }
}

export async function extract(file: File): Promise<Extracted> {
  const format = detectFormat(file.name);
  if (!format) throw new Error("Unsupported file type (use EPUB, MOBI/AZW3 or PDF)");
  const [hash, book] = await Promise.all([
    sha256(file),
    makeBook(file).catch(() => { throw new Error("Could not read this file (corrupt or DRM-protected?)"); }),
  ]);
  try {
    const m = book.metadata ?? {};
    const series = m.belongsTo?.series;
    const s = Array.isArray(series) ? series[0] : series;
    let cover: Blob | null = null;
    try {
      let c = await book.getCover?.();
      if (typeof c === "string") c = await (await fetch(c)).blob();
      if (c) cover = await toWebp(c);
    } catch { /* covers are optional */ }
    const idx = Number(s?.position);
    return {
      sha256: hash,
      format,
      title: text(m.title) ?? file.name.replace(/\.[^.]+$/, ""),
      authors: list(m.author),
      series: text(s?.name ?? s),
      seriesIndex: Number.isFinite(idx) ? idx : null,
      description: text(m.description),
      language: text(m.language),
      publisher: text(m.publisher),
      cover,
    };
  } finally {
    book.destroy?.();
  }
}
