import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLibraryName } from "../lib/libraryName";
import Sheet from "./Sheet";
import { customFamily, ensureCustomFont, useCustomFonts, CUSTOM_PREFIX } from "../lib/customFonts";
import { CARD_SHAPES, CARD_STYLES, MEDIUM, FONTS, contrast, drawQuoteCard, type CardStyle, type FontId, type QuoteInfo, type Tweaks } from "../lib/quoteCard";

/** The person's own changes on top of a design: remembered on this device. (A photo is never remembered.) */
type Own = { font?: FontId; sizeMul?: number; align?: "start" | "center"; bg?: string; fg?: string; dim?: number; photoX?: number; photoY?: number };
const readOwn = (): Own => { try { return JSON.parse(localStorage.getItem("quote.own") || "{}") as Own; } catch { return {}; } };
const remember = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

function Chip({ on, onClick, children, style }: { on: boolean; onClick: () => void; children: ReactNode; style?: React.CSSProperties }) {
  return <button aria-pressed={on} onClick={onClick} style={style}
    className={`tap rounded-full border px-3 py-1 text-sm ${on ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>{children}</button>;
}

/** A row of connected options where exactly one is chosen. */
function Segmented<T extends string | number | undefined>({ label, value, options, onChange }: { label: string; value: T; options: { v: T; name: string; css?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={label}>
      <span className="w-16 text-muted">{label}</span>
      <div className="inline-flex flex-wrap overflow-hidden rounded-lg border border-line">
        {options.map((o) => (
          <button key={String(o.v)} aria-pressed={o.v === value} onClick={() => onChange(o.v)} style={o.css ? { fontFamily: o.css } : undefined}
            className={`tap px-3 py-1 text-sm ${o.v === value ? "bg-accent text-on-accent" : "bg-surface hover:bg-sunken"}`}>{o.name}</button>
        ))}
      </div>
    </div>
  );
}

const swatchBg = (s: CardStyle) => (Array.isArray(s.bg) ? `linear-gradient(135deg, ${s.bg[0]}, ${s.bg[1]})` : s.bg);
const firstColour = (b: string | [string, string]) => (Array.isArray(b) ? b[0] : b);
const MAX_PHOTO = 2200;

/** Turn a passage into a picture (quote, book, author, place in the book) to share or save. Made on this device. */
export default function QuoteShare({ quote: given, onClose }: { quote: QuoteInfo; onClose: () => void }) {
  const libraryName = useLibraryName() || "Library";
  const [speakerText, setSpeakerText] = useState("");
  const [speaker, setSpeaker] = useState("");
  const [askSpeaker, setAskSpeaker] = useState(false);
  useEffect(() => { const h = window.setTimeout(() => setSpeaker(speakerText.replace(/\s+/g, " ").trim()), 300); return () => clearTimeout(h); }, [speakerText]);
  const quote = useMemo(() => ({ ...given, footer: libraryName, speaker: speaker || undefined }), [given, libraryName, speaker]);
  const [styleId, setStyleId] = useState(() => { try { return localStorage.getItem("quote.style") || "paper"; } catch { return "paper"; } });
  const [shapeId, setShapeId] = useState(() => { try { return localStorage.getItem("quote.shape") || "post"; } catch { return "post"; } });
  const shape = CARD_SHAPES.find((s) => s.id === shapeId) ?? CARD_SHAPES[0]!;
  const style = CARD_STYLES.find((s) => s.id === styleId) ?? CARD_STYLES[0]!;
  const [own, setOwn] = useState<Own>(readOwn);
  const customFonts = useCustomFonts();
  const customIds = customFonts.map((f) => `${CUSTOM_PREFIX}${f.id}`).join(",");
  // an admin may have removed a font someone chose earlier: then the design's own font is used
  const fontGone = !!own.font && own.font.startsWith(CUSTOM_PREFIX) && !customIds.split(",").includes(own.font);
  useEffect(() => { for (const f of customFonts) void ensureCustomFont(`${CUSTOM_PREFIX}${f.id}`); }, [customIds]); // so the buttons show each font
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [more, setMore] = useState(false);
  const [photoErr, setPhotoErr] = useState("");
  const change = (v: Partial<Own>) => setOwn((o) => { const n = { ...o, ...v }; remember("quote.own", JSON.stringify(n)); return n; });
  const reset = () => { setOwn({}); remember("quote.own", "{}"); };
  const hasOwn = Object.values(own).some((v) => v !== undefined);

  const choosePhoto = async (f: File | undefined) => {
    if (!f) return;
    setPhotoErr("");
    try {
      let b = await createImageBitmap(f);
      if (Math.max(b.width, b.height) > MAX_PHOTO) { // a camera photo is far bigger than the card needs
        const big = b.width >= b.height;
        const small = await createImageBitmap(b, big ? { resizeWidth: MAX_PHOTO, resizeQuality: "high" } : { resizeHeight: MAX_PHOTO, resizeQuality: "high" });
        b.close(); b = small;
      }
      setPhoto((old) => { old?.close(); return b; });
      change({ photoX: undefined, photoY: undefined });
    } catch { setPhotoErr("That file couldn’t be opened as a picture. Try a JPG or PNG."); }
  };
  useEffect(() => () => { photo?.close(); }, [photo]);

  // colours are redrawn a moment after the last change, not on every step of a colour picker
  const [settled, setSettled] = useState<Tweaks>({ ...own, photo });
  useEffect(() => { const h = window.setTimeout(() => setSettled({ ...own, font: fontGone ? undefined : own.font, photo }), 180); return () => clearTimeout(h); }, [own, photo, fontGone]);

  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [msg, setMsg] = useState("");
  const [justDid, setJustDid] = useState<"" | "save" | "copy">("");
  const urlRef = useRef("");

  useEffect(() => {
    let dead = false;
    setBusy(true); setFailed(false);
    void drawQuoteCard(quote, style, shape, MEDIUM, settled).then((b) => {
      if (dead) return;
      setBusy(false);
      if (!b) { setFailed(true); return; }
      const next = URL.createObjectURL(b);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current); // the old picture stays on screen until the new one is ready
      urlRef.current = next; setBlob(b); setUrl(next);
    });
    return () => { dead = true; };
  }, [quote, style, shape, settled]);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const flash = (kind: "save" | "copy" | "", text: string) => { setJustDid(kind); setMsg(text); window.setTimeout(() => { setJustDid(""); setMsg(""); }, 3500); };
  const fileName = `${quote.title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40) || "quote"}-quote.png`;
  const save = (text = "Saved to your downloads.") => {
    if (!blob) return;
    const a = document.createElement("a"); a.href = url; a.download = fileName; a.click();
    flash("save", text);
  };
  const share = async () => {
    if (!blob) return;
    const file = new File([blob], fileName, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: quote.title }); return; }
      catch (e) { if ((e as Error)?.name === "AbortError") return; }
    }
    save("Sharing a picture isn’t available here, so it was saved to your downloads instead.");
  };
  const canShare = typeof navigator.share === "function";
  const canCopy = typeof ClipboardItem !== "undefined" && !!navigator.clipboard?.write;
  const copy = async () => {
    if (!blob) return;
    try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); flash("copy", "Picture copied. Paste it into your message."); }
    catch { flash("", "Couldn’t copy here. Use Save instead."); }
  };

  // warn when chosen colours would be hard to read
  const lowContrast = useMemo(() => {
    if (photo || (!own.bg && !own.fg)) return false;
    const bg = own.bg ?? firstColour(style.bg), fg = own.fg ?? style.fg;
    return /^#[0-9a-f]{6}$/i.test(bg) && /^#[0-9a-f]{6}$/i.test(fg) && contrast(bg, fg) < 4.5;
  }, [own.bg, own.fg, style, photo]);

  const story = shape.id === "story";
  const saveBtn = <button key="save" className={story || (!canShare && !canCopy) ? "btn flex-1" : "btn-ghost flex-1"} disabled={!blob} onClick={() => save()}>{justDid === "save" ? "Saved ✓" : "Save"}</button>;
  const shareBtn = canShare && <button key="share" className={story ? "btn-ghost flex-1" : "btn flex-1"} disabled={!blob} onClick={() => void share()}>Share</button>;
  const copyBtn = canCopy && <button key="copy" className={canShare || story ? "btn-ghost flex-1" : "btn flex-1"} disabled={!blob} onClick={() => void copy()}>{justDid === "copy" ? "Copied ✓" : "Copy"}</button>;

  return (
    <Sheet title="Share quote" onClose={onClose}
      footer={<div className="space-y-2">
        <p role="status" className={`text-center text-sm ${msg ? "text-ink" : "text-muted"}`}>{msg || (story ? "Save it, then add it to your story from your camera roll." : busy ? "Updating…" : "")}</p>
        <div className="flex gap-2">{story ? [saveBtn, shareBtn, copyBtn] : [shareBtn, copyBtn, saveBtn]}</div>
      </div>}>
      {/* the picture stays in view while the choices scroll beneath it */}
      <div className="sticky top-0 z-10 -mx-5 bg-surface px-5 pb-3 pt-1">
        {failed ? <p role="alert" className="py-10 text-center text-sm text-red-700 dark:text-red-400">Couldn’t make the picture on this device.</p>
          : url ? <img src={url} alt={`Quote card: “${quote.text}”${quote.speaker ? `, said by ${quote.speaker}` : ""}, ${quote.title}`}
              className={`mx-auto max-h-[38dvh] w-auto max-w-full rounded-lg border border-line shadow-sm transition-opacity ${busy ? "opacity-50" : ""}`} />
          : <div className={`mx-auto max-h-[38dvh] ${story ? "aspect-[9/16]" : "aspect-[4/5]"} h-[38dvh] animate-pulse rounded-lg bg-sunken`} aria-hidden />}
      </div>

      <div className="space-y-4 pt-1">
        <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1" role="group" aria-label="Picture style">
          {CARD_STYLES.map((s) => (
            <button key={s.id} aria-pressed={s.id === style.id} aria-label={s.name} onClick={() => { setStyleId(s.id); remember("quote.style", s.id); }}
              className="tap shrink-0 flex-col gap-1 !px-0">
              <span className={`flex h-12 w-12 items-center justify-center rounded-lg border-2 font-serif text-lg font-bold ${s.id === style.id ? "border-accent ring-2 ring-accent/40" : "border-line"}`}
                style={{ background: swatchBg(s), color: s.fg }}>Aa</span>
              <span className={`text-xs ${s.id === style.id ? "font-semibold text-ink" : "text-muted"}`}>{s.name}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Picture shape">
          {CARD_SHAPES.map((s) => <Chip key={s.id} on={s.id === shape.id} onClick={() => { setShapeId(s.id); remember("quote.shape", s.id); }}>{s.name}</Chip>)}
        </div>

        {askSpeaker
          ? <label className="block text-sm"><span className="text-muted">Who said it?</span>
              <input className="input mt-1" autoFocus value={speakerText} maxLength={60} placeholder="For example: Albus Dumbledore" onChange={(e) => setSpeakerText(e.target.value)} /></label>
          : <button className="text-sm text-link underline" onClick={() => setAskSpeaker(true)}>+ Add who said it</button>}

        <button className="block text-sm text-link underline" aria-expanded={more} aria-controls="quote-more" onClick={() => setMore((v) => !v)}>{more ? "Hide customise" : "Customise font, colours or photo"}</button>
        {more && (
          <div id="quote-more" className="space-y-3 rounded-lg border border-line p-3 text-sm">
            <Segmented label="Font" value={fontGone ? undefined : own.font} onChange={(v) => change({ font: v })}
              options={[{ v: undefined, name: "Default" }, ...FONTS.map((f) => ({ v: f.id as FontId | undefined, name: f.name, css: f.css })),
                ...customFonts.map((f) => ({ v: `${CUSTOM_PREFIX}${f.id}` as FontId | undefined, name: f.name, css: customFamily(`${CUSTOM_PREFIX}${f.id}`) }))]} />
            <Segmented label="Size" value={own.sizeMul} onChange={(v) => change({ sizeMul: v })}
              options={[{ v: 0.8, name: "Smaller" }, { v: undefined, name: "Auto" }, { v: 1.2, name: "Larger" }]} />
            <Segmented label="Align" value={own.align} onChange={(v) => change({ align: v })}
              options={[{ v: undefined, name: "Default" }, { v: "start" as const, name: "⇤ Side" }, { v: "center" as const, name: "↔ Centre" }]} />
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-muted">Background <input type="color" aria-label="Background colour" className="h-9 w-12 rounded border border-line bg-transparent" disabled={!!photo} value={own.bg ?? "#ffffff"} onChange={(e) => change({ bg: e.target.value })} /></label>
              <label className="flex items-center gap-2 text-muted">Text <input type="color" aria-label="Text colour" className="h-9 w-12 rounded border border-line bg-transparent" value={own.fg ?? "#111111"} onChange={(e) => change({ fg: e.target.value })} /></label>
            </div>
            {photo && own.bg && <p className="text-muted">Your background colour is hidden while a photo is used.</p>}
            {lowContrast && <p role="alert" className="text-amber-800 dark:text-amber-300">These colours are hard to tell apart, so the quote may be hard to read.</p>}
            <div className="space-y-2 border-t border-line pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <label className="btn-ghost cursor-pointer !py-1.5">{photo ? "Choose another photo" : "Use my own photo"}<input type="file" accept="image/*" className="sr-only" onChange={(e) => { void choosePhoto(e.target.files?.[0]); e.target.value = ""; }} /></label>
                {photo && <button className="btn-ghost !py-1.5" onClick={() => setPhoto((old) => { old?.close(); return null; })}>Remove photo</button>}
              </div>
              {photo && <>
                <label className="flex items-center gap-2 text-muted"><span className="w-24">Darkness</span><input type="range" min={10} max={85} step={5} value={Math.round((own.dim ?? 0.5) * 100)} aria-label="How dark the photo is behind the text" onChange={(e) => change({ dim: Number(e.target.value) / 100 })} className="flex-1" /></label>
                <label className="flex items-center gap-2 text-muted"><span className="w-24">Left–right</span><input type="range" min={0} max={100} value={Math.round((own.photoX ?? 0.5) * 100)} aria-label="Move the photo left or right" onChange={(e) => change({ photoX: Number(e.target.value) / 100 })} className="flex-1" /></label>
                <label className="flex items-center gap-2 text-muted"><span className="w-24">Up–down</span><input type="range" min={0} max={100} value={Math.round((own.photoY ?? 0.5) * 100)} aria-label="Move the photo up or down" onChange={(e) => change({ photoY: Number(e.target.value) / 100 })} className="flex-1" /></label>
              </>}
              <p className="text-muted">The photo stays on your phone. It isn’t uploaded and it isn’t remembered after you close this.</p>
              {photoErr && <p role="alert" className="text-red-700 dark:text-red-400">{photoErr}</p>}
            </div>
            {hasOwn && <button className="btn-ghost !py-1.5" onClick={reset}>Reset customisations</button>}
          </div>
        )}
      </div>
    </Sheet>
  );
}
