import { useEffect, useRef, useState } from "react";
import { useFocusTrap } from "./useFocusTrap";

// In-app replacements for the browser's confirm(), prompt() and alert(): they match the theme,
// don't freeze the page, and work in an installed phone app. Call them from anywhere (handlers,
// async code); <DialogHost /> is mounted once in main.tsx.

type Req =
  | { kind: "confirm"; message: string; confirmLabel?: string; danger: boolean; done: (v: boolean) => void }
  | { kind: "prompt"; message: string; value: string; done: (v: string | null) => void }
  | { kind: "alert"; message: string; done: () => void };

let current: Req | null = null;
const queue: Req[] = [];
let listener: (() => void) | null = null;
let seq = 0; const ids = new WeakMap<Req, number>();
const idOf = (r: Req) => { if (!ids.has(r)) ids.set(r, ++seq); return ids.get(r)!; };
const emit = () => listener?.();
const push = (r: Req) => { if (current) queue.push(r); else current = r; emit(); };
const finish = () => { current = queue.shift() ?? null; emit(); };

const DANGER = /\b(delete|remove|disable|reset|sign out|take down|cancel|clear|lost|for good)\b/i;
const VERB = /\b(delete|remove|disable|reset|sign out|take down|clear)\b/i;

/** Ask yes/no. Resolves true only if the person confirms. */
export function askConfirm(message: string, opts: { confirmLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => push({ kind: "confirm", message, confirmLabel: opts.confirmLabel, danger: opts.danger ?? DANGER.test(message), done: resolve }));
}
/** Run `then` only if the person confirms. For onClick handlers. */
export function confirmThen(message: string, then: () => void, opts?: { confirmLabel?: string; danger?: boolean }): void {
  void askConfirm(message, opts).then((ok) => { if (ok) then(); });
}
/** Ask for a line of text. Resolves null if cancelled. */
export function askPrompt(message: string, initial = ""): Promise<string | null> {
  return new Promise((resolve) => push({ kind: "prompt", message, value: initial, done: resolve }));
}
export function showAlert(message: string): Promise<void> {
  return new Promise((resolve) => push({ kind: "alert", message, done: resolve }));
}

export function DialogHost() {
  const [, tick] = useState(0);
  useEffect(() => { listener = () => tick((n) => n + 1); return () => { listener = null; }; }, []);
  return current ? <Dialog key={idOf(current)} req={current} /> : null;
}

function Dialog({ req }: { req: Req }) {
  const box = useRef<HTMLFormElement>(null);
  const [text, setText] = useState(req.kind === "prompt" ? req.value : "");
  useFocusTrap(box, true, req.kind === "prompt" ? "input" : req.kind === "confirm" && req.danger ? "[data-cancel]" : "[data-primary]");
  const close = (result: "ok" | "cancel") => {
    if (req.kind === "confirm") req.done(result === "ok");
    else if (req.kind === "prompt") req.done(result === "ok" ? text : null);
    else req.done();
    finish();
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close("cancel"); } };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  });
  const danger = req.kind === "confirm" && req.danger;
  const label = req.kind === "confirm" ? (req.confirmLabel ?? (danger ? (VERB.exec(req.message)?.[1] ? cap(VERB.exec(req.message)![1]) : "Yes, continue") : "Continue")) : "OK";
  return (
    <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && close("cancel")}>
      <form ref={box} role={req.kind === "alert" ? "alertdialog" : "dialog"} aria-modal="true" aria-labelledby="dlg-msg"
            onSubmit={(e) => { e.preventDefault(); close("ok"); }}
            className="w-full max-w-sm rounded-t-2xl border border-line bg-surface p-5 shadow-2xl sm:rounded-2xl"
            style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}>
        <p id="dlg-msg" className="whitespace-pre-line text-[15px] leading-relaxed text-ink" dir="auto">{req.message}</p>
        {req.kind === "prompt" && <input className="input mt-3" value={text} onChange={(e) => setText(e.target.value)} aria-labelledby="dlg-msg" dir="auto" />}
        <div className="mt-5 flex justify-end gap-2">
          {req.kind !== "alert" && <button type="button" data-cancel className="btn-ghost !px-4" onClick={() => close("cancel")}>Cancel</button>}
          <button type="submit" data-primary className={`btn !px-4 ${danger ? "!bg-red-700 hover:!bg-red-800" : ""}`}>{label}</button>
        </div>
      </form>
    </div>
  );
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1).toLowerCase();
