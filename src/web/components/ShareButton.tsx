import { useEffect, useRef, useState } from "react";
import Sheet from "./Sheet";

/** Share a book or bundle: the phone's own share sheet where there is one (WhatsApp, Telegram, Messages…), otherwise a short list of choices. */
export default function ShareButton({ title, byline, path, cover, restricted = false }: { title: string; byline?: string; path: string; cover?: string; restricted?: boolean }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const url = `${location.origin}${path}`;
  const text = `${title}${byline ? ` · ${byline}` : ""}`; // plain text on purpose: some share targets mangle emoji
  const message = `${text}\n${url}`;
  const enc = encodeURIComponent;

  // The cover goes along with the link when this device can share pictures. It is fetched ahead of the tap,
  // because some phones only allow sharing straight after a tap and would refuse if we waited for the download then.
  const coverFile = useRef<File | null>(null);
  useEffect(() => {
    coverFile.current = null;
    if (!cover || typeof navigator.canShare !== "function") return;
    let dead = false;
    void fetch(cover).then(async (r) => {
      const type = r.headers.get("content-type")?.split(";")[0] ?? "";
      if (!r.ok || !/^image\//.test(type)) return;
      const blob = await r.blob();
      const f = new File([blob], `${title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40) || "cover"}.${type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg"}`, { type });
      if (!dead && navigator.canShare({ files: [f] })) coverFile.current = f;
    }).catch(() => { /* share without the cover */ });
    return () => { dead = true; };
  }, [cover, title]);
  /** What to hand to the phone's share sheet. With a picture, the link goes in the text: many apps drop a separate link when a file is attached. */
  const payload = (): ShareData => coverFile.current ? { title, text: message, files: [coverFile.current] } : { title, text, url };

  const copy = async () => {
    try { await navigator.clipboard.writeText(url); }
    catch { // older browsers: select a temporary field and copy it
      const t = document.createElement("textarea");
      t.value = url; t.style.position = "fixed"; t.style.opacity = "0";
      (document.body as any).append(t); t.select(); // typed loosely: this project also loads worker type definitions
      try { document.execCommand("copy"); } catch { /* nothing more to try */ }
      t.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2200);
  };
  const click = async () => {
    // on a phone, go straight to its share sheet; everywhere else (or if it fails) show the choices
    if (typeof navigator.share === "function" && matchMedia("(pointer: coarse)").matches) {
      try { await navigator.share(payload()); return; }
      catch (e) { if ((e as Error)?.name === "AbortError") return; }
    }
    setOpen(true);
  };
  const choice = "flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left text-base hover:bg-sunken active:bg-sunken";
  const go = (href: string) => { window.open(href, "_blank", "noopener,noreferrer"); setOpen(false); };

  return (
    <>
      <button type="button" className="btn-ghost w-full" onClick={click}>
        <svg className="mr-2 inline-block" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" /></svg>
        Share
      </button>
      {open && (
        <Sheet title="Share" onClose={() => setOpen(false)}>
          <p className="mb-2 text-sm text-muted" dir="auto">{text}</p>
          {restricted && <p className="mb-2 rounded-md bg-sunken px-3 py-2 text-xs text-muted">Only people who are allowed to see this will be able to open it.</p>}
          <div className="-mx-1 space-y-0.5">
            {typeof navigator.share === "function" && (
              <button className={choice} onClick={() => { setOpen(false); void navigator.share(payload()).catch(() => {}); }}><span aria-hidden>📤</span>Share with another app…</button>
            )}
            <button className={choice} onClick={() => go(`https://wa.me/?text=${enc(message)}`)}><span aria-hidden>💬</span>WhatsApp</button>
            <button className={choice} onClick={() => go(`https://t.me/share/url?url=${enc(url)}&text=${enc(text)}`)}><span aria-hidden>✈️</span>Telegram</button>
            <button className={choice} onClick={() => go(`mailto:?subject=${enc(title)}&body=${enc(message)}`)}><span aria-hidden>✉️</span>Email</button>
            <button className={choice} onClick={() => void copy()}><span aria-hidden>{copied ? "✅" : "🔗"}</span>{copied ? "Link copied" : "Copy link"}</button>
          </div>
          <p className="mt-3 break-all text-xs text-muted">{url}</p>
          <p className="mt-1 text-xs text-muted">The link opens the book for people who have an account here.</p>
        </Sheet>
      )}
    </>
  );
}
