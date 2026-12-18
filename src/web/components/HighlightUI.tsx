import { useState } from "react";
import QuoteShare from "./QuoteShare";
import type { QuoteInfo } from "../lib/quoteCard";
import { HL_COLORS, HL_NAMES } from "../lib/highlights";
import type { HighlightsApi } from "../lib/useHighlights";

/** The two reader overlays for highlights: the colour bar for selected text, and the sheet for a tapped highlight. */
/** The browser draws its own Copy / Select all menu above the selected text, so ours goes below it (past the selection handles). Above only when there is no room underneath. */
function barPos(sel: { top: number; bottom: number }): React.CSSProperties {
  const h = window.innerHeight, bar = 52, below = 36, above = 70;
  if (sel.bottom + below + bar + 12 <= h) return { top: sel.bottom + below };
  return { bottom: Math.min(h - sel.top + above, h - bar - 12) };
}

export default function HighlightUI({ hl, theme, panelOpen, source }: { hl: HighlightsApi; theme: { bg: string; fg: string }; panelOpen: boolean; source: { title: string; authors: string[]; where?: string } }) {
  const [quote, setQuote] = useState<QuoteInfo | null>(null);
  const { sel, active, noteDraft, setNoteDraft, add, addWithNote, patch, remove, setActiveId } = hl;
  const t = theme;
  const busy = add.isPending || addWithNote.isPending;
  return (
    <>
      {/* selected text: pick a colour to highlight it, or add a note */}
      {sel && !panelOpen && !active && (
        <div className="absolute inset-x-0 z-50 flex justify-center px-3" style={barPos(sel)}>
          <div className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 shadow-2xl" style={{ background: t.bg, color: t.fg, borderColor: `${t.fg}33` }}
               onPointerDown={(e) => e.preventDefault()} role="toolbar" aria-label="Highlight selected text">
            {HL_NAMES.map((c) => (
              <button key={c} className="h-10 w-10 rounded-full border-2 border-white/60 disabled:opacity-50" style={{ background: HL_COLORS[c] }} aria-label={`Highlight ${c}`}
                disabled={busy} onClick={() => add.mutate({ cfi: sel.cfi, text: sel.text, color: c })} />
            ))}
            <button className="rounded-full px-3 py-1 text-sm font-medium" style={{ background: `${t.fg}1a` }} disabled={busy}
              onClick={() => addWithNote.mutate({ cfi: sel.cfi, text: sel.text })}>Note</button>
            <button className="rounded-full px-3 py-1 text-sm font-medium" style={{ background: `${t.fg}1a` }} aria-label="Share as a picture"
              disabled={busy} onClick={() => { add.mutate({ cfi: sel.cfi, text: sel.text, color: "yellow" }); setQuote({ text: sel.text, ...source }); }}>Picture</button>
          </div>
        </div>
      )}

      {/* a tapped highlight: change colour, edit the note, or remove it */}
      {active && (
        <>
          <div className="absolute inset-0 z-40 bg-black/40" onClick={() => setActiveId(null)} />
          <section className="absolute inset-x-0 bottom-0 z-50 mx-auto w-full max-w-md space-y-3 rounded-t-2xl border p-4 shadow-2xl" role="dialog" aria-label="Highlight"
                   style={{ background: t.bg, color: t.fg, borderColor: `${t.fg}22`, paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}>
            {active.text && <p className="line-clamp-4 border-l-4 pl-3 text-sm leading-snug" style={{ borderColor: HL_COLORS[active.color] }}>{active.text}</p>}
            <div className="flex items-center gap-2">
              {HL_NAMES.map((c) => (
                <button key={c} className={`h-10 w-10 rounded-full border-2 ${active.color === c ? "border-sky-500" : "border-white/60"}`} style={{ background: HL_COLORS[c] }}
                  aria-label={`Change to ${c}`} aria-pressed={active.color === c} onClick={() => patch.mutate({ id: active.id, color: c })} />
              ))}
              <button className="ml-auto text-sm text-red-400 hover:underline" onClick={() => remove.mutate(active.id)}>Remove</button>
            </div>
            <textarea className="min-h-24 w-full rounded border bg-transparent p-2 text-sm" style={{ borderColor: `${t.fg}44` }} placeholder="Add a note…" maxLength={2000}
              value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} />
            <div className="flex gap-2">
              <button className="rounded bg-sky-600 px-4 py-1.5 text-sm text-white disabled:opacity-50" disabled={patch.isPending || noteDraft === (active.note ?? "")}
                onClick={() => patch.mutate({ id: active.id, note: noteDraft })}>Save note</button>
              {active.text && <button className="rounded px-4 py-1.5 text-sm" style={{ background: `${t.fg}1a` }} onClick={() => setQuote({ text: active.text!, ...source })}>Share as picture</button>}
              <button className="rounded px-4 py-1.5 text-sm" style={{ background: `${t.fg}1a` }} onClick={() => setActiveId(null)}>Close</button>
            </div>
          </section>
        </>
      )}
      {quote && <QuoteShare quote={quote} onClose={() => setQuote(null)} />}
    </>
  );
}
