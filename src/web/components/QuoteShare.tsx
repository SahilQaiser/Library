import { useEffect, useMemo, useState } from "react";
import { useLibraryName } from "../lib/libraryName";
import Sheet from "./Sheet";
import { CARD_SHAPES, CARD_STYLES, MEDIUM, FONTS, drawQuoteCard, type FontId, type QuoteInfo, type Tweaks } from "../lib/quoteCard";

/** The person's own changes on top of a design: remembered on this device. (A photo is never remembered.) */
type Own = { font?: FontId; sizeMul?: number; align?: "start" | "center"; bg?: string; fg?: string; dim?: number };
const readOwn = (): Own => { try { return JSON.parse(localStorage.getItem("quote.own") || "{}") as Own; } catch { return {}; } };

/** Turn a passage into a picture (quote, book, author, place in the book) to share or save. Made on this device. */
export default function QuoteShare({ quote: given, onClose }: { quote: QuoteInfo; onClose: () => void }) {
  const libraryName = useLibraryName() || "Library";
  const [speakerText, setSpeakerText] = useState("");
  const [speaker, setSpeaker] = useState("");
  useEffect(() => { const h = window.setTimeout(() => setSpeaker(speakerText.replace(/\s+/g, " ").trim()), 300); return () => clearTimeout(h); }, [speakerText]);
  const quote = useMemo(() => ({ ...given, footer: libraryName, speaker: speaker || undefined }), [given, libraryName, speaker]);
  const [styleId, setStyleId] = useState(() => { try { return localStorage.getItem("quote.style") || "paper"; } catch { return "paper"; } });
  const [shapeId, setShapeId] = useState(() => { try { return localStorage.getItem("quote.shape") || "post"; } catch { return "post"; } });
  const shape = CARD_SHAPES.find((s) => s.id === shapeId) ?? CARD_SHAPES[0]!;
  const style = CARD_STYLES.find((s) => s.id === styleId) ?? CARD_STYLES[0]!;
  const [own, setOwn] = useState<Own>(readOwn);
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [more, setMore] = useState(false);
  const [photoErr, setPhotoErr] = useState("");
  const change = (v: Partial<Own>) => setOwn((o) => { const n = { ...o, ...v }; try { localStorage.setItem("quote.own", JSON.stringify(n)); } catch { /* private mode */ } return n; });
  const tweaks: Tweaks = useMemo(() => ({ ...own, photo }), [own, photo]);
  const choosePhoto = async (f: File | undefined) => {
    if (!f) return;
    setPhotoErr("");
    try { const b = await createImageBitmap(f); setPhoto((old) => { old?.close(); return b; }); }
    catch { setPhotoErr("That file couldn’t be opened as a picture."); }
  };
  useEffect(() => () => { photo?.close(); }, [photo]);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    let dead = false, made = "";
    setBlob(null); setFailed(false);
    void drawQuoteCard(quote, style, shape, MEDIUM, tweaks).then((b) => {
      if (dead) return;
      if (!b) { setFailed(true); return; }
      made = URL.createObjectURL(b); setBlob(b); setUrl(made);
    });
    return () => { dead = true; if (made) URL.revokeObjectURL(made); };
  }, [quote, style, shape, tweaks]);

  const pick = (id: string) => { setStyleId(id); try { localStorage.setItem("quote.style", id); } catch { /* private mode */ } };
  const pickShape = (id: string) => { setShapeId(id); try { localStorage.setItem("quote.shape", id); } catch { /* private mode */ } };
  const fileName = `${quote.title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40) || "quote"}-quote.png`;
  const save = () => {
    if (!blob) return;
    const a = document.createElement("a"); a.href = url; a.download = fileName; a.click();
    setMsg("Saved to your downloads.");
  };
  const share = async () => {
    if (!blob) return;
    const file = new File([blob], fileName, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: quote.title }); return; }
      catch (e) { if ((e as Error)?.name === "AbortError") return; }
    }
    save(); // this browser cannot share a picture: save it instead
  };
  const canShare = typeof navigator.share === "function";

  return (
    <Sheet title="Share this quote as a picture" onClose={onClose}
      footer={<div className="flex gap-2">
        {canShare && <button className="btn flex-1" disabled={!blob} onClick={() => void share()}>Share</button>}
        <button className={canShare ? "btn-ghost flex-1" : "btn flex-1"} disabled={!blob} onClick={save}>Save picture</button>
      </div>}>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Picture shape">
          {CARD_SHAPES.map((s) => (
            <button key={s.id} aria-pressed={s.id === shape.id} onClick={() => pickShape(s.id)}
              className={`tap rounded-full border px-3 py-1 text-sm ${s.id === shape.id ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>{s.name}</button>
          ))}
        </div>
        {shape.id === "story" && <p className="text-sm text-muted">For Snapchat or a story: save it, then pick it from your camera roll in the app. Sharing from here sends it as a chat message.</p>}
        <label className="block text-sm"><span className="text-muted">Who said it? (optional)</span>
          <input className="input mt-1" value={speakerText} maxLength={60} placeholder="For example: Albus Dumbledore" onChange={(e) => setSpeakerText(e.target.value)} /></label>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Picture style">
          {CARD_STYLES.map((s) => (
            <button key={s.id} aria-pressed={s.id === style.id} onClick={() => pick(s.id)}
              className={`tap rounded-full border px-3 py-1 text-sm ${s.id === style.id ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>{s.name}</button>
          ))}
        </div>
        <button className="text-sm text-link underline" aria-expanded={more} aria-controls="quote-more" onClick={() => setMore((v) => !v)}>{more ? "Hide changes" : "Change the font, colours or use my own photo"}</button>
        {more && (
          <div id="quote-more" className="space-y-3 rounded-lg border border-line p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Font">
              <span className="text-muted">Font</span>
              <button aria-pressed={!own.font} onClick={() => change({ font: undefined })} className={`tap rounded-full border px-3 py-1 text-sm ${!own.font ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>Design’s own</button>
              {FONTS.map((f) => <button key={f.id} aria-pressed={own.font === f.id} onClick={() => change({ font: f.id })} className={`tap rounded-full border px-3 py-1 text-sm ${own.font === f.id ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`} style={{ fontFamily: f.css }}>{f.name}</button>)}
            </div>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Text size">
              <span className="text-muted">Text size</span>
              {([["Smaller", 0.8], ["Auto", 1], ["Larger", 1.2]] as const).map(([n, m]) => <button key={n} aria-pressed={(own.sizeMul ?? 1) === m} onClick={() => change({ sizeMul: m === 1 ? undefined : m })} className={`tap rounded-full border px-3 py-1 text-sm ${(own.sizeMul ?? 1) === m ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>{n}</button>)}
            </div>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Alignment">
              <span className="text-muted">Align</span>
              <button aria-pressed={!own.align} onClick={() => change({ align: undefined })} className={`tap rounded-full border px-3 py-1 text-sm ${!own.align ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>Design’s own</button>
              <button aria-pressed={own.align === "start"} onClick={() => change({ align: "start" })} className={`tap rounded-full border px-3 py-1 text-sm ${own.align === "start" ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>Side</button>
              <button aria-pressed={own.align === "center"} onClick={() => change({ align: "center" })} className={`tap rounded-full border px-3 py-1 text-sm ${own.align === "center" ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>Centred</button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-muted">Background <input type="color" className="h-9 w-12 rounded border border-line bg-transparent" disabled={!!photo} value={own.bg ?? "#ffffff"} onChange={(e) => change({ bg: e.target.value })} /></label>
              <label className="flex items-center gap-2 text-muted">Text <input type="color" className="h-9 w-12 rounded border border-line bg-transparent" value={own.fg ?? "#111111"} onChange={(e) => change({ fg: e.target.value })} /></label>
              {(own.bg || own.fg) && <button className="text-link underline" onClick={() => change({ bg: undefined, fg: undefined })}>Back to the design’s colours</button>}
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="btn-ghost cursor-pointer !py-1.5">{photo ? "Choose another photo" : "Use my own photo"}<input type="file" accept="image/*" className="sr-only" onChange={(e) => { void choosePhoto(e.target.files?.[0]); e.target.value = ""; }} /></label>
                {photo && <button className="btn-ghost !py-1.5" onClick={() => setPhoto((old) => { old?.close(); return null; })}>Remove photo</button>}
              </div>
              {photo && <label className="flex items-center gap-2 text-muted">Darkness <input type="range" min={10} max={85} step={5} value={Math.round((own.dim ?? 0.5) * 100)} aria-label="How dark the photo is behind the text" onChange={(e) => change({ dim: Number(e.target.value) / 100 })} className="flex-1" /></label>}
              <p className="text-muted">The photo stays on your phone. It isn’t uploaded and it isn’t remembered after you close this.</p>
              {photoErr && <p role="alert" className="text-red-700 dark:text-red-400">{photoErr}</p>}
            </div>
          </div>
        )}
        {failed ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t make the picture on this device.</p>
          : url ? <img src={url} alt={`Quote card: “${quote.text}”${quote.speaker ? `, said by ${quote.speaker}` : ""}, ${quote.title}`} className="mx-auto max-h-[45dvh] rounded-lg border border-line" />
          : <div className="mx-auto aspect-[4/5] max-h-[45dvh] animate-pulse rounded-lg bg-sunken" aria-hidden />}
        <p role="status" className="text-sm text-muted">{msg || (blob ? "" : "Making the picture…")}</p>
      </div>
    </Sheet>
  );
}
