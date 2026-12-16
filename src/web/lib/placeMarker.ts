// "Mark my place": helpers for the pin a reader drops by hand on the line where they stopped.

export interface PlaceMarker { locator: string; percent: number; createdAt: number }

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

/** How the pin is painted over a word in a text book: a red underline, and a pin that drops in with a bounce and a ripple, then pulses. */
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
  // a ring that spreads out from the word as the pin lands
  const ring = svg("circle");
  ring.setAttribute("cx", String(cx)); ring.setAttribute("cy", String(top + 1)); ring.setAttribute("r", "2");
  ring.setAttribute("fill", "none"); ring.setAttribute("stroke", PIN_COLOR); ring.setAttribute("stroke-width", "2"); ring.setAttribute("opacity", "0");
  const grow = svg("animate"); grow.setAttribute("attributeName", "r"); grow.setAttribute("values", "2;34"); grow.setAttribute("dur", "0.6s"); grow.setAttribute("begin", "0.22s"); grow.setAttribute("fill", "freeze");
  const fade = svg("animate"); fade.setAttribute("attributeName", "opacity"); fade.setAttribute("values", "0.8;0"); fade.setAttribute("dur", "0.6s"); fade.setAttribute("begin", "0.22s"); fade.setAttribute("fill", "freeze");
  ring.append(grow, fade);
  // the pin falls in and bounces
  const pin = svg("g");
  const drop = svg("animateTransform");
  drop.setAttribute("attributeName", "transform"); drop.setAttribute("type", "translate");
  drop.setAttribute("values", "0,-46;0,0;0,-14;0,0;0,-5;0,0"); drop.setAttribute("keyTimes", "0;0.3;0.5;0.68;0.85;1"); drop.setAttribute("dur", "0.75s");
  pin.append(drop);
  const tip = svg("path");
  tip.setAttribute("d", `M${cx - 5.5},${top - 7} L${cx},${top + 1} L${cx + 5.5},${top - 7} Z`);
  const head = svg("circle");
  head.setAttribute("cx", String(cx)); head.setAttribute("cy", String(top - 11)); head.setAttribute("r", "7");
  const pulse = svg("animate");
  pulse.setAttribute("attributeName", "r"); pulse.setAttribute("values", "7;10;7"); pulse.setAttribute("dur", "0.8s"); pulse.setAttribute("begin", "0.8s"); pulse.setAttribute("repeatCount", "2");
  head.append(pulse);
  const dot = svg("circle");
  dot.setAttribute("cx", String(cx)); dot.setAttribute("cy", String(top - 11)); dot.setAttribute("r", "2.5"); dot.setAttribute("fill", "#fff");
  pin.append(tip, head, dot);
  g.append(ring, pin);
  return g;
}

/** Paints (or clears) the pin on a page image document: it drops in with a bounce and a ripple, and pops when you tap it to take it off. */
export function paintPin(doc: Document, pin: PinTarget | null, onTap: () => void) {
  doc.getElementById("place-pin")?.remove();
  doc.getElementById("place-ring")?.remove();
  if (!pin) return;
  if (!doc.getElementById("place-pin-style")) {
    const st = doc.createElement("style");
    st.id = "place-pin-style";
    st.textContent = [
      "@keyframes place-drop{0%{transform:translate(-50%,-420%);opacity:0}30%{transform:translate(-50%,-100%);opacity:1}50%{transform:translate(-50%,-190%)}68%{transform:translate(-50%,-100%)}85%{transform:translate(-50%,-130%)}100%{transform:translate(-50%,-100%)}}",
      "@keyframes place-ripple{0%{transform:translate(-50%,-50%) scale(.2);opacity:.8}100%{transform:translate(-50%,-50%) scale(1);opacity:0}}",
      "@keyframes place-pop{to{transform:translate(-50%,-160%) scale(1.8);opacity:0}}",
      "#place-pin{position:absolute;z-index:20;width:6vw;min-width:22px;height:6vw;min-height:22px;transform:translate(-50%,-100%);animation:place-drop .75s ease-out;cursor:pointer;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))}",
      "#place-pin.pop{animation:place-pop .22s ease-in forwards}",
      "#place-ring{position:absolute;z-index:19;width:16vw;min-width:56px;height:16vw;min-height:56px;border-radius:50%;border:3px solid #e11d48;pointer-events:none;transform:translate(-50%,-50%);opacity:0;animation:place-ripple .6s ease-out .22s}",
    ].join("");
    doc.head.appendChild(st);
  }
  const ring = doc.createElement("div");
  ring.id = "place-ring";
  ring.style.left = `${pin.x * 100}%`; ring.style.top = `${pin.y * 100}%`;
  const el = doc.createElement("div");
  el.id = "place-pin";
  el.style.left = `${pin.x * 100}%`;
  el.style.top = `${pin.y * 100}%`;
  el.setAttribute("role", "button");
  el.setAttribute("aria-label", "Your place marker: tap to take it off");
  el.innerHTML = `<svg viewBox="0 0 24 30" width="100%" height="100%" aria-hidden="true"><path d="M12 29 C12 29 2 17.5 2 11 a10 10 0 1 1 20 0 C22 17.5 12 29 12 29z" fill="${PIN_COLOR}" stroke="#fff" stroke-width="1.6"/><circle cx="12" cy="11" r="3.6" fill="#fff"/></svg>`;
  el.addEventListener("click", (e) => { e.stopPropagation(); el.classList.add("pop"); window.setTimeout(onTap, 160); });
  (doc.body as any).append(ring, el); // typed loosely: see `svg` above
}
