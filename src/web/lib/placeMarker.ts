// "Mark my place": helpers for the pin a reader drops by hand on the line where they stopped.

export interface PinTarget { split: boolean; index: number; x: number; y: number }

/** Page images (scans, PDFs) have no text to anchor to, so the pin is a spot on the page, as fractions of its width and height. */
export const parsePin = (loc: string): PinTarget | null => {
  const m = /^pin:([is]):(\d+):([\d.]+):([\d.]+)$/.exec(loc);
  return m ? { split: m[1] === "s", index: Number(m[2]), x: Number(m[3]), y: Number(m[4]) } : null;
};
const clamp = (n: number) => Math.min(1, Math.max(0, n));
export const makePin = (split: boolean, index: number, x: number, y: number) => `pin:${split ? "s" : "i"}:${index}:${clamp(x).toFixed(4)}:${clamp(y).toFixed(4)}`;

/** The word under a point of a page, as a Range (null when there's no text there, e.g. a picture or a margin). */
export function wordAt(doc: Document, x: number, y: number): Range | null {
  const d = doc as any;
  let node: Node | null = null, off = 0;
  const pos = d.caretPositionFromPoint?.(x, y);
  if (pos) { node = pos.offsetNode; off = pos.offset; }
  else { const r = d.caretRangeFromPoint?.(x, y); if (r) { node = r.startContainer; off = r.startOffset; } }
  if (!node || node.nodeType !== Node.TEXT_NODE) return null;
  const text = node.textContent ?? "";
  const isWord = (ch: string | undefined) => !!ch && !/\s/.test(ch);
  let a = Math.min(off, text.length), b = a;
  while (a > 0 && isWord(text[a - 1])) a--;
  while (b < text.length && isWord(text[b])) b++;
  if (a === b) { // tapped between words: take the next one
    while (b < text.length && !isWord(text[b])) b++;
    a = b;
    while (b < text.length && isWord(text[b])) b++;
    if (a === b) return null;
  }
  const r = doc.createRange();
  r.setStart(node, a); r.setEnd(node, b);
  return r;
}

const PIN_COLOR = "#e11d48";
// typed loosely: the worker type definitions in this project also define an `Element`, which would be picked up here
const svg = (tag: string): any => document.createElementNS("http://www.w3.org/2000/svg", tag);

/** How the pin is painted over a word in a text book: a red underline and a pin that pulses a few times. */
export function drawMarker(rects: ArrayLike<DOMRect>): any {
  const g = svg("g");
  const list = Array.from(rects);
  if (!list.length) return g;
  g.setAttribute("fill", PIN_COLOR);
  for (const r of list) {
    const u = svg("rect");
    u.setAttribute("x", String(r.left)); u.setAttribute("y", String(r.bottom - 2.5));
    u.setAttribute("width", String(r.width)); u.setAttribute("height", "2.5");
    g.append(u);
  }
  const f = list[0]!, cx = f.left + Math.min(6, f.width / 2), top = f.top;
  const tip = svg("path");
  tip.setAttribute("d", `M${cx - 5.5},${top - 7} L${cx},${top + 1} L${cx + 5.5},${top - 7} Z`);
  const head = svg("circle");
  head.setAttribute("cx", String(cx)); head.setAttribute("cy", String(top - 11)); head.setAttribute("r", "7");
  const pulse = svg("animate");
  pulse.setAttribute("attributeName", "r"); pulse.setAttribute("values", "7;11;7"); pulse.setAttribute("dur", "0.9s"); pulse.setAttribute("repeatCount", "3");
  head.append(pulse);
  const dot = svg("circle");
  dot.setAttribute("cx", String(cx)); dot.setAttribute("cy", String(top - 11)); dot.setAttribute("r", "2.5"); dot.setAttribute("fill", "#fff");
  g.append(tip, head, dot);
  return g;
}

/** Paints (or clears) the pin on a page image document. */
export function paintPin(doc: Document, pin: PinTarget | null, onTap: () => void) {
  doc.getElementById("place-pin")?.remove();
  if (!pin) return;
  if (!doc.getElementById("place-pin-style")) {
    const st = doc.createElement("style");
    st.id = "place-pin-style";
    st.textContent = "@keyframes place-pulse{0%,100%{transform:translate(-50%,-100%) scale(1)}50%{transform:translate(-50%,-100%) scale(1.5)}} #place-pin{position:absolute;z-index:20;width:6vw;min-width:22px;height:6vw;min-height:22px;transform:translate(-50%,-100%);animation:place-pulse .9s ease-in-out 3;cursor:pointer;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))}";
    doc.head.appendChild(st);
  }
  const el = doc.createElement("div");
  el.id = "place-pin";
  el.style.left = `${pin.x * 100}%`;
  el.style.top = `${pin.y * 100}%`;
  el.setAttribute("role", "button");
  el.setAttribute("aria-label", "Your place marker");
  el.innerHTML = `<svg viewBox="0 0 24 30" width="100%" height="100%" aria-hidden="true"><path d="M12 29 C12 29 2 17.5 2 11 a10 10 0 1 1 20 0 C22 17.5 12 29 12 29z" fill="${PIN_COLOR}" stroke="#fff" stroke-width="1.6"/><circle cx="12" cy="11" r="3.6" fill="#fff"/></svg>`;
  el.addEventListener("click", (e) => { e.stopPropagation(); onTap(); });
  doc.body.appendChild(el);
}
