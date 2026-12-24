import { useEffect, useRef, useState } from "react";
import { useBackToClose } from "../lib/useBackToClose";

export interface SnapPage { label: string; bitmap: ImageBitmap }
type Box = { x: number; y: number; w: number; h: number }; // fractions of the page picture (0..1)
type Grip = "new" | "move" | "nw" | "ne" | "sw" | "se";

const MIN = 0.04;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/** Draw a box round a passage on a scanned page. The picture is a copy of the page as it is on screen; nothing is sent anywhere. */
export default function SnapCrop({ pages, onDone, onClose }: { pages: SnapPage[]; onDone: (crop: ImageBitmap, pageLabel: string) => void; onClose: () => void }) {
  useBackToClose(onClose);
  const [at, setAt] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ grip: Grip; sx: number; sy: number; start: Box | null } | null>(null);
  const page = pages[at]!;

  useEffect(() => {
    const c = canvas.current; if (!c) return;
    c.width = page.bitmap.width; c.height = page.bitmap.height;
    c.getContext("2d")?.drawImage(page.bitmap, 0, 0);
    setBox(null);
  }, [page]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);

  const pos = (e: React.PointerEvent) => {
    const r = frame.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const down = (grip: Grip) => (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = pos(e);
    drag.current = { grip, sx: p.x, sy: p.y, start: box };
    if (grip === "new") setBox({ x: p.x, y: p.y, w: 0, h: 0 });
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const p = pos(e);
    if (d.grip === "new") { setBox({ x: Math.min(d.sx, p.x), y: Math.min(d.sy, p.y), w: Math.abs(p.x - d.sx), h: Math.abs(p.y - d.sy) }); return; }
    const s = d.start!;
    if (d.grip === "move") { setBox({ ...s, x: clamp(s.x + p.x - d.sx, 0, 1 - s.w), y: clamp(s.y + p.y - d.sy, 0, 1 - s.h) }); return; }
    // a corner: the opposite corner stays where it is
    const fx = d.grip.includes("w") ? s.x + s.w : s.x, fy = d.grip.includes("n") ? s.y + s.h : s.y;
    setBox({ x: Math.min(fx, p.x), y: Math.min(fy, p.y), w: Math.abs(p.x - fx), h: Math.abs(p.y - fy) });
  };
  const up = () => { drag.current = null; };

  const ok = !!box && box.w >= MIN && box.h >= MIN;
  const crop = async () => {
    if (!box || !ok) return;
    setBusy(true);
    try {
      const b = page.bitmap, sx = Math.round(box.x * b.width), sy = Math.round(box.y * b.height);
      const out = await createImageBitmap(b, sx, sy, Math.max(1, Math.min(b.width - sx, Math.round(box.w * b.width))), Math.max(1, Math.min(b.height - sy, Math.round(box.h * b.height))));
      onDone(out, page.label);
    } finally { setBusy(false); }
  };

  const grip = (g: Exclude<Grip, "new" | "move">, style: React.CSSProperties) => (
    <span onPointerDown={down(g)} style={{ ...style, touchAction: "none" }} className="absolute grid h-11 w-11 place-items-center" aria-hidden>
      <span className="h-4 w-4 rounded-full border-2 border-white bg-sky-500 shadow" />
    </span>
  );

  return (
    <div role="dialog" aria-modal="true" aria-label="Choose the passage to share" className="fixed inset-0 z-[60] flex flex-col bg-black/95 text-white" style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
      <div className="flex items-center gap-2 px-3 py-2">
        <button className="tap rounded-lg px-3 py-1.5 text-sm bg-white/15" onClick={onClose}>Cancel</button>
        <p className="min-w-0 flex-1 text-center text-sm opacity-80">Drag a box round the passage</p>
        <button className="tap rounded-lg bg-sky-500 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40" disabled={!ok || busy} onClick={() => void crop()}>Next</button>
      </div>
      {pages.length > 1 && (
        <div className="flex justify-center gap-2 pb-2" role="group" aria-label="Which page">
          {pages.map((p, i) => <button key={p.label} aria-pressed={i === at} className={`tap rounded-full px-3 py-1 text-sm ${i === at ? "bg-white text-black" : "bg-white/15"}`} onClick={() => setAt(i)}>{p.label}</button>)}
        </div>
      )}
      <div className="flex min-h-0 flex-1 items-center justify-center p-3">
        <div ref={frame} className="relative select-none" style={{ touchAction: "none", aspectRatio: `${page.bitmap.width} / ${page.bitmap.height}`, maxHeight: "100%", maxWidth: "100%", height: "100%" }}
          onPointerDown={down("new")} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <canvas ref={canvas} className="h-full w-full" aria-label={`${page.label} as a picture`} />
          {box && (
            <div className="absolute border-2 border-sky-400" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%`, boxShadow: "0 0 0 9999px rgba(0,0,0,.55)" }}
              onPointerDown={down("move")}>
              {ok && <>
                {grip("nw", { left: -22, top: -22 })}{grip("ne", { right: -22, top: -22 })}
                {grip("sw", { left: -22, bottom: -22 })}{grip("se", { right: -22, bottom: -22 })}
              </>}
            </div>
          )}
        </div>
      </div>
      <p className="px-4 pb-3 text-center text-xs opacity-70">{ok ? "Drag the dots to adjust, or drag inside the box to move it." : "Touch the page and drag to draw a box."}</p>
    </div>
  );
}
