import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireAdmin, requireReady } from "../auth/middleware";
import { logActivity } from "../activity";

// Admin-only: draw a book cover with Google Gemini. The key stays here (wrangler secret GEMINI_API_KEY); the browser
// gets the picture back to preview, and only a cover the admin chooses is saved, through the normal cover upload.
export const aicover = new Hono<AppEnv>();
aicover.use("*", requireReady, requireAdmin);

const DEFAULT_MODEL = "gemini-2.5-flash-image";
const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

aicover.get("/status", (c) => c.json({ enabled: !!c.env.GEMINI_API_KEY }));

aicover.post("/", async (c) => {
  const key = c.env.GEMINI_API_KEY;
  if (!key) return c.json({ error: "Gemini isn’t set up. Add the GEMINI_API_KEY secret." }, 503);
  const b = await c.req.json<{ title?: string; authors?: string; description?: string; hint?: string }>().catch(() => ({}) as any);
  const title = clip(b.title, 200), authors = clip(b.authors, 200), description = clip(b.description, 600), hint = clip(b.hint, 300);
  if (!title) return c.json({ error: "The book needs a title first." }, 400);
  const prompt = [
    `Design a front cover for a book, portrait orientation, 2:3.`,
    `Title: "${title}".`, authors ? `Author: ${authors}.` : "",
    description ? `About the book: ${description}` : "",
    hint ? `Style: ${hint}.` : "Style: tasteful, professional, readable at thumbnail size.",
    `Show the title${authors ? " and the author's name" : ""} as clear, correctly spelled lettering on the cover. No other text, no borders, no mock-up, no book edges; the picture is the flat cover only.`,
  ].filter(Boolean).join(" ");
  const model = c.env.GEMINI_IMAGE_MODEL || DEFAULT_MODEL;
  const call = (imageConfig: boolean) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"], ...(imageConfig ? { imageConfig: { aspectRatio: "2:3" } } : {}) } }),
    signal: AbortSignal.timeout(90_000),
  });
  let res: Response;
  try {
    res = await call(true);
    if (res.status === 400) res = await call(false); // a model that doesn't know the aspect-ratio setting
  } catch { return c.json({ error: "Gemini took too long or couldn’t be reached. Try again." }, 504); }
  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    console.error("gemini error", res.status, JSON.stringify(data?.error ?? data)?.slice(0, 500));
    return c.json({ error: res.status === 429 ? "Gemini’s limit was reached. Try again later." : `Gemini refused the request (${res.status}). ${clip(data?.error?.message, 160)}`.trim() }, 502);
  }
  const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];
  const img = parts.map((p) => p.inlineData ?? p.inline_data).find((d) => d?.data);
  if (!img) return c.json({ error: "Gemini didn’t return a picture (it may have declined this one). Change the style hint and try again." }, 502);
  const bin = Uint8Array.from(atob(img.data), (ch) => ch.charCodeAt(0));
  void logActivity(c, "book.cover", { type: "setting", id: null, label: title }, "generated a cover with Gemini (not saved yet)");
  return new Response(bin, { headers: { "content-type": img.mimeType ?? img.mime_type ?? "image/png", "cache-control": "no-store" } });
});
