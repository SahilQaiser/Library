import type { Context } from "hono";
import type { AppEnv } from "./env";
import { now } from "./auth/session";

// Shared by everything that calls Google Gemini: the daily limits that protect the Google credit, and the picture request.

export const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// one shared count per kind, per day (UTC), so a slip can't spend the Google credit
export const KINDS_CAP = {
  cover: { key: "ai.cap.cover", def: 30, noun: "covers" },
  describe: { key: "ai.cap.describe", def: 200, noun: "descriptions" },
  year: { key: "ai.cap.year", def: 60, noun: "year pictures" },
  toolkit: { key: "ai.cap.toolkit", def: 40, noun: "toolkit runs" },
} as const;
export type Kind = keyof typeof KINDS_CAP;
const day = () => new Date().toISOString().slice(0, 10);
const dayKey = (kind: Kind) => `ai.used.${kind}.${day()}`;
export const num = (v: string | undefined | null, d: number) => (v != null && Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : d);

export async function usage(db: D1Database, kind: Kind) {
  const [cap, used] = await Promise.all([
    db.prepare("SELECT value FROM app_flags WHERE key = ?").bind(KINDS_CAP[kind].key).first<{ value: string }>(),
    db.prepare("SELECT value FROM app_flags WHERE key = ?").bind(dayKey(kind)).first<{ value: string }>(),
  ]);
  return { cap: num(cap?.value, KINDS_CAP[kind].def), used: num(used?.value, 0) };
}

/** Takes one use of a counter in a single statement, so two quick taps can't both slip past the limit. */
async function take(db: D1Database, key: string, cap: number): Promise<boolean> {
  const r = await db.prepare(
    `INSERT INTO app_flags (key, value, updated_at) SELECT ?, '1', ? WHERE ? > 0
     ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT), updated_at = excluded.updated_at WHERE CAST(value AS INTEGER) < ?`,
  ).bind(key, now(), cap, cap).run();
  return r.meta.changes > 0;
}
const giveBack = (db: D1Database, key: string) =>
  db.prepare("UPDATE app_flags SET value = CAST(MAX(CAST(value AS INTEGER) - 1, 0) AS TEXT) WHERE key = ?").bind(key).run();

/**
 * Runs a Gemini request inside the daily limit (and, if `person` is given, that person's own daily limit too).
 * A request that fails costs nothing, so it gives its use back.
 */
export async function limited(c: Context<AppEnv>, kind: Kind, run: (c: Context<AppEnv>) => Promise<Response>, person?: { id: string; perDay: number }): Promise<Response> {
  const db = c.env.DB;
  const personKey = person ? `ai.user.${kind}.${person.id}.${day()}` : null;
  if (person && !(await take(db, personKey!, person.perDay))) {
    return c.json({ error: `You’ve used today’s ${person.perDay} ${KINDS_CAP[kind].noun}. It starts again tomorrow (UTC).` }, 429);
  }
  const { cap } = await usage(db, kind);
  if (!(await take(db, dayKey(kind), cap))) {
    if (personKey) await giveBack(db, personKey);
    return c.json({ error: `Today’s limit of ${cap} ${KINDS_CAP[kind].noun} is used up. It starts again tomorrow (UTC), or an admin can raise it in Settings.` }, 429);
  }
  const refund = async () => { await giveBack(db, dayKey(kind)); if (personKey) await giveBack(db, personKey); };
  let res: Response;
  try { res = await run(c); } catch (e) { await refund(); throw e; }
  if (res.status >= 400) await refund();
  return res;
}

/** How many year pictures each member may make a day (an admin sets it in Settings). */
export const YEAR_PERSON = { key: "ai.person.year", def: 3 };
export async function yearPerPerson(db: D1Database) {
  const r = await db.prepare("SELECT value FROM app_flags WHERE key = ?").bind(YEAR_PERSON.key).first<{ value: string }>();
  return num(r?.value, YEAR_PERSON.def);
}

/** How many of this person's tries are left today. */
export async function personLeft(db: D1Database, kind: Kind, userId: string, perDay: number) {
  const row = await db.prepare("SELECT value FROM app_flags WHERE key = ?").bind(`ai.user.${kind}.${userId}.${day()}`).first<{ value: string }>();
  return Math.max(0, perDay - num(row?.value, 0));
}

const DEFAULT_MODEL = "gemini-2.5-flash-image";

/** Asks Gemini for one picture. Returns the picture itself, or a JSON error response. */
export async function geminiImage(c: Context<AppEnv>, prompt: string, aspectRatio: string, empty: string): Promise<Response> {
  const key = c.env.GEMINI_API_KEY;
  if (!key) return c.json({ error: "Gemini isn’t set up. Add the GEMINI_API_KEY secret." }, 503);
  const model = c.env.GEMINI_IMAGE_MODEL || DEFAULT_MODEL;
  const call = (imageConfig: boolean) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"], ...(imageConfig ? { imageConfig: { aspectRatio } } : {}) } }),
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
  if (!img) return c.json({ error: empty }, 502);
  const bin = Uint8Array.from(atob(img.data), (ch) => ch.charCodeAt(0));
  return new Response(bin, { headers: { "content-type": img.mimeType ?? img.mime_type ?? "image/png", "cache-control": "no-store" } });
}
