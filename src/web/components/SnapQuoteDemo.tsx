import { useEffect, useState } from "react";
import "./howto.css";

const STEPS: [string, string][] = [
  ["1. Open the page", "Tap the middle of the page to show the top bar, then tap the crop icon."],
  ["2. Draw a box", "Drag a box round the passage you like. On a two-page view, pick the page from the tabs."],
  ["3. Adjust it", "Drag the corner dots to fine-tune, or drag inside the box to move it. Tap Next."],
  ["4. Choose its size", "The passage is placed on a card with the book, author and page. Pick Large, Medium, Small or Tiny to decide how much of the card it fills."],
  ["5. Light or dark", "Tap Invert for light print on a dark panel, which suits dark card designs."],
  ["6. Pick a design", "Choose a style for the card, such as paper, dusk or forest, and the shape: a post or a full-screen story."],
  ["7. Share it", "Share, copy or save the picture. It is made on your device and never uploaded."],
];
const DUR = [2800, 3000, 2600, 3600, 3000, 3000, 3200];
// a made-up page of "ink" lines: no real book text
const ROWS = [78, 92, 70, 88, 64, 0, 84, 72, 90, 60, 82, 0, 76, 88, 68, 92, 74];
const Lines = () => <>{ROWS.map((w, i) => w ? <div key={i} className="hd-ln" style={{ width: `${w}%` }} /> : <div key={i} className="hd-gap" />)}</>;
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A looping walkthrough of "snap a quote from a scanned page". Drawn with plain elements, so it needs no pictures or scripts. */
export default function SnapQuoteDemo() {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(() => !reduced());
  useEffect(() => {
    if (!playing) return;
    const h = window.setTimeout(() => setStep((s) => (s + 1) % STEPS.length), DUR[step]);
    return () => clearTimeout(h);
  }, [step, playing]);
  const [title, text] = STEPS[step]!;
  return (
    <div className="hd-root flex flex-col items-center gap-4">
      <div className="hd-phone"><div className={`hd-screen hd-s${step + 1}`} aria-hidden="true">
        <div className="hd-bar">
          <span className="hd-t">Your book</span>
          <span className="hd-ic"><svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4.5L6 21z" /></svg></span>
          <span className="hd-ic hd-hot"><svg viewBox="0 0 24 24"><path d="M6 2v14a2 2 0 002 2h14M2 6h14a2 2 0 012 2v14" /></svg></span>
          <span className="hd-ic"><svg viewBox="0 0 24 24"><path d="M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-4.5-4.5" /></svg></span>
        </div>
        <div className="hd-page"><Lines /></div>
        <div className="hd-crop">
          <div className="hd-top"><b>Cancel</b><span>Drag a box round the passage</span><b className="hd-next">Next</b></div>
          <div className="hd-pg"><Lines />
            <div className="hd-box">
              <i className="hd-dot" style={{ left: -8, top: -8 }} /><i className="hd-dot" style={{ right: -8, top: -8 }} />
              <i className="hd-dot" style={{ left: -8, bottom: -8 }} /><i className="hd-dot" style={{ right: -8, bottom: -8 }} />
            </div>
          </div>
          <div className="hd-hint">Drag the dots to adjust the box</div>
        </div>
        <span className="hd-finger" />
        <div className="hd-sheet">
          <h4>Share quote</h4>
          <div className="hd-steps"><i className="hd-on" /><i className="hd-on" /><i className="hd-on" /><i className="hd-on" /></div>
          <div className="hd-card">
            <div className="hd-panel">{[88, 74, 92].map((w) => <div key={w} className="hd-ln" style={{ width: `${w}%`, background: "#3b3328", opacity: 0.8 }} />)}</div>
            <div className="hd-foot"><div className="hd-b" /><div className="hd-a" /><div className="hd-c" /></div>
          </div>
          <div className="hd-sizes"><span className="hd-on1">Large</span><span>Medium</span><span className="hd-on3">Small</span><span>Tiny</span></div>
          <div className="hd-tog">◐ Invert: light print on a dark panel</div>
          <div className="hd-btns"><span>Share</span><span>Copy</span><span>Save</span></div>
          <div className="hd-toast">Saved to your downloads ✓</div>
        </div>
      </div></div>

      <div className="min-h-[5rem] max-w-xs text-center" aria-live="polite">
        <b className="mb-0.5 block">{title}</b>
        <span className="text-sm text-muted">{text}</span>
      </div>
      <div className="flex gap-2" role="group" aria-label="Steps">
        {STEPS.map((_, k) => (
          <button key={k} aria-label={`Step ${k + 1}`} aria-current={k === step} onClick={() => setStep(k)}
            className={`h-3 w-3 rounded-full ${k === step ? "scale-125 bg-accent" : "bg-line"}`} />
        ))}
      </div>
      <div className="flex gap-2">
        <button className="btn-ghost !py-1.5" onClick={() => setPlaying((p) => !p)}>{playing ? "Pause" : "Play"}</button>
        <button className="btn-ghost !py-1.5" onClick={() => { setStep(0); setPlaying(true); }}>Replay</button>
      </div>
    </div>
  );
}
