// Defence in depth for untrusted books.
//
// Book pages are shown in frames that share the app's origin (the reader library needs that), so a
// book containing script could act as whoever is reading it. The page's Content-Security-Policy
// already blocks script; this removes active content from every page as well, so nothing relies on a
// single control.

const MARKUP = new Set(["application/xhtml+xml", "text/html", "image/svg+xml"]);
const ACTIVE_ELEMENTS = "script, iframe, frame, frameset, object, embed, applet, portal, form, base, meta[http-equiv], link[rel~='import']";
const URL_ATTRS = new Set(["href", "xlink:href", "src", "data", "action", "formaction", "poster", "background", "ping"]);
// A book must not be able to make the reader's browser contact another website (that would tell the author
// who is reading it, and from where). Local resources are rewritten by the loader to blob: URLs; anything
// still pointing at the network is dropped.
const RESOURCE_ELEMENTS = new Set(["img", "source", "video", "audio", "track", "image", "input", "use", "feimage"]);
const RESOURCE_ATTRS = new Set(["src", "srcset", "poster", "href", "xlink:href"]);
const REMOTE_URL = /^\s*(?:https?:)?\/\//i;
const REMOTE_IN_SRCSET = /(?:^|,)\s*(?:https?:)?\/\//i;
const SCRIPTY_URL = /^(javascript|vbscript|livescript|data:text\/html|data:application\/xhtml)/i;

/** "Text/HTML; charset=utf-8" -> "text/html". The loader passes the book's own media-type string through untouched. */
const baseType = (t: unknown) => String(t ?? "").split(";")[0]!.trim().toLowerCase();

export function sanitizeMarkup(str: string, rawType: string): string {
  const type = baseType(rawType);
  const html = type === "text/html";
  const mime = (html ? "text/html" : type) as DOMParserSupportedType;
  let doc = new DOMParser().parseFromString(str, mime);
  if (doc.querySelector("parsererror") && !html) doc = new DOMParser().parseFromString(str, "text/html");

  for (const el of doc.querySelectorAll(ACTIVE_ELEMENTS)) el.remove();
  for (const el of doc.querySelectorAll("link[href]")) if (REMOTE_URL.test(el.getAttribute("href") ?? "")) el.remove(); // remote stylesheets & preloads
  for (const el of doc.querySelectorAll("*")) {
    const local = el.localName.toLowerCase();
    // SVG animation can rewrite an href to a javascript: URL
    if ((local === "set" || local === "animate") && /href/i.test(el.getAttribute("attributeName") ?? "")) { el.remove(); continue; }
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on") || name === "srcdoc") { el.removeAttribute(attr.name); continue; }
      if (RESOURCE_ELEMENTS.has(local) && RESOURCE_ATTRS.has(name) && (name === "srcset" ? REMOTE_IN_SRCSET : REMOTE_URL).test(attr.value)) { el.removeAttribute(attr.name); continue; }
      if (URL_ATTRS.has(name) && SCRIPTY_URL.test(attr.value.replace(/[\u0000-\u0020]+/g, ""))) el.removeAttribute(attr.name);
    }
  }
  return html ? `<!DOCTYPE html>${doc.documentElement.outerHTML}` : new XMLSerializer().serializeToString(doc);
}

/** Call before opening a book. Strips active content from every page and refuses to load script files. */
export function hardenBook(book: any) {
  const target = book?.transformTarget;
  if (!target) return;
  target.addEventListener("load", (e: CustomEvent) => { if (e.detail?.isScript) e.detail.allow = false; });
  target.addEventListener("data", (e: CustomEvent) => {
    const d = e.detail;
    if (!MARKUP.has(baseType(d.type))) return;
    // Chapters whose media type the loader recognises arrive as text. Any other spelling of the same type
    // ("text/html; charset=utf-8", odd casing) arrives as the raw bytes (a Blob), so read those too.
    d.data = Promise.resolve(d.data).then(async (s) => {
      const text = typeof s === "string" ? s : s instanceof Blob ? await s.text() : null;
      return text === null ? s : sanitizeMarkup(text, d.type);
    });
  });
}
