import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { Overlayer } from "../../../vendor/foliate-js/overlayer.js";
import { compare as compareCfi } from "../../../vendor/foliate-js/epubcfi.js";
import { applyHighlights, isLocal, localHighlightId, runOrQueue, useOutbox } from "./outbox";
import { HL_COLORS, type Highlight, type HlColor, type Selection } from "./highlights";
import { drawMarker } from "./placeMarker";

/**
 * Highlights and notes for the open book (EPUB-style books via CFI ranges; PDFs via character offsets into each page's text layer).
 * The Reader hands each new foliate view to `bind`, and each rendered chapter to `watchDoc`.
 */
export function useHighlights({ bookId, viewRef, ready, onError }: {
  bookId: string | undefined; viewRef: MutableRefObject<any>; ready: boolean; onError: (message: string) => void;
}) {
  const qc = useQueryClient();
  const [sel, setSel] = useState<Selection | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const listRef = useRef<Highlight[]>([]);
  const indexOf = useRef(new Map<string, number>()); // highlight id -> section index
  const drawn = useRef(new Map<string, string>()); // highlight id -> cfi currently painted
  const selTimer = useRef<number | undefined>(undefined);
  const pdfDocs = useRef(new Map<number, Document>()); // PDF page index -> its rendered document
  const paintPdf = useRef<() => void>(() => {});

  const q = useQuery({
    queryKey: ["highlights", bookId], queryFn: () => api<{ highlights: Highlight[] }>(`/api/highlights?bookId=${bookId}`),
    enabled: ready, retry: false,
  });
  const ops = useOutbox(); // changes made offline, not yet sent
  const server = q.data?.highlights;
  const list = useMemo(() => applyHighlights(server ?? [], ops, bookId), [server, ops, bookId]);
  listRef.current = list;
  const sorted = [...list].sort((a, b) => {
    const pa = parsePdf(a.cfi), pb = parsePdf(b.cfi);
    if (pa && pb) return pa.index - pb.index || pa.start - pb.start;
    if (pa || pb) return a.createdAt - b.createdAt;
    try { return compareCfi(a.cfi, b.cfi); } catch { return a.createdAt - b.createdAt; }
  });
  const active = list.find((h) => h.id === activeId) ?? null;
  const reload = () => qc.invalidateQueries({ queryKey: ["highlights", bookId] });
  const saveFailed = () => onError("Couldn't save the highlight. Check your connection.");
  const clearSelection = () => { sel?.doc.getSelection()?.removeAllRanges(); setSel(null); };

  const post = (v: { cfi: string; text: string; color: HlColor }) => api<{ highlight: Highlight }>("/api/highlights", { method: "POST", json: { bookId, ...v } });
  const add = useMutation({
    mutationFn: (v: { cfi: string; text: string; color: HlColor }) => runOrQueue({ t: "hl-add", bookId: bookId!, ...v, at: Math.floor(Date.now() / 1000) }, () => post(v)),
    onSuccess: () => { clearSelection(); reload(); },
    onError: saveFailed,
  });
  const addWithNote = useMutation({
    mutationFn: (v: { cfi: string; text: string }) => runOrQueue({ t: "hl-add", bookId: bookId!, ...v, color: "yellow", at: Math.floor(Date.now() / 1000) }, () => post({ ...v, color: "yellow" })),
    onSuccess: (r, v) => { clearSelection(); reload(); setActiveId(r.queued ? localHighlightId(v.cfi) : r.value.highlight.id); },
    onError: saveFailed,
  });
  const patch = useMutation({
    mutationFn: async (v: { id: string; color?: HlColor; note?: string }) => {
      const h = listRef.current.find((x) => x.id === v.id);
      if (!h) return;
      const op = { t: "hl-patch", bookId: bookId!, cfi: h.cfi, color: v.color, note: v.note } as const;
      if (isLocal(v.id)) return runOrQueue(op, () => Promise.reject(new TypeError("queued")));
      return runOrQueue(op, () => api(`/api/highlights/${v.id}`, { method: "PATCH", json: { color: v.color, note: v.note } }));
    },
    onSuccess: () => reload(),
    onError: saveFailed,
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const h = listRef.current.find((x) => x.id === id);
      if (!h) return;
      const op = { t: "hl-del", bookId: bookId!, cfi: h.cfi } as const;
      if (isLocal(id)) return runOrQueue(op, () => Promise.reject(new TypeError("queued")));
      return runOrQueue(op, () => api(`/api/highlights/${id}`, { method: "DELETE" }));
    },
    onSuccess: () => { setActiveId(null); reload(); },
    onError: () => onError("Couldn't remove the highlight. Check your connection."),
  });

  useEffect(() => { setNoteDraft(active?.note ?? ""); }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  // keep what is painted on the page in step with the saved list
  useEffect(() => {
    const view = viewRef.current;
    if (!ready || !view) return;
    if (view.isFixedLayout) { paintPdf.current(); return; }
    const wanted = new Set(list.map((h) => h.id));
    for (const [hid, cfi] of drawn.current) {
      if (wanted.has(hid)) continue;
      view.deleteAnnotation({ value: cfi })?.catch?.(() => {});
      drawn.current.delete(hid); indexOf.current.delete(hid);
    }
    let stale = false;
    (async () => {
      for (const h of list) {
        try {
          const r = await view.resolveNavigation(h.cfi);
          if (stale) return;
          indexOf.current.set(h.id, r.index);
          await view.addAnnotation({ value: h.cfi, color: h.color });
          drawn.current.set(h.id, h.cfi);
        } catch { /* a highlight that no longer resolves is simply not painted */ }
      }
    })();
    return () => { stale = true; };
  }, [list, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  paintPdf.current = () => {
    for (const [index, doc] of pdfDocs.current) paintPdfDoc(doc, list.filter((h) => parsePdf(h.cfi)?.index === index));
  };

  /** Call once for each new foliate view (reflowable books). */
  const bind = useCallback((view: any) => {
    drawn.current.clear(); indexOf.current.clear(); pdfDocs.current.clear();
    if (view.isFixedLayout) return;
    view.addEventListener("draw-annotation", (e: CustomEvent) => {
      const { draw, annotation } = e.detail;
      if (annotation.kind === "marker") { draw(drawMarker, {}); return; } // the "mark my place" pin
      draw(Overlayer.highlight, { color: HL_COLORS[annotation.color as HlColor] ?? HL_COLORS.yellow });
    });
    // each time a chapter is (re)rendered, paint the highlights that live in it
    view.addEventListener("create-overlay", (e: CustomEvent) => {
      for (const h of listRef.current) if (indexOf.current.get(h.id) === e.detail.index) view.addAnnotation({ value: h.cfi, color: h.color }).catch(() => {});
    });
    view.addEventListener("show-annotation", (e: CustomEvent) => {
      const h = listRef.current.find((x) => x.cfi === e.detail.value);
      if (h) setActiveId(h.id);
    });
  }, []);

  /** Call for every rendered chapter: tracks the reader's text selection. */
  const watchDoc = useCallback((view: any, doc: Document, index: number) => {
    if (view.isFixedLayout) { watchPdfDoc(doc, index); return; }
    doc.addEventListener("selectionchange", () => {
      clearTimeout(selTimer.current);
      selTimer.current = window.setTimeout(() => {
        const s = doc.getSelection();
        const text = s?.toString().replace(/\s+/g, " ").trim() ?? "";
        if (!s || s.isCollapsed || !text) { setSel(null); return; }
        try { setSel({ cfi: view.getCFI(index, s.getRangeAt(0)), text: text.slice(0, 2000), doc, ...edges(doc, s.getRangeAt(0)) }); } catch { setSel(null); }
      }, 200);
    });
  }, []);

  /** PDF page: remember the document, repaint when its text layer (re)renders, track selection, and handle taps on highlights. */
  const watchPdfDoc = (doc: Document, index: number) => {
    pdfDocs.current.set(index, doc);
    const repaint = () => paintPdf.current();
    const attach = () => {
      const layer = doc.querySelector(".textLayer");
      if (!layer) return false;
      new MutationObserver(repaint).observe(layer, { childList: true });
      repaint();
      return true;
    };
    if (!attach()) { const t = window.setInterval(() => { if (attach() || !doc.defaultView) clearInterval(t); }, 150); }
    doc.addEventListener("selectionchange", () => {
      clearTimeout(selTimer.current);
      selTimer.current = window.setTimeout(() => {
        const s = doc.getSelection();
        const text = s?.toString().replace(/\s+/g, " ").trim() ?? "";
        const layer = doc.querySelector(".textLayer");
        if (!s || s.isCollapsed || !text || !layer) { setSel(null); return; }
        const r = s.getRangeAt(0);
        const total = layer.textContent?.length ?? 0;
        const start = layer.contains(r.startContainer) ? textOffset(layer, r.startContainer, r.startOffset) : 0;
        const end = layer.contains(r.endContainer) ? textOffset(layer, r.endContainer, r.endOffset) : total;
        if (end <= start) { setSel(null); return; }
        setSel({ cfi: `pdf:${index}:${start}:${end}`, text: text.slice(0, 2000), doc, ...edges(doc, r) });
      }, 200);
    });
    doc.addEventListener("click", (e: MouseEvent) => {
      const layer = doc.querySelector(".textLayer");
      if (!layer || !doc.getSelection()?.isCollapsed) return;
      const pos = (doc as any).caretPositionFromPoint?.(e.clientX, e.clientY) ?? (() => { const r = doc.caretRangeFromPoint?.(e.clientX, e.clientY); return r && { offsetNode: r.startContainer, offset: r.startOffset }; })();
      if (!pos || !layer.contains(pos.offsetNode)) return;
      const at = textOffset(layer, pos.offsetNode, pos.offset);
      const hit = listRef.current.find((h) => { const p = parsePdf(h.cfi); return p && p.index === index && at >= p.start && at < p.end; });
      if (hit) setActiveId(hit.id);
    });
  };

  /** Call when the view is torn down. */
  const reset = useCallback(() => { clearTimeout(selTimer.current); pdfDocs.current.clear(); setSel(null); setActiveId(null); }, []);

  return { list, sorted, sel, active, setActiveId, noteDraft, setNoteDraft, add, addWithNote, patch, remove, bind, watchDoc, reset };
}

/** Top and bottom of a range in window coordinates (the book lives in a possibly scaled/offset iframe). */
function edges(doc: Document, range: Range) {
  const r = range.getBoundingClientRect();
  const fe = doc.defaultView?.frameElement as HTMLElement | null;
  const fr = fe?.getBoundingClientRect();
  const k = fr && fe && fe.clientHeight ? fr.height / fe.clientHeight : 1;
  const off = fr?.top ?? 0;
  return { top: off + r.top * k, bottom: off + r.bottom * k };
}

function parsePdf(cfi: string) {
  const m = /^pdf:(\d+):(\d+):(\d+)$/.exec(cfi);
  return m ? { index: +m[1]!, start: +m[2]!, end: +m[3]! } : null;
}

/** Character offset of (node, offset) within the text of `root`. */
function textOffset(root: Node, node: Node, offset: number) {
  const r = root.ownerDocument!.createRange();
  r.selectNodeContents(root);
  r.setEnd(node, offset);
  return r.toString().length;
}

/** The (text node, offset) at character position `at` within `root`. */
function textPoint(root: Node, at: number): [Node, number] | null {
  const w = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n: Node | null, left = at, last: Node | null = null;
  while ((n = w.nextNode())) {
    const len = n.textContent?.length ?? 0;
    if (left <= len) return [n, left];
    left -= len; last = n;
  }
  return last ? [last, last.textContent?.length ?? 0] : null;
}

/** Paint a PDF page's highlights with the browser's CSS Custom Highlight API (nothing is added to the page DOM but a style). */
function paintPdfDoc(doc: Document, items: Highlight[]) {
  const win = doc.defaultView as any;
  const layer = doc.querySelector(".textLayer");
  if (!win?.CSS?.highlights || !win.Highlight || !layer) return;
  if (!doc.getElementById("hl-style")) {
    const st = doc.createElement("style");
    st.id = "hl-style";
    st.textContent = (Object.keys(HL_COLORS) as HlColor[]).map((c) => `::highlight(hl-${c}){background-color:${HL_COLORS[c]}77;color:transparent}`).join("\n");
    doc.head.appendChild(st);
  }
  for (const c of Object.keys(HL_COLORS) as HlColor[]) {
    const ranges: Range[] = [];
    for (const h of items) {
      const p = parsePdf(h.cfi);
      if (!p || h.color !== c) continue;
      const a = textPoint(layer, p.start), b = textPoint(layer, p.end);
      if (!a || !b) continue;
      const r = doc.createRange();
      try { r.setStart(a[0], a[1]); r.setEnd(b[0], b[1]); ranges.push(r); } catch { /* text layer changed */ }
    }
    if (ranges.length) win.CSS.highlights.set(`hl-${c}`, new win.Highlight(...ranges)); else win.CSS.highlights.delete(`hl-${c}`);
  }
}

export type HighlightsApi = ReturnType<typeof useHighlights>;
