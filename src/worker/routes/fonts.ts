import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../auth/session";
import { requireAdmin, requireReady } from "../auth/middleware";
import { edgeFile } from "../cache";

// Fonts for the quote pictures. An admin uploads TrueType or OpenType files; everyone signed in can use them.
export const fonts = new Hono<AppEnv>();
fonts.use("*", requireReady);

const MAX_BYTES = 3 * 1024 * 1024;
const MAX_FONTS = 12;
/** What kind of font file this is, from its first four bytes: TrueType (00 01 00 00, or "true") or OpenType with CFF outlines ("OTTO"). */
const fontType = (b: Uint8Array): "font/ttf" | "font/otf" | null => {
  if (b.length <= 12) return null;
  if ((b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) || (b[0] === 0x74 && b[1] === 0x72 && b[2] === 0x75 && b[3] === 0x65)) return "font/ttf";
  if (b[0] === 0x4f && b[1] === 0x54 && b[2] === 0x54 && b[3] === 0x4f) return "font/otf";
  return null;
};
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
  const type = bytes.length > MAX_BYTES ? null : fontType(bytes);
  if (!type) return c.json({ error: "That isn't a TrueType or OpenType (.ttf or .otf) font file" }, 400);
  const v = old.v + 1;
  const key = `fonts/${id}-${weight}-${v}`;
  await c.env.BUCKET.put(key, bytes, { httpMetadata: { contentType: type } });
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
  if (!key) return c.json({ error: "Not found" }, 404);
  // the storage key carries the version, so a replaced file is a new key and the old one can be kept for good
  const res = await edgeFile(c, key, async () => {
    const obj = await c.env.BUCKET.get(key);
    if (!obj) return null;
    return new Response(obj.body, { headers: { "content-type": obj.httpMetadata?.contentType ?? "font/ttf", "cache-control": "private, max-age=31536000, immutable" } });
  });
  return res ?? c.json({ error: "Not found" }, 404);
});

fonts.delete("/:id", requireAdmin, async (c) => {
  const id = c.req.param("id");
  const f = await c.env.DB.prepare("SELECT regular_key, bold_key FROM quote_fonts WHERE id = ?").bind(id).first<{ regular_key: string | null; bold_key: string | null }>();
  if (!f) return c.json({ error: "Not found" }, 404);
  await c.env.DB.prepare("DELETE FROM quote_fonts WHERE id = ?").bind(id).run();
  for (const k of [f.regular_key, f.bold_key]) if (k) c.executionCtx.waitUntil(c.env.BUCKET.delete(k).catch(() => {}));
  return c.json({ ok: true });
});
