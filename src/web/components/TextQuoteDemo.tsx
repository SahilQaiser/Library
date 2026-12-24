import { useEffect, useState } from "react";
import "./howto.css";

const STEPS: [string, string][] = [
  ["1. Select the words", "Press and drag over the passage you like, in an epub or a PDF with real text."],
  ["2. Tap Picture", "The bar that appears has the highlight colours, Note, and Picture. Tap Picture."],
  ["3. Edit your quote", "Trim the passage to just the lines you want, and add who said it if you like."],
  ["4. Pick a design", "Choose a style, a post or a full-screen story shape, or use your own photo as the background."],
  ["5. Choose the text style", "Pick a font, size, alignment and colour, and what the footer shows: book, author and page."],
  ["6. Share it", "Share, copy or save the picture. It is made on your device and never uploaded."],
];
const DUR = [3000, 3000, 3200, 3600, 3400, 3200];
const ROWS = [78, 92, 70, 88, 64, 0, 84, 72, 90, 60, 82, 0, 76, 88, 68, 92, 74];
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const Lines = ({ rows = ROWS }: { rows?: number[] }) => <>{rows.map((w, i) => w ? <div key={i} className="hd-ln" style={{ width: `${w}%` }} /> : <div key={i} className="hd-gap" />)}</>;

/** A looping walkthrough of sharing a quote picture from selected text. Plain elements only: no pictures or scripts. */
export default function TextQuoteDemo() {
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
      <div className="hd-phone"><div className={`hd-screen hd-t${step + 1}`} aria-hidden="true">
        <div className="hd-bar"><span className="hd-t">Your book</span></div>
        <div className="hd-page"><Lines /><div className="hd-sel" /></div>
        <span className="hd-finger" />
        <div className="hd-selbar">
          <i style={{ background: "#facc15" }} /><i style={{ background: "#4ade80" }} /><i style={{ background: "#60a5fa" }} /><i style={{ background: "#f472b6" }} />
          <b>Note</b><b className="hd-pic">Picture</b>
        </div>
        <div className="hd-sheet">
          <h4>Share quote</h4>
          <div className="hd-steps"><i className="hd-on" /><i /><i /><i /></div>
          <div className="hd-pane hd-paneA">
            <div className="hd-lbl">Edit or trim the passage</div>
            <div className="hd-tbox"><Lines rows={[92, 80, 88, 60]} /></div>
            <div className="hd-lbl">Who said it? (optional)</div>
            <div className="hd-inp" />
          </div>
          <div className="hd-pane hd-paneB">
            <div className="hd-tcard">
              <div className="hd-qm">“</div>
              <div className="hd-ql"><Lines rows={[92, 80, 88, 60]} /></div>
              <div className="hd-foot"><div className="hd-b" /><div className="hd-a" /><div className="hd-c" /></div>
            </div>
            <div className="hd-sw hd-swrow">
              {["#faf7f0", "#14161a", "#efe0c3", "linear-gradient(135deg,#3b2a6b,#c2587a)", "linear-gradient(135deg,#0f3d36,#2f7d5b)", "#ffd400"].map((b) => <span key={b} style={{ background: b }} />)}
            </div>
            <div className="hd-chips hd-fontrow"><span className="hd-ch-on">Serif</span><span>Sans</span><span>Typewriter</span><span>Handwritten</span></div>
            <div className="hd-btns"><span>Share</span><span>Copy</span><span>Save</span></div>
            <div className="hd-toast">Saved to your downloads ✓</div>
          </div>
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
