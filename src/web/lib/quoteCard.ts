import { customFamily, ensureCustomFont, isCustomId } from "./customFonts";
import "@fontsource/lora/latin-400.css";
import "@fontsource/lora/latin-700.css";
import "@fontsource/lora/latin-400-italic.css";
import "@fontsource/lora/latin-700-italic.css";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-700.css";
import "@fontsource/inter/latin-400-italic.css";
import "@fontsource/inter/latin-700-italic.css";
import "@fontsource/courier-prime/latin-400.css";
import "@fontsource/courier-prime/latin-700.css";
import "@fontsource/courier-prime/latin-400-italic.css";
import "@fontsource/courier-prime/latin-700-italic.css";
import "@fontsource/caveat/latin-400.css";
import "@fontsource/caveat/latin-700.css";
/** Draws a quote as a shareable picture (done in the browser; nothing is sent anywhere). */
export interface QuoteInfo { text: string; title: string; authors: string[]; where?: string; show?: { title?: boolean; authors?: boolean; where?: boolean }; footer?: string; speaker?: string }
export type FontId = "serif" | "sans" | "mono" | "hand" | `custom:${string}`;
/** A font the admin uploaded, once it has been loaded; anything else follows the design. */
const familyFor = (id: FontId | undefined, fallback: FontId): string => {
  if (id && isCustomId(id)) return `${customFamily(id)}, ${FONTS[0]!.css}`;
  return FONTS.find((f) => f.id === (id ?? fallback))?.css ?? FONTS[0]!.css;
};
export interface CardStyle {
  id: string; name: string; bg: string | [string, string]; fg: string; accent: string; muted: string;
  font?: FontId; bold?: boolean; align?: "start" | "center"; border?: boolean; mark?: boolean;
}

export const CARD_STYLES: CardStyle[] = [
  { id: "paper", name: "Paper", bg: "#faf7f0", fg: "#1f1b16", accent: "#b45309", muted: "#6b6258" },
  { id: "ink", name: "Ink", bg: "#14161a", fg: "#f2efe8", accent: "#e0b15a", muted: "#a8a39a" },
  { id: "sepia", name: "Sepia", bg: "#efe0c3", fg: "#3b2a18", accent: "#8a4b14", muted: "#6f5a42" },
  { id: "dusk", name: "Dusk", bg: ["#3b2a6b", "#c2587a"], fg: "#ffffff", accent: "#ffd7a8", muted: "#f1d9e6" },
  { id: "forest", name: "Forest", bg: ["#0f3d36", "#2f7d5b"], fg: "#f4fff9", accent: "#bff0d4", muted: "#cde9dc" },
  { id: "frame", name: "Frame", bg: "#fffdf8", fg: "#2a2420", accent: "#9a7b4f", muted: "#7a6f63", align: "center", border: true },
  { id: "poster", name: "Poster", bg: "#ffd400", fg: "#111111", accent: "#111111", muted: "#3d3500", font: "sans", bold: true, mark: false },
  { id: "minimal", name: "Minimal", bg: "#ffffff", fg: "#111111", accent: "#111111", muted: "#6b6b6b", font: "sans", mark: false },
  { id: "type", name: "Typewriter", bg: "#0b0f0c", fg: "#8dffa8", accent: "#8dffa8", muted: "#58b36f", font: "mono", mark: false },
  { id: "rose", name: "Rose", bg: ["#fde1ea", "#f7b6cb"], fg: "#4a1d2f", accent: "#b03a6a", muted: "#7d4660", align: "center" },
  { id: "ocean", name: "Ocean", bg: ["#0f2027", "#2c5364"], fg: "#f1fbff", accent: "#7fd6f5", muted: "#a6c9d6" },
];

export const FONTS: { id: Exclude<FontId, `custom:${string}`>; name: string; css: string }[] = [
  { id: "serif", name: "Serif", css: `Lora, Georgia, "Times New Roman", serif` },
  { id: "sans", name: "Sans", css: `Inter, "Helvetica Neue", Arial, system-ui, sans-serif` },
  { id: "mono", name: "Typewriter", css: `"Courier Prime", "Courier New", Courier, monospace` },
  { id: "hand", name: "Handwritten", css: `Caveat, "Segoe Script", "Bradley Hand", "Comic Sans MS", cursive` },
];

export const CARD_W = 1080;
/** Saved pictures are 720 pixels wide: sharp on a phone and a small file. The layout is drawn at 1080 and scaled. */
export const MEDIUM = 2 / 3;
/** "post": a 4:5 picture for chats and feeds. "story": full-screen 9:16 for Snapchat, Instagram and WhatsApp stories, with room left clear where those apps draw their own buttons. */
export interface CardShape { id: "post" | "story"; name: string; h: number; safeTop: number; safeBottom: number }
export const CARD_SHAPES: CardShape[] = [
  { id: "post", name: "Post (4:5)", h: 1350, safeTop: 0, safeBottom: 0 },
  { id: "story", name: "Story (full screen)", h: 1920, safeTop: 220, safeBottom: 300 },
];

/** What a person can change on top of a design. Anything left out follows the design. */
export interface Tweaks {
  font?: FontId; footerFont?: FontId; sizeMul?: number; align?: "start" | "center"; bg?: string; fg?: string;
  snap?: ImageBitmap | null; snapInvert?: boolean; snapScale?: number; // snapScale: 1 = as large as fits, smaller values shrink the cut-out
  // a cut-out of a scanned page, shown instead of the quote text (light panel, or dark with the page inverted)
  photo?: ImageBitmap | null; photoX?: number; photoY?: number; dim?: number; // a photo from their own device behind the quote, darkened by `dim` (0..1)
}

const rtlText = (s: string) => /[֐-ࣿיִ-﷿ﹰ-﻿]/.test(s);
const hex6 = (c: string) => /^#[0-9a-f]{6}$/i.test(c);

/** Break text into lines no wider than `max`; a word wider than a whole line is split by letter. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const tryLine = line ? `${line} ${word}` : word;
    if (ctx.measureText(tryLine).width <= max) { line = tryLine; continue; }
    if (line) { lines.push(line); line = ""; }
    if (ctx.measureText(word).width <= max) { line = word; continue; }
    for (const ch of Array.from(word)) { // a very long word, or text without spaces
      if (line && ctx.measureText(line + ch).width > max) { lines.push(line); line = ch; } else line += ch;
    }
  }
  if (line) lines.push(line);
  return lines;
}

let iconCache: Promise<HTMLImageElement | null> | null = null;
/** The library's icon, fetched once. */
const loadIcon = () => (iconCache ??= new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => { iconCache = null; res(null); }; im.src = "/icon-192.png"; }));

const lum = (hex: string) => { const c = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!; };
/** WCAG contrast ratio between two #rrggbb colours (1 to 21). */
export const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

export async function drawQuoteCard(info: QuoteInfo, style: CardStyle, shape: CardShape = CARD_SHAPES[0]!, scale = 1, tw: Tweaks = {}): Promise<Blob | null> {
  try { // the card's fonts load only when used, so ask for every weight and style the card draws before drawing
    const want = tw.font ?? style.font ?? "serif";
    if (isCustomId(want)) await ensureCustomFont(want);
    const wantFoot = tw.footerFont ?? want;
    if (isCustomId(wantFoot)) await ensureCustomFont(wantFoot);
    const fam = familyFor(want, "serif"), footFam = familyFor(wantFoot, "serif");
    const text = `${info.text} ${info.title} ${info.authors.join(" ")} ${info.where ?? ""} ${info.speaker ?? ""} ${info.footer ?? ""}`;
    await Promise.all([...new Set([fam, footFam, FONTS[0]!.css])].flatMap((f) => ["", "bold ", "italic ", "italic bold "].map((v) => (document as any).fonts.load(`${v}40px ${f}`, text))));
  } catch { /* draw with what is there */ }
  const canvas = document.createElement("canvas");
  const CARD_H = shape.h;
  canvas.width = Math.round(CARD_W * scale); canvas.height = Math.round(CARD_H * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(scale, scale);
  const rtl = rtlText(info.text);
  const photo = tw.photo ?? null;
  const family = familyFor(tw.font, style.font ?? "serif");
  const footFamily = familyFor(tw.footerFont ?? tw.font ?? style.font ?? "serif", "serif"); // the footer may have a font of its own
  const center = (tw.align ?? style.align ?? "start") === "center";
  // colours: the design's, then the person's own; over a photo the text is white unless they chose otherwise
  const fg = tw.fg ?? (photo ? "#ffffff" : style.fg);
  const accent = photo ? fg : tw.fg ?? style.accent;
  const muted = tw.fg ? (hex6(tw.fg) ? `${tw.fg}b8` : tw.fg) : photo ? "#ffffffcc" : style.muted;
  const pad = 96, max = CARD_W - pad * 2;
  const x = center ? CARD_W / 2 : rtl ? CARD_W - pad : pad;
  ctx.direction = rtl ? "rtl" : "ltr";
  ctx.textAlign = center ? "center" : rtl ? "right" : "left";
  ctx.textBaseline = "alphabetic";

  // background: a photo (covering the card, then darkened), a flat colour or a gradient
  if (photo) {
    const k = Math.max(CARD_W / photo.width, CARD_H / photo.height);
    const w = photo.width * k, h = photo.height * k;
    ctx.drawImage(photo, (CARD_W - w) * (tw.photoX ?? 0.5), (CARD_H - h) * (tw.photoY ?? 0.5), w, h);
    ctx.fillStyle = `rgba(0,0,0,${Math.min(0.85, Math.max(0.1, tw.dim ?? 0.5))})`; ctx.fillRect(0, 0, CARD_W, CARD_H);
  } else {
    const bg = tw.bg ?? style.bg;
    if (Array.isArray(bg)) { const g = ctx.createLinearGradient(0, 0, CARD_W, CARD_H); g.addColorStop(0, bg[0]); g.addColorStop(1, bg[1]); ctx.fillStyle = g; }
    else ctx.fillStyle = bg;
    ctx.fillRect(0, 0, CARD_W, CARD_H);
  }
  if (style.border) { // a thin frame, kept inside the area the story apps leave clear
    ctx.strokeStyle = accent; ctx.lineWidth = 4;
    ctx.strokeRect(30, 30 + shape.safeTop * 0.5, CARD_W - 60, CARD_H - 60 - shape.safeTop * 0.5 - shape.safeBottom * 0.4);
  }

  // the big opening mark
  const snap = tw.snap ?? null;
  const showMark = style.mark !== false && !snap;
  if (showMark) { ctx.fillStyle = accent; ctx.font = `bold 220px ${FONTS[0]!.css}`; ctx.fillText("“", x, 300 + shape.safeTop); }

  // the quote: the biggest size that fits, shrinking for long passages
  // the source block (book, author, place): a long title or author list wraps onto more lines, and the block grows upwards
  const lineCap = (font: string, text: string, n: number) => {
    ctx.font = font;
    const out = wrap(ctx, text, max);
    if (out.length <= n) return out;
    const kept = out.slice(0, n); let last = kept[n - 1]!;
    while (last.length > 1 && ctx.measureText(last + "…").width > max) last = last.slice(0, -1);
    kept[n - 1] = last.trimEnd() + "…";
    return kept;
  };
  // the source block at the bottom: which parts to show (all by default), drawn in the footer's font
  const showTitle = info.show?.title !== false, showAuthors = info.show?.authors !== false && info.authors.length > 0, showWhere = info.show?.where !== false && !!info.where;
  const hasSource = showTitle || showAuthors || showWhere;
  const titleLines = showTitle ? lineCap(`bold 44px ${footFamily}`, info.title, 3) : [];
  const authorLines = showAuthors ? lineCap(`36px ${footFamily}`, info.authors.join(", "), 2) : [];
  const baseTop = CARD_H - 290 - shape.safeBottom;
  const srcTop = hasSource ? baseTop - Math.max(0, titleLines.length - 1) * 54 - Math.max(0, authorLines.length - 1) * 46 - (showTitle || showAuthors ? 0 : 20) : baseTop + 110;
  const top = (showMark ? 340 : 220) + shape.safeTop, bottom = srcTop - 50, maxH = bottom - top - (info.speaker ? 90 : 0); // room under the quote for "— Dumbledore"
  const weight = style.bold ? "bold " : "";
  const mul = tw.sizeMul ?? 1;
  const biggest = Math.round(68 * mul);
  let size = biggest, lines: string[] = [], lh = 0;
  for (; size >= 30; size -= 2) {
    ctx.font = `${weight}${size}px ${family}`; lh = Math.round(size * 1.38);
    lines = wrap(ctx, info.text, max);
    if (lines.length * lh <= maxH) break;
  }
  if (size < 30) { size = 30; ctx.font = `${weight}30px ${family}`; lh = 41; }
  const fit = Math.floor(maxH / lh);
  if (lines.length > fit) { // far too long even at the smallest size: cut with an ellipsis
    lines = lines.slice(0, fit);
    let last = lines[fit - 1]!;
    while (last.length > 1 && ctx.measureText(last + "…").width > max) last = last.slice(0, -1);
    lines[fit - 1] = last.trimEnd() + "…";
  }
  if (snap) { // a scanned passage: the cut-out sits on a panel, as large as fits
    const ip = 28, k = Math.min(2, (max - ip * 2) / snap.width, (maxH - ip * 2) / snap.height) * Math.min(1, Math.max(0.3, tw.snapScale ?? 1));
    const w = Math.max(1, Math.round(snap.width * k)), h = Math.max(1, Math.round(snap.height * k));
    const pw = w + ip * 2, ph = h + ip * 2, px = (CARD_W - pw) / 2, py = top + Math.max(0, (maxH - ph) / 2);
    const inv = !!tw.snapInvert;
    const pic = document.createElement("canvas"); pic.width = w; pic.height = h;
    const pc = pic.getContext("2d");
    if (pc) {
      pc.imageSmoothingQuality = "high"; pc.drawImage(snap, 0, 0, w, h);
      if (inv) { pc.globalCompositeOperation = "difference"; pc.fillStyle = "#ffffff"; pc.fillRect(0, 0, w, h); } // white page, black ink, flipped
    }
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.28)"; ctx.shadowBlur = 36; ctx.shadowOffsetY = 12;
    ctx.fillStyle = inv ? "#050505" : "#faf7f0";
    ctx.beginPath(); ctx.roundRect(px, py, pw, ph, 22); ctx.fill();
    ctx.restore();
    ctx.save(); ctx.beginPath(); ctx.roundRect(px, py, pw, ph, 22); ctx.clip();
    if (!inv) ctx.globalCompositeOperation = "multiply"; // the page's own paper tone melts into the panel
    ctx.drawImage(pic, px + ip, py + ip);
    ctx.restore();
  }
  ctx.fillStyle = fg;
  let y = top + Math.max(0, (maxH - lines.length * lh) / 2) + size; // short quotes sit in the middle of the space
  for (const l of lines) { ctx.fillText(l, x, y); y += lh; }
  if (info.speaker) { // who said it
    ctx.fillStyle = accent; ctx.font = `italic ${weight}40px ${family}`;
    let who = `\u2014 ${info.speaker}`;
    while (who.length > 3 && ctx.measureText(who).width > max) who = who.slice(0, -2).trimEnd() + "…";
    ctx.fillText(who, x, y - lh + 76);
    ctx.fillStyle = fg;
  }

  // the source: book, author, where in the book
  const shorten = (s: string, font: string) => { ctx.font = font; let t = s; while (t.length > 1 && ctx.measureText(t).width > max) t = t.slice(0, -1); return t === s ? s : t.trimEnd() + "…"; };
  if (hasSource) {
    ctx.fillStyle = accent; ctx.fillRect(center ? (CARD_W - 90) / 2 : rtl ? CARD_W - pad - 90 : pad, srcTop, 90, 6);
    ctx.fillStyle = fg; ctx.font = `bold 44px ${footFamily}`;
    let by = srcTop + 16;
    for (const l of titleLines) { by += 54; ctx.fillText(l, x, by); }
    ctx.fillStyle = muted; ctx.font = `36px ${footFamily}`;
    for (const l of authorLines) { by += l === authorLines[0] ? 54 : 46; ctx.fillText(l, x, by); }
    if (showWhere) { by += 50; ctx.fillText(shorten(info.where!, `30px ${footFamily}`), x, by); }
  }

  // a small mark at the bottom: the library's icon and the name its owner gave it
  if (info.footer) {
    const icon = await loadIcon();
    const fy = baseTop + 238, s = 44, gap = 16;
    const name = shorten(info.footer, `28px ${footFamily}`);
    const w = ctx.measureText(name).width, total = (icon ? s + gap : 0) + w;
    let left = center ? (CARD_W - total) / 2 : rtl ? CARD_W - pad - total : pad;
    if (icon) { ctx.save(); ctx.globalAlpha = 0.9; ctx.beginPath(); ctx.roundRect(left, fy - s + 8, s, s, 10); ctx.clip(); ctx.drawImage(icon, left, fy - s + 8, s, s); ctx.restore(); left += s + gap; }
    ctx.direction = "ltr"; ctx.textAlign = "left"; ctx.font = `28px ${footFamily}`; ctx.fillStyle = muted;
    ctx.fillText(name, left, fy);
  }
  return new Promise((res) => canvas.toBlob(res, "image/png"));
}
