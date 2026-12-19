import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireAdmin, requireReady } from "../auth/middleware";

// Fonts for the quote pictures. An admin uploads TrueType files; everyone signed in can use them.
export const fonts = new Hono<AppEnv>();
fonts.use("*", requireReady);

const MAX_BYTES = 3 * 1024 * 1024;
const MAX_FONTS = 12;
const isTtf = (b: Uint8Array) => b.length > 12 && ((b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) || (b[0] === 0x74 && b[1] === 0x72 && b[2] === 0x75 && b[3] === 0x65)); // 00 01 00 00, or "true"
const cleanName = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
const WEIGHT = /^(regular|bold)$/;

fonts.get("/", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, name, regular_key, bold_key, v FROM quote_fonts WHERE regular_key IS NOT NULL ORDER BY name COLLATE NOCASE").all<{ id: string; name: string; regular_key: string; bold_key: string | null; v: number }>();
  return c.json({ fonts: results.map((f) => ({ id: f.id, name: f.name, v: f.v, hasBold: !!f.bold_key })) });
});

fonts.post("/", requireAdmin, async (c) => {
  const b = await c.req.json<{ name?: string }>().catch(() => ({} as { name?: string }));
  const name = cleanName(b.name);
  if (!name) return c.json({ error: "Give the font a name" }, 400);
  const count = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM quote_fonts").first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_FONTS) return c.json({ error: `You can keep up to ${MAX_FONTS} fonts. Remove one first.` }, 400);
  const taken = await c.env.DB.prepare("SELECT 1 FROM quote_fonts WHERE name = ? COLLATE NOCASE").bind(name).first();
  if (taken) return c.json({ error: "There is already a font with that name" }, 409);
  const id = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO quote_fonts (id, name, created_at) VALUES (?,?,?)").bind(id, name, now()).run();
  return c.json({ id });
});

/** The TrueType file itself (raw bytes), for the regular or the bold weight. */
fonts.put("/:id/:weight", requireAdmin, async (c) => {
  const { id, weight } = c.req.param();
  if (!WEIGHT.test(weight)) return c.json({ error: "Not found" }, 404);
  const old = await c.env.DB.prepare("SELECT regular_key, bold_key, v FROM quote_fonts WHERE id = ?").bind(id).first<{ regular_key: string | null; bold_key: string | null; v: number }>();
  if (!old) return c.json({ error: "Not found" }, 404);
  const len = Number(c.req.header("content-length"));
  if (!len || len > MAX_BYTES) return c.json({ error: "The font file must be under 3 MB" }, 400);
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.length > MAX_BYTES || !isTtf(bytes)) return c.json({ error: "That isn't a TrueType (.ttf) font file" }, 400);
  const v = old.v + 1;
  const key = `fonts/${id}-${weight}-${v}`;
  await c.env.BUCKET.put(key, bytes, { httpMetadata: { contentType: "font/ttf" } });
  const col = weight === "bold" ? "bold_key" : "regular_key";
  await c.env.DB.prepare(`UPDATE quote_fonts SET ${col} = ?, v = ? WHERE id = ?`).bind(key, v, id).run();
  const stale = weight === "bold" ? old.bold_key : old.regular_key;
  if (stale) c.executionCtx.waitUntil(c.env.BUCKET.delete(stale).catch(() => {}));
  return c.json({ ok: true });
});

fonts.get("/:id/:weight", async (c) => {
  const { id, weight } = c.req.param();
  if (!WEIGHT.test(weight)) return c.json({ error: "Not found" }, 404);
  const f = await c.env.DB.prepare("SELECT regular_key, bold_key FROM quote_fonts WHERE id = ?").bind(id).first<{ regular_key: string | null; bold_key: string | null }>();
  const key = weight === "bold" ? f?.bold_key : f?.regular_key;
  const obj = key ? await c.env.BUCKET.get(key) : null;
  if (!obj) return c.json({ error: "Not found" }, 404);
  // the address carries ?v=, so a replaced file is a new address and the old one can be kept for good
  return new Response(obj.body, { headers: { "content-type": "font/ttf", "cache-control": "private, max-age=31536000, immutable" } });
});

fonts.delete("/:id", requireAdmin, async (c) => {
  const id = c.req.param("id");
  const f = await c.env.DB.prepare("SELECT regular_key, bold_key FROM quote_fonts WHERE id = ?").bind(id).first<{ regular_key: string | null; bold_key: string | null }>();
  if (!f) return c.json({ error: "Not found" }, 404);
  await c.env.DB.prepare("DELETE FROM quote_fonts WHERE id = ?").bind(id).run();
  for (const k of [f.regular_key, f.bold_key]) if (k) c.executionCtx.waitUntil(c.env.BUCKET.delete(k).catch(() => {}));
  return c.json({ ok: true });
});
