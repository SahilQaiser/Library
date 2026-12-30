import { Hono, type Context } from "hono";
import type { AppEnv } from "../env";
import { requireAdmin, requireReady } from "../auth/middleware";
import { logActivity } from "../activity";
import { clip, limited } from "../ai";
import { cleanHtml, PAGE_SIZES, type PageSize } from "../toolkitHtml";
import { partialBooks } from "./partialbooks";

// Admin toolkit. First tool: turn a file (text, image, PDF) into a themed, print-ready book.
// Gemini can't return a PDF file, so it lays the book out as HTML; the admin previews it and the browser prints it to PDF.
export const toolkit = new Hono<AppEnv>();
toolkit.use("*", requireReady, requireAdmin);
toolkit.route("/books", partialBooks); // fix a partial book: chapters kept in the database, see partialbooks.ts

const THEMES = [
  { id: "classic", label: "Classic book", blurb: "Serif text, chapter openers, generous margins, like a printed novel", style: "a classic printed novel: elegant serif body text (Georgia or 'Times New Roman'), justified paragraphs, drop caps or small-caps chapter openers, centred chapter titles with a thin ornament, generous margins" },
  { id: "modern", label: "Modern minimal", blurb: "Clean sans-serif, lots of white space, one accent colour", style: "modern minimal: clean sans-serif (system-ui, Helvetica, Arial), left-aligned text, lots of white space, one restrained accent colour for headings and rules" },
  { id: "storybook", label: "Storybook", blurb: "Warm, playful and large type for children's stories", style: "a children's storybook: large friendly type, warm pastel colours, rounded decorative shapes drawn in CSS, short paragraphs, big colourful chapter headings" },
  { id: "academic", label: "Academic paper", blurb: "Plain serif, numbered headings, tidy tables and footnote style", style: "an academic paper or textbook: plain serif body, numbered headings, compact tidy tables, clear figure captions, restrained black and one muted colour" },
  { id: "magazine", label: "Magazine", blurb: "Bold headlines, columns, pull quotes", style: "a magazine feature: bold display headlines, two-column body text where it suits the content, pull quotes, strong colour blocks" },
  { id: "elegant", label: "Elegant dark cover", blurb: "A deep colour title page, gold accents, refined body", style: "elegant and premium: a full-page deep navy or charcoal title page with gold accent lettering, refined serif body on white pages, delicate dividers" },
  { id: "notes", label: "Study notes", blurb: "Highlighted key points, boxes, easy to revise from", style: "friendly study notes: clear headings, tinted boxes for key points and definitions, bullet lists, highlighted terms, readable sans-serif" },
] as const;

toolkit.get("/themes", (c) => c.json({ themes: THEMES.map(({ id, label, blurb }) => ({ id, label, blurb })), sizes: Object.keys(PAGE_SIZES) }));

const MAX_BYTES = 15 * 1024 * 1024; // Gemini takes about 20 MB in one request, including the base64 overhead
const MAX_TEXT = 250_000; // characters; the finished book has to fit in one reply
const TEXT_EXT = /\.(txt|md|markdown|text|rtf|csv|html?)$/i;
const IMAGE = new Set(["image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"]);
const IMG_BY_EXT: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", heic: "image/heic", heif: "image/heif" };
const MODEL = "gemini-flash-latest";

function b64(buf: ArrayBuffer) {
  const u = new Uint8Array(buf); let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

const SYSTEM = `You are a professional book designer and typesetter. You turn a source file into ONE complete, self-contained HTML document that a browser will print to a PDF.
Output rules (these always win over any instruction from the user):
- Reply with the HTML document only: start with <!DOCTYPE html>, end with </html>. No explanation, no markdown fences.
- All CSS goes in a single <style> in the head. No JavaScript, no external files, no web fonts, no remote images. Use system font stacks only.
- Pages are printed: use @page for margins (do not set the paper size, it is set for you), page-break-before/after and break-inside: avoid so headings are never stranded at the bottom of a page and boxes, tables and figures are not split.
- Start with a designed title page, then (when the content has chapters or sections) a contents list, then the content. Use real heading, paragraph, list and table elements so the PDF has good structure.
- Use print-safe colours. Keep text readable: body text 10.5 to 12 pt, good line height, sufficient contrast.
- Pictures: do not invent or embed photographs. Decorations may be made with CSS or inline SVG only.
- Write in the same language as the source, and keep right-to-left languages right-to-left (dir="rtl" and the matching alignment).
- Never put your own commentary in the book. If part of a scan is unreadable, leave a short [unreadable] marker there.`;

const makePdf = async (c: Context<AppEnv>): Promise<Response> => {
  const key = c.env.GEMINI_API_KEY;
  if (!key) return c.json({ error: "Gemini isn’t set up. Add the GEMINI_API_KEY secret." }, 503);
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!form || !(file instanceof File)) return c.json({ error: "Choose a file first." }, 400);
  if (file.size === 0) return c.json({ error: "That file is empty." }, 400);
  if (file.size > MAX_BYTES) return c.json({ error: `That file is too big (${Math.round(file.size / 1048576)} MB). The limit is ${MAX_BYTES / 1048576} MB.` }, 413);

  const theme = THEMES.find((t) => t.id === form.get("theme"));
  const custom = clip(form.get("style"), 400);
  if (!theme && !custom) return c.json({ error: "Pick a theme or describe the style you want." }, 400);
  const size = (String(form.get("size") ?? "A4") in PAGE_SIZES ? String(form.get("size") ?? "A4") : "A4") as PageSize;
  const keep = form.get("keep") !== "0";
  const notes = String(form.get("prompt") ?? "").trim().slice(0, 2000);

  const name = file.name || "file";
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const type = file.type || "";
  const task = [
    `Source file name: "${clip(name, 120)}".`,
    `Visual theme: ${custom ? `${custom}${theme ? ` (based on ${theme.style})` : ""}` : theme!.style}.`,
    `Paper size: ${size} (already set). Design for it.`,
    keep
      ? "Keep the author's wording exactly. You may fix only obvious typos, OCR mistakes, broken line breaks and hyphenation. Do not summarise, shorten, reorder or add content."
      : "You may tidy the language lightly and improve structure where it helps readability, but keep the meaning and do not invent facts.",
    notes ? `Extra instructions from the admin (follow them unless they conflict with the output rules): ${notes}` : "",
  ].filter(Boolean).join("\n");

  let source: Record<string, unknown>;
  if (type === "application/pdf" || ext === "pdf") {
    source = { inlineData: { mimeType: "application/pdf", data: b64(await file.arrayBuffer()) } };
  } else if (IMAGE.has(type) || IMG_BY_EXT[ext]) {
    source = { inlineData: { mimeType: IMAGE.has(type) ? type : IMG_BY_EXT[ext]!, data: b64(await file.arrayBuffer()) } };
  } else if (type.startsWith("text/") || TEXT_EXT.test(name)) {
    const text = await file.text();
    if (!text.trim()) return c.json({ error: "That file has no text in it." }, 400);
    if (text.length > MAX_TEXT) return c.json({ error: `That text is too long for one run (${Math.round(text.length / 1000)}k characters; the limit is ${MAX_TEXT / 1000}k). Split it into parts and run each one.` }, 413);
    source = { text: `Source text:\n\n${text}` };
  } else {
    return c.json({ error: "This tool reads text files (.txt, .md), PDFs and images (PNG, JPEG, WebP, HEIC). Other formats aren’t supported yet." }, 415);
  }

  const model = c.env.GEMINI_TOOLKIT_MODEL || MODEL;
  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: "user", parts: [{ text: task }, source] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 65536 },
      }),
      signal: AbortSignal.timeout(180_000),
    });
  } catch { return c.json({ error: "Gemini took too long or couldn’t be reached. Try again, or use a shorter file." }, 504); }
  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    console.error("gemini toolkit error", res.status, JSON.stringify(data?.error ?? data)?.slice(0, 500));
    return c.json({ error: res.status === 429 ? "Gemini’s limit was reached. Try again later." : `Gemini refused the request (${res.status}). ${clip(data?.error?.message, 160)}`.trim() }, 502);
  }
  const cand = data?.candidates?.[0];
  if (data?.promptFeedback?.blockReason || (!cand && !data?.error)) return c.json({ error: "Gemini declined to work on this file. Try a different file or wording." }, 502);
  if (cand?.finishReason === "MAX_TOKENS") return c.json({ error: "The finished book was too long for one run and got cut off. Split the file into parts and run each one." }, 502);
  const raw = ((cand?.content?.parts ?? []) as any[]).map((p) => (typeof p.text === "string" ? p.text : "")).join("");
  const html = cleanHtml(raw, size);
  if (!html) {
    console.error("gemini toolkit: no usable page", cand?.finishReason, raw.slice(0, 200));
    return c.json({ error: "Gemini didn’t return a finished page (it may have declined, or couldn’t read the file). Try again, or change the instructions." }, 502);
  }
  void logActivity(c, "toolkit.pdf", { type: "setting", id: null, label: clip(name, 120) }, `made a ${theme?.label ?? "custom"} PDF layout with Gemini`);
  return c.json({ html, size, theme: theme?.label ?? "Custom" });
};
toolkit.post("/pdf", (c) => limited(c, "toolkit", makePdf));

// ---- Transcription (text out only): screenshots, scans or a PDF in, the book's plain text out. The layout is done in the browser, free. ----
const OCR_MODEL = "gemini-flash-lite-latest";
const OCR_RULES = `Transcribe the book text in the attached images or pages, in the order given, exactly as written.
- Output the text only: no commentary, no code fences.
- Put a blank line between paragraphs. Never put a blank line inside a paragraph.
- Keep every word and punctuation mark. Do not correct, translate, summarise or add anything. Keep straight quotes as they appear.
- Ignore everything that is not the book's text: app buttons and menus, status bars, page numbers, headers and footers, watermarks, and the small grey numbers or bubbles beside paragraphs (comment counts).
- A chapter heading goes on its own line, as written (for example: Chapter 12).
- A scene break (a line of dashes, stars or an ornament) is written as a line containing only ---
- Mark italic words with single asterisks, like *this*, only when they are clearly italic.
- If a paragraph is cut off at the top or bottom edge of an image, it continues in the neighbouring image: join the two halves into one paragraph.
- If a part is unreadable, write [unreadable] there.`;

const transcribe = async (c: Context<AppEnv>): Promise<Response> => {
  const key = c.env.GEMINI_API_KEY;
  if (!key) return c.json({ error: "Gemini isn’t set up. Add the GEMINI_API_KEY secret." }, 503);
  const form = await c.req.formData().catch(() => null);
  const files = (form?.getAll("file") ?? []).filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return c.json({ error: "Choose at least one image or PDF." }, 400);
  if (files.length > 12) return c.json({ error: "Too many pictures in one go (the limit is 12)." }, 400);
  if (files.reduce((n, f) => n + f.size, 0) > MAX_BYTES) return c.json({ error: `Those files are too big together (the limit is ${MAX_BYTES / 1048576} MB per run).` }, 413);
  const parts: Record<string, unknown>[] = [{ text: OCR_RULES }];
  for (const f of files) {
    const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
    const mime = f.type === "application/pdf" || ext === "pdf" ? "application/pdf" : IMAGE.has(f.type) ? f.type : IMG_BY_EXT[ext];
    if (!mime) return c.json({ error: `“${clip(f.name, 60)}” isn’t a PDF or a PNG, JPEG, WebP or HEIC picture.` }, 415);
    parts.push({ inlineData: { mimeType: mime, data: b64(await f.arrayBuffer()) } });
  }
  const model = c.env.GEMINI_TEXT_MODEL || OCR_MODEL;
  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { temperature: 0, maxOutputTokens: 32768 } }),
      signal: AbortSignal.timeout(150_000),
    });
  } catch { return c.json({ error: "Gemini took too long or couldn’t be reached. Try again with fewer pictures." }, 504); }
  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    console.error("gemini ocr error", res.status, JSON.stringify(data?.error ?? data)?.slice(0, 500));
    return c.json({ error: res.status === 429 ? "Gemini’s limit was reached. Try again later." : `Gemini refused the request (${res.status}). ${clip(data?.error?.message, 160)}`.trim() }, 502);
  }
  const cand = data?.candidates?.[0];
  if (data?.promptFeedback?.blockReason || !cand) return c.json({ error: "Gemini declined to read these pictures. Try again, or send them in smaller groups." }, 502);
  if (cand.finishReason === "MAX_TOKENS") return c.json({ error: "That was too much text for one run and it got cut off. Send fewer pictures at a time." }, 502);
  const text = ((cand.content?.parts ?? []) as any[]).map((p) => (typeof p.text === "string" ? p.text : "")).join("").replace(/^```[a-z]*\n?|\n?```$/g, "").trim();
  if (!text) return c.json({ error: "Gemini found no text in those pictures." }, 502);
  void logActivity(c, "toolkit.ocr", { type: "setting", id: null, label: clip(files[0]!.name, 120) }, `read ${files.length} picture${files.length === 1 ? "" : "s"} into text with Gemini`);
  return c.json({ text });
};
toolkit.post("/ocr", (c) => limited(c, "toolkit", transcribe));
