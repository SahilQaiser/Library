import { Hono, type Context } from "hono";
import type { AppEnv } from "../env";
import { requireAdmin, requireReady } from "../auth/middleware";
import { now } from "../auth/session";
import { logActivity } from "../activity";

// Admin-only: draw a book cover with Google Gemini. The key stays here (wrangler secret GEMINI_API_KEY); the browser
// gets the picture back to preview, and only a cover the admin chooses is saved, through the normal cover upload.
export const aicover = new Hono<AppEnv>();
aicover.use("*", requireReady, requireAdmin);

const DEFAULT_MODEL = "gemini-2.5-flash-image";
const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// ---- daily limits: one shared count for all admins, per day (UTC), so a slip can't spend the Google credit ----
const KINDS_CAP = { cover: { key: "ai.cap.cover", def: 30, noun: "covers" }, describe: { key: "ai.cap.describe", def: 200, noun: "descriptions" } } as const;
type Kind = keyof typeof KINDS_CAP;
const dayKey = (kind: Kind) => `ai.used.${kind}.${new Date().toISOString().slice(0, 10)}`;
const num = (v: string | undefined | null, d: number) => (v != null && Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : d);

async function usage(db: D1Database, kind: Kind) {
  const [cap, used] = await Promise.all([
    db.prepare("SELECT value FROM app_flags WHERE key = ?").bind(KINDS_CAP[kind].key).first<{ value: string }>(),
    db.prepare("SELECT value FROM app_flags WHERE key = ?").bind(dayKey(kind)).first<{ value: string }>(),
  ]);
  return { cap: num(cap?.value, KINDS_CAP[kind].def), used: num(used?.value, 0) };
}

/** Takes one of today's uses in a single statement, so two quick taps can't both slip past the limit. */
async function takeSlot(db: D1Database, kind: Kind): Promise<boolean> {
  const { cap } = await usage(db, kind);
  const r = await db.prepare(
    `INSERT INTO app_flags (key, value, updated_at) SELECT ?, '1', ? WHERE ? > 0
     ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT), updated_at = excluded.updated_at WHERE CAST(value AS INTEGER) < ?`,
  ).bind(dayKey(kind), now(), cap, cap).run();
  return r.meta.changes > 0;
}
const giveBack = (db: D1Database, kind: Kind) =>
  db.prepare("UPDATE app_flags SET value = CAST(MAX(CAST(value AS INTEGER) - 1, 0) AS TEXT) WHERE key = ?").bind(dayKey(kind)).run();

/** Runs a Gemini request inside the daily limit. A request that fails costs nothing, so it gives its use back. */
async function limited(c: Context<AppEnv>, kind: Kind, run: (c: Context<AppEnv>) => Promise<Response>): Promise<Response> {
  if (!(await takeSlot(c.env.DB, kind))) {
    const { cap } = await usage(c.env.DB, kind);
    return c.json({ error: `Today’s limit of ${cap} ${KINDS_CAP[kind].noun} is used up. It starts again tomorrow (UTC), or an admin can raise it in Settings.` }, 429);
  }
  let res: Response;
  try { res = await run(c); } catch (e) { await giveBack(c.env.DB, kind); throw e; }
  if (res.status >= 400) await giveBack(c.env.DB, kind);
  return res;
}

aicover.get("/status", async (c) => {
  const [cover, describe] = await Promise.all([usage(c.env.DB, "cover"), usage(c.env.DB, "describe")]);
  return c.json({ enabled: !!c.env.GEMINI_API_KEY, cover, describe });
});

aicover.put("/limits", async (c) => {
  const b = await c.req.json<{ cover?: number; describe?: number }>().catch(() => ({}) as any);
  for (const kind of ["cover", "describe"] as const) {
    const v = b[kind];
    if (v === undefined) continue;
    if (!Number.isInteger(v) || v < 0 || v > 100000) return c.json({ error: "Enter a whole number from 0 to 100000." }, 400);
    await c.env.DB.prepare("INSERT INTO app_flags (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .bind(KINDS_CAP[kind].key, String(v), now()).run();
  }
  void logActivity(c, "ai.limits", { type: "setting", id: "ai.limits", label: "AI daily limits" }, `covers ${b.cover ?? "unchanged"}, descriptions ${b.describe ?? "unchanged"}`);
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
