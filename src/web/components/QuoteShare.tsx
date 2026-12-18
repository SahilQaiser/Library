import { useEffect, useMemo, useState } from "react";
import { useLibraryName } from "../lib/libraryName";
import Sheet from "./Sheet";
import { CARD_SHAPES, CARD_SIZES, CARD_W, CARD_STYLES, drawQuoteCard, type QuoteInfo } from "../lib/quoteCard";

/** Turn a passage into a picture (quote, book, author, place in the book) to share or save. Made on this device. */
export default function QuoteShare({ quote: given, onClose }: { quote: QuoteInfo; onClose: () => void }) {
  const libraryName = useLibraryName() || "Library";
  const quote = useMemo(() => ({ ...given, footer: libraryName }), [given, libraryName]);
  const [styleId, setStyleId] = useState(() => { try { return localStorage.getItem("quote.style") || "paper"; } catch { return "paper"; } });
  const [shapeId, setShapeId] = useState(() => { try { return localStorage.getItem("quote.shape") || "post"; } catch { return "post"; } });
  const shape = CARD_SHAPES.find((s) => s.id === shapeId) ?? CARD_SHAPES[0]!;
  const [sizeId, setSizeId] = useState(() => { try { return localStorage.getItem("quote.size") || "medium"; } catch { return "medium"; } });
  const size = CARD_SIZES.find((s) => s.id === sizeId) ?? CARD_SIZES[1]!;
  const style = CARD_STYLES.find((s) => s.id === styleId) ?? CARD_STYLES[0]!;
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    let dead = false, made = "";
    setBlob(null); setFailed(false);
    void drawQuoteCard(quote, style, shape, size.scale).then((b) => {
      if (dead) return;
      if (!b) { setFailed(true); return; }
      made = URL.createObjectURL(b); setBlob(b); setUrl(made);
    });
    return () => { dead = true; if (made) URL.revokeObjectURL(made); };
  }, [quote, style, shape, size]);

  const pick = (id: string) => { setStyleId(id); try { localStorage.setItem("quote.style", id); } catch { /* private mode */ } };
  const pickShape = (id: string) => { setShapeId(id); try { localStorage.setItem("quote.shape", id); } catch { /* private mode */ } };
  const pickSize = (id: string) => { setSizeId(id); try { localStorage.setItem("quote.size", id); } catch { /* private mode */ } };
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
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Picture size">
          <span className="text-sm text-muted">Size</span>
          {CARD_SIZES.map((s) => (
            <button key={s.id} aria-pressed={s.id === size.id} onClick={() => pickSize(s.id)}
              className={`tap rounded-full border px-3 py-1 text-sm ${s.id === size.id ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>{s.name}</button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Picture style">
          {CARD_STYLES.map((s) => (
            <button key={s.id} aria-pressed={s.id === style.id} onClick={() => pick(s.id)}
              className={`tap rounded-full border px-3 py-1 text-sm ${s.id === style.id ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunken"}`}>{s.name}</button>
          ))}
        </div>
        {failed ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t make the picture on this device.</p>
          : url ? <img src={url} alt={`Quote card: “${quote.text}”, ${quote.title}`} className="mx-auto max-h-[45dvh] rounded-lg border border-line" />
          : <div className="mx-auto aspect-[4/5] max-h-[45dvh] animate-pulse rounded-lg bg-sunken" aria-hidden />}
        <p role="status" className="text-sm text-muted">{msg || (blob ? `${Math.round(CARD_W * size.scale)} pixels wide · about ${Math.max(1, Math.round(blob.size / 1024))} KB` : "Making the picture…")}</p>
      </div>
    </Sheet>
  );
}
