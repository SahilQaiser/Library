import { Hono, type Context } from "hono";
import type { AppEnv } from "../env";
import { requireAdmin, requireReady } from "../auth/middleware";
import { now } from "../auth/session";
import { logActivity } from "../activity";
import { clip, geminiImage, KINDS_CAP, limited, usage, yearPerPerson, YEAR_PERSON } from "../ai";

// Admin-only: draw a book cover with Google Gemini. The key stays here (wrangler secret GEMINI_API_KEY); the browser
// gets the picture back to preview, and only a cover the admin chooses is saved, through the normal cover upload.
export const aicover = new Hono<AppEnv>();
aicover.use("*", requireReady, requireAdmin);

aicover.get("/status", async (c) => {
  const [cover, describe, year, toolkit] = await Promise.all([usage(c.env.DB, "cover"), usage(c.env.DB, "describe"), usage(c.env.DB, "year"), usage(c.env.DB, "toolkit")]);
  return c.json({ enabled: !!c.env.GEMINI_API_KEY, cover, describe, year, toolkit, yearPerPerson: await yearPerPerson(c.env.DB) });
});

aicover.put("/limits", async (c) => {
  const b = await c.req.json<{ cover?: number; describe?: number; year?: number; toolkit?: number; yearPerPerson?: number }>().catch(() => ({}) as any);
  const pp = b.yearPerPerson;
  if (pp !== undefined) {
    if (!Number.isInteger(pp) || pp < 0 || pp > 100) return c.json({ error: "Enter a whole number from 0 to 100 for each member's daily limit." }, 400);
    await c.env.DB.prepare("INSERT INTO app_flags (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .bind(YEAR_PERSON.key, String(pp), now()).run();
  }
  for (const kind of ["cover", "describe", "year", "toolkit"] as const) {
    const v = b[kind];
    if (v === undefined) continue;
    if (!Number.isInteger(v) || v < 0 || v > 100000) return c.json({ error: "Enter a whole number from 0 to 100000." }, 400);
    await c.env.DB.prepare("INSERT INTO app_flags (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .bind(KINDS_CAP[kind].key, String(v), now()).run();
  }
  void logActivity(c, "ai.limits", { type: "setting", id: "ai.limits", label: "AI daily limits" }, `covers ${b.cover ?? "unchanged"}, descriptions ${b.describe ?? "unchanged"}, year pictures ${b.year ?? "unchanged"}, toolkit runs ${b.toolkit ?? "unchanged"}, per member ${pp ?? "unchanged"}`);
  return c.json({ ok: true });
});

const makeCover = async (c: Context<AppEnv>): Promise<Response> => {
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
  const res = await geminiImage(c, prompt, "2:3", "Gemini didn’t return a picture (it may have declined this one). Change the style hint and try again.");
  if (res.status >= 400) return res;
  void logActivity(c, "book.cover", { type: "setting", id: null, label: title }, "generated a cover with Gemini (not saved yet)");
  return res;
};
aicover.post("/", (c) => limited(c, "cover", makeCover));

// ---- descriptions (books, authors, bundles) ----
// Text only, a small fraction of the cost of a cover. The draft goes back to the admin's editing box and is saved only if they save it.
const TEXT_MODEL = "gemini-flash-lite-latest";
const KINDS = { book: "a book", author: "an author", bundle: "a bundle (a collection of books read together)" } as const;

const makeDescription = async (c: Context<AppEnv>): Promise<Response> => {
  const key = c.env.GEMINI_API_KEY;
  if (!key) return c.json({ error: "Gemini isn’t set up. Add the GEMINI_API_KEY secret." }, 503);
  const b = await c.req.json<{ kind?: string; name?: string; facts?: string; hint?: string }>().catch(() => ({}) as any);
  const kind = b.kind as keyof typeof KINDS;
  const name = clip(b.name, 300), facts = clip(b.facts, 1500), hint = clip(b.hint, 200);
  if (!KINDS[kind]) return c.json({ error: "Unknown kind" }, 400);
  if (!name) return c.json({ error: "Add a title or name first." }, 400);
  const what = kind === "author"
    ? "a short biography (about 80 to 130 words) for an author's page"
    : kind === "bundle" ? "a short description (about 50 to 100 words) for a collection of books" : "a back-cover style description (about 60 to 120 words) for a book";
  const prompt = [
    `Write ${what}. Subject: ${KINDS[kind]} called "${name}".`,
    facts ? `Known details (use these, they are accurate): ${facts}` : "",
    hint ? `Tone or focus: ${hint}.` : "",
    `Rules: plain text only, no headings, no markdown, no quotation marks around the whole text. Write in the language the known details are written in, otherwise English.`,
    `Only state things you are sure are true. If you do not recognise the subject, write a modest, general description from the known details alone. Never invent plot points, dates, awards, quotes or biographical facts.`,
  ].filter(Boolean).join("\n");
  const model = c.env.GEMINI_TEXT_MODEL || TEXT_MODEL;
  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.5, maxOutputTokens: 2000 } }),
      signal: AbortSignal.timeout(45_000),
    });
  } catch { return c.json({ error: "Gemini took too long or couldn’t be reached. Try again." }, 504); }
  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    console.error("gemini text error", res.status, JSON.stringify(data?.error ?? data)?.slice(0, 500));
    return c.json({ error: res.status === 429 ? "Gemini’s limit was reached. Try again later." : `Gemini refused the request (${res.status}). ${clip(data?.error?.message, 160)}`.trim() }, 502);
  }
  const text = ((data?.candidates?.[0]?.content?.parts ?? []) as any[]).map((p) => (typeof p.text === "string" ? p.text : "")).join("").trim().replace(/^["“]|["”]$/g, "").slice(0, kind === "bundle" ? 3000 : 5000);
  if (!text) return c.json({ error: "Gemini didn’t write anything (it may have declined). Try again." }, 502);
  return c.json({ text });
};
aicover.post("/describe", (c) => limited(c, "describe", makeDescription));
