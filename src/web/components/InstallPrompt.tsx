import { useState } from "react";
import { useInstall } from "../lib/install";

/** Invites people to put the library on their home screen (Android/desktop: one tap; iPhone: how-to steps). */
export default function InstallPrompt() {
  const i = useInstall();
  const [steps, setSteps] = useState(false);
  if (!i.available || i.snoozed) return null;
  return (
    <div className="border-b border-line bg-sunken px-4 py-2.5 text-sm">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1"><strong>Install Library</strong> on your {i.ios ? "iPhone" : "device"} for a home-screen icon, full-screen reading and more reliable offline books.</p>
        <div className="flex items-center gap-3">
          {i.canPrompt ? <button className="btn !py-1.5 text-sm" onClick={() => void i.install()}>Install</button>
            : <button className="btn !py-1.5 text-sm" onClick={() => setSteps((v) => !v)}>{steps ? "Hide steps" : "How"}</button>}
          <button className="text-muted underline" onClick={i.snooze}>Not now</button>
        </div>
      </div>
      {steps && (
        <ol className="mx-auto mt-2 max-w-6xl list-decimal space-y-1 pl-6 text-muted">
          <li>Open this page in <strong>Safari</strong> (not inside another app).</li>
          <li>Tap the <strong>Share</strong> button (the square with an arrow).</li>
          <li>Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
        </ol>
      )}
    </div>
  );
}
