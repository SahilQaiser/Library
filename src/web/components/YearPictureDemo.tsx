import { useEffect, useState } from "react";
import "./howto.css";

const STEPS: [string, string][] = [
  ["1. Open your year", "Go to Year in reading. Pick the year at the top, then scroll down to the bottom of the page."],
  ["2. Make a picture to share", "Tap “Make a picture to share”. You get a simple picture of your numbers straight away, drawn on your device."],
  ["3. Choose a style", "Next to the AI button, pick a look: cozy reading nook, watercolour, retro poster, paper-cut, night sky or bold minimal."],
  ["4. Make it with AI", "Tap “Make it with AI”. Gemini paints a poster from your year’s numbers and your top book’s name. It can take up to a minute."],
  ["5. Share or save it", "Tap Share or Save picture. Not happy? “Try another with AI”, or go “Back to the simple picture”."],
];
const DUR = [3000, 3400, 3400, 4200, 4000];
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A looping walkthrough of making the AI picture of your year. Plain elements only: no pictures or scripts. */
export default function YearPictureDemo() {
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
      <div className="hd-phone"><div className={`hd-screen hd-y${step + 1}`} aria-hidden="true">
        <div className="hd-bar"><span className="hd-t">Year in reading</span></div>
        <div className="hd-ypage">
          <div className="hd-ystats"><span><b>24</b>books</span><span><b>6,120</b>pages</span><span><b>41</b>days</span></div>
          <div className="hd-ybars">{[40, 62, 30, 80, 55, 70, 25, 90, 48, 66, 38, 74].map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}</div>
          <div className="hd-ybtn hd-ymake">Make a picture to share</div>
          <div className="hd-ypanel">
            <div className="hd-ycard hd-yplain"><b>2026</b><span>24 books · 6,120 pages</span></div>
            <div className="hd-ycard hd-yart"><b>2026</b><span>24 books · 6,120 pages</span></div>
            <div className="hd-ydraw">Drawing… this can take a minute</div>
            <div className="hd-yrow"><span className="hd-ysel">{step === 2 ? "Watercolour ▾" : "Cozy reading nook ▾"}</span><span className="hd-ybtn hd-yai">Make it with AI</span></div>
            <div className="hd-yrow hd-yact"><span className="hd-ybtn hd-yshare">Share</span><span className="hd-ybtn">Save picture</span></div>
          </div>
        </div>
        <span className="hd-yfinger" />
      </div></div>
      <div className="min-h-[5rem] max-w-xs text-center" aria-live="polite">
        <b className="mb-0.5 block">{title}</b>
        <span className="text-sm text-muted">{text}</span>
      </div>
      <p className="max-w-xs text-center text-xs text-muted">You get a few AI pictures a day, and the library has a daily limit too. The simple picture always works.</p>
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
