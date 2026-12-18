/** Draws a quote as a shareable picture (done in the browser; nothing is sent anywhere). */
export interface QuoteInfo { text: string; title: string; authors: string[]; where?: string; footer?: string }
export interface CardStyle { id: string; name: string; bg: string | [string, string]; fg: string; accent: string; muted: string }

export const CARD_STYLES: CardStyle[] = [
  { id: "paper", name: "Paper", bg: "#faf7f0", fg: "#1f1b16", accent: "#b45309", muted: "#6b6258" },
  { id: "ink", name: "Ink", bg: "#14161a", fg: "#f2efe8", accent: "#e0b15a", muted: "#a8a39a" },
  { id: "sepia", name: "Sepia", bg: "#efe0c3", fg: "#3b2a18", accent: "#8a4b14", muted: "#6f5a42" },
  { id: "dusk", name: "Dusk", bg: ["#3b2a6b", "#c2587a"], fg: "#ffffff", accent: "#ffd7a8", muted: "#f1d9e6" },
  { id: "forest", name: "Forest", bg: ["#0f3d36", "#2f7d5b"], fg: "#f4fff9", accent: "#bff0d4", muted: "#cde9dc" },
];

export const CARD_W = 1080;
/** How big the saved picture is: the layout is drawn the same and scaled, so a smaller one is a smaller file. */
export interface CardSize { id: "small" | "medium" | "full"; name: string; scale: number }
export const CARD_SIZES: CardSize[] = [
  { id: "small", name: "Small", scale: 0.45 },
  { id: "medium", name: "Medium", scale: 2 / 3 },
  { id: "full", name: "Full", scale: 1 },
];
/** "post": a 4:5 picture for chats and feeds. "story": full-screen 9:16 for Snapchat, Instagram and WhatsApp stories, with room left clear where those apps draw their own buttons. */
export interface CardShape { id: "post" | "story"; name: string; h: number; safeTop: number; safeBottom: number }
export const CARD_SHAPES: CardShape[] = [
  { id: "post", name: "Post (4:5)", h: 1350, safeTop: 0, safeBottom: 0 },
  { id: "story", name: "Story (full screen)", h: 1920, safeTop: 220, safeBottom: 300 },
];
const SERIF = `Georgia, "Times New Roman", serif`;
const rtlText = (s: string) => /[֐-ࣿיִ-﷿ﹰ-﻿]/.test(s);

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

export async function drawQuoteCard(info: QuoteInfo, style: CardStyle, shape: CardShape = CARD_SHAPES[0]!, scale = 1): Promise<Blob | null> {
  try { await (document as any).fonts?.ready; } catch { /* draw with what is there */ }
  const canvas = document.createElement("canvas");
  const CARD_H = shape.h;
  canvas.width = Math.round(CARD_W * scale); canvas.height = Math.round(CARD_H * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(scale, scale);
  const rtl = rtlText(info.text);
  ctx.direction = rtl ? "rtl" : "ltr";
  ctx.textAlign = rtl ? "right" : "left";
  const pad = 96, x = rtl ? CARD_W - pad : pad, max = CARD_W - pad * 2;

  if (Array.isArray(style.bg)) { const g = ctx.createLinearGradient(0, 0, CARD_W, CARD_H); g.addColorStop(0, style.bg[0]); g.addColorStop(1, style.bg[1]); ctx.fillStyle = g; }
  else ctx.fillStyle = style.bg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // the big opening mark
  ctx.fillStyle = style.accent; ctx.font = `bold 220px ${SERIF}`; ctx.textBaseline = "alphabetic";
  ctx.fillText("“", x, 300 + shape.safeTop);

  // the quote: the biggest size that fits, shrinking for long passages
  const srcTop = CARD_H - 290 - shape.safeBottom; // where the source block starts
  const top = 340 + shape.safeTop, bottom = srcTop - 50, maxH = bottom - top;
  let size = 68, lines: string[] = [], lh = 0;
  for (; size >= 30; size -= 2) {
    ctx.font = `${size}px ${SERIF}`; lh = Math.round(size * 1.38);
    lines = wrap(ctx, info.text, max);
    if (lines.length * lh <= maxH) break;
  }
  if (size < 30) { size = 30; ctx.font = `30px ${SERIF}`; lh = 41; }
  const fit = Math.floor(maxH / lh);
  if (lines.length > fit) { // far too long even at the smallest size: cut with an ellipsis
    lines = lines.slice(0, fit);
    let last = lines[fit - 1]!;
    while (last.length > 1 && ctx.measureText(last + "…").width > max) last = last.slice(0, -1);
    lines[fit - 1] = last.trimEnd() + "…";
  }
  ctx.fillStyle = style.fg;
  const used = lines.length * lh;
  let y = top + Math.max(0, (maxH - used) / 2) + size; // short quotes sit in the middle of the space
  for (const l of lines) { ctx.fillText(l, x, y); y += lh; }

  // the source: book, author, where in the book
  ctx.fillStyle = style.accent; ctx.fillRect(rtl ? CARD_W - pad - 90 : pad, srcTop, 90, 6);
  ctx.fillStyle = style.fg; ctx.font = `bold 44px ${SERIF}`;
  const shorten = (s: string, font: string) => { ctx.font = font; let t = s; while (t.length > 1 && ctx.measureText(t).width > max) t = t.slice(0, -1); return t === s ? s : t.trimEnd() + "…"; };
  ctx.fillText(shorten(info.title, `bold 44px ${SERIF}`), x, srcTop + 70);
  ctx.fillStyle = style.muted;
  let by = srcTop + 70;
  const authors = info.authors.join(", ");
  if (authors) { by += 54; ctx.fillText(shorten(authors, `36px ${SERIF}`), x, by); }
  if (info.where) { by += 50; ctx.fillText(shorten(info.where, `30px ${SERIF}`), x, by); }

  // a small mark at the bottom: the library's icon and the name its owner gave it
  if (info.footer) {
    const icon = await new Promise<HTMLImageElement | null>((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = "/icon-192.png"; });
    const fy = srcTop + 250, s = 44, gap = 16;
    ctx.font = `28px ${SERIF}`; ctx.fillStyle = style.muted;
    const name = shorten(info.footer, `28px ${SERIF}`);
    const tw = ctx.measureText(name).width, total = (icon ? s + gap : 0) + tw;
    let left = rtl ? CARD_W - pad - total : pad;
    ctx.save(); ctx.globalAlpha = 0.9;
    if (icon) { ctx.beginPath(); ctx.roundRect(left, fy - s + 8, s, s, 10); ctx.clip(); ctx.drawImage(icon, left, fy - s + 8, s, s); left += s + gap; }
    ctx.restore();
    ctx.direction = "ltr"; ctx.textAlign = "left"; ctx.font = `28px ${SERIF}`; ctx.fillStyle = style.muted;
    ctx.fillText(name, left, fy);
  }
  return new Promise((res) => canvas.toBlob(res, "image/png"));
}
