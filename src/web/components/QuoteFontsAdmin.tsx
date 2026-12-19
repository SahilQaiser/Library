import { useState } from "react";
import { api, ApiError } from "../lib/api";
import { customFamily, customFontsChanged, CUSTOM_PREFIX, ensureCustomFont, useCustomFonts } from "../lib/customFonts";
import { askConfirm } from "../lib/dialog";

const MAX = 3 * 1024 * 1024;

async function putFont(id: string, weight: "regular" | "bold", file: File) {
  const res = await fetch(`/api/fonts/${id}/${weight}`, { method: "PUT", credentials: "same-origin", body: file });
  if (!res.ok) { let m = res.statusText; try { m = ((await res.json()) as { error?: string }).error ?? m; } catch { /* keep statusText */ } throw new ApiError(res.status, m); }
}

/** For admins: upload TrueType fonts that everyone can then pick for their quote pictures. */
export default function QuoteFontsAdmin() {
  const fonts = useCustomFonts();
  const [name, setName] = useState("");
  const [regular, setRegular] = useState<File | null>(null);
  const [bold, setBold] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");

  const pick = (f: File | undefined, set: (f: File | null) => void) => {
    setErr(""); if (!f) return;
    if (!/\.(ttf|otf)$/i.test(f.name)) return setErr("Use a font file ending in .ttf or .otf.");
    if (f.size > MAX) return setErr("That file is over 3 MB.");
    set(f); if (!name) setName(f.name.replace(/\.(ttf|otf)$/i, "").replace(/[-_]+/g, " ").trim().slice(0, 40));
  };
  const add = async () => {
    if (!regular || !name.trim()) return;
    setBusy(true); setErr(""); setOk("");
    let id = "";
    try {
      id = (await api<{ id: string }>("/api/fonts", { method: "POST", json: { name } })).id;
      await putFont(id, "regular", regular);
      if (bold) await putFont(id, "bold", bold);
      await customFontsChanged();
      void ensureCustomFont(`${CUSTOM_PREFIX}${id}`);
      setOk(`“${name.trim()}” is ready. Everyone can pick it under Customise when sharing a quote.`);
      setName(""); setRegular(null); setBold(null);
    } catch (e) {
      if (id) await api(`/api/fonts/${id}`, { method: "DELETE" }).catch(() => {}); // don't leave a half-made font behind
      setErr(e instanceof Error ? e.message : "Couldn’t add the font.");
    } finally { setBusy(false); }
  };
  const remove = async (id: string, n: string) => {
    if (!(await askConfirm(`Remove “${n}”? Quote pictures that used it will use the design’s own font.`, { confirmLabel: "Remove", danger: true }))) return;
    try { await api(`/api/fonts/${id}`, { method: "DELETE" }); await customFontsChanged(); setOk(`“${n}” was removed.`); }
    catch (e) { setErr(e instanceof Error ? e.message : "Couldn’t remove the font."); }
  };

  return (
    <section className="card space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-serif text-lg font-bold">Quote fonts</h2><span className="rounded-full bg-sunken px-2.5 py-0.5 text-xs text-muted">Admin · everyone</span></div>
      <p className="text-sm text-muted">Upload TrueType or OpenType (.ttf or .otf) fonts for the pictures people make from quotes. Only use fonts you’re allowed to share. A bold file is optional.</p>
      {fonts.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {fonts.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0"><span className="block truncate text-lg" style={{ fontFamily: `${customFamily(`${CUSTOM_PREFIX}${f.id}`)}, serif` }} ref={() => void ensureCustomFont(`${CUSTOM_PREFIX}${f.id}`)}>{f.name}</span>
                <span className="text-xs text-muted">{f.hasBold ? "Regular and bold" : "Regular only"}</span></span>
              <button className="btn-ghost !py-1.5 text-sm" onClick={() => void remove(f.id, f.name)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-3">
        <label className="block text-sm"><span className="text-muted">Font name</span><input className="input mt-1" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="For example: Playfair" /></label>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="btn-ghost cursor-pointer !py-1.5">{regular ? "Change regular file" : "Choose regular font"}<input type="file" accept=".ttf,.otf,font/ttf,font/otf" className="sr-only" onChange={(e) => { pick(e.target.files?.[0], setRegular); e.target.value = ""; }} /></label>
          <span className="text-muted">{regular?.name ?? "Required"}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="btn-ghost cursor-pointer !py-1.5">{bold ? "Change bold file" : "Choose bold font"}<input type="file" accept=".ttf,.otf,font/ttf,font/otf" className="sr-only" onChange={(e) => { pick(e.target.files?.[0], setBold); e.target.value = ""; }} /></label>
          <span className="text-muted">{bold?.name ?? "Optional"}</span>
        </div>
        <button className="btn" disabled={busy || !regular || !name.trim()} onClick={() => void add()}>{busy ? "Adding…" : "Add font"}</button>
        {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
        <p role="status" className={ok ? "text-sm text-green-700 dark:text-green-400" : "sr-only"}>{ok}</p>
      </div>
    </section>
  );
}
