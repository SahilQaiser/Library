import { useEffect, useState } from "react";
import "./howto.css";

const STEPS: [string, string][] = [
  ["1. Open the book’s Guests tab", "Open the book, tap Manage, then Guests. You see it if you uploaded the book or you are the admin, and only when the admin has switched Guest sharing on in Settings."],
  ["2. Set up the link", "Say who it is for (only you see this), how long it lasts, and how many devices it can open on."],
  ["3. Decide on browsing", "Tick “Let them browse the library” if they may look at the public books. They still can’t open any book except this one. Then tap Make a guest link."],
  ["4. Copy it now", "The link is shown only once, so copy it and send it to the one person it is for. Anyone who has it can read the book."],
  ["5. Watch, and end it any time", "Under “Links for this book” you see who has it open and how far they have read. End one guest, or stop the whole link. What they saved is deleted."],
];
const DUR = [3600, 3200, 3600, 3400, 4000];
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A looping walkthrough of sharing a book with a guest. Plain elements only: no pictures or scripts. */
export default function GuestShareDemo() {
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
      <div className="hd-phone"><div className={`hd-screen hd-g${step + 1}`} aria-hidden="true">
        <div className="hd-bar"><span className="hd-t">Your book · Manage</span></div>
        <div className="hd-gpage">
          <div className="hd-gtabs"><span>Overview</span><span>File</span><span>Access</span><span className="hd-gtab">Guests</span></div>
          <div className="hd-gform">
            <div className="hd-gfield"><small>Who is it for?</small><span className="hd-gnote">Ali</span></div>
            <div className="hd-grow"><div className="hd-gfield"><small>Valid for</small><span>7 days</span></div><div className="hd-gfield"><small>Opens on up to</small><span>3 devices</span></div></div>
            <div className="hd-gchk"><i className="hd-gbox" /><span>Let them browse the library</span></div>
            <div className="hd-gbtn hd-gmake">Make a guest link</div>
          </div>
          <div className="hd-glink"><b>Link ready. Copy it now: it is shown only once.</b><div className="hd-gurl">https://library…/g/••••••••</div><div className="hd-gbtn hd-gcopy">Copy</div></div>
          <div className="hd-glist">
            <small>Links for this book</small>
            <div className="hd-gitem"><div><em>active</em> “Ali”</div><div className="hd-gsub">Opened just now · 12% read</div><div className="hd-gbtn hd-gend">End session</div></div>
          </div>
        </div>
        <span className="hd-gfinger" />
      </div></div>
      <div className="min-h-[7rem] max-w-xs text-center" aria-live="polite">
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
