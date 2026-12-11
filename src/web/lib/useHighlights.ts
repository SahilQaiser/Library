import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { Overlayer } from "../../../vendor/foliate-js/overlayer.js";
import { compare as compareCfi } from "../../../vendor/foliate-js/epubcfi.js";
import { HL_COLORS, type Highlight, type HlColor, type Selection } from "./highlights";

/**
 * Highlights and notes for the open book (reflowable books only: fixed-layout pages have no text ranges).
 * The Reader hands each new foliate view to `bind`, and each rendered chapter to `watchDoc`.
 */
export function useHighlights({ bookId, viewRef, ready, fixed, onError }: {
  bookId: string | undefined; viewRef: MutableRefObject<any>; ready: boolean; fixed: boolean; onError: (message: string) => void;
}) {
  const qc = useQueryClient();
  const [sel, setSel] = useState<Selection | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const listRef = useRef<Highlight[]>([]);
  const indexOf = useRef(new Map<string, number>()); // highlight id -> section index
  const drawn = useRef(new Map<string, string>()); // highlight id -> cfi currently painted
  const selTimer = useRef<number | undefined>(undefined);

  const q = useQuery({
    queryKey: ["highlights", bookId], queryFn: () => api<{ highlights: Highlight[] }>(`/api/highlights?bookId=${bookId}`),
    enabled: !fixed && ready, retry: false,
  });
  const list = q.data?.highlights ?? [];
  listRef.current = list;
  const sorted = [...list].sort((a, b) => { try { return compareCfi(a.cfi, b.cfi); } catch { return a.createdAt - b.createdAt; } });
  const active = list.find((h) => h.id === activeId) ?? null;
  const reload = () => qc.invalidateQueries({ queryKey: ["highlights", bookId] });
  const saveFailed = () => onError("Couldn't save the highlight. Check your connection.");
  const clearSelection = () => { sel?.doc.getSelection()?.removeAllRanges(); setSel(null); };

  const add = useMutation({
    mutationFn: (v: { cfi: string; text: string; color: HlColor }) => api<{ highlight: Highlight }>("/api/highlights", { method: "POST", json: { bookId, ...v } }),
    onSuccess: () => { clearSelection(); reload(); },
    onError: saveFailed,
  });
  const addWithNote = useMutation({
    mutationFn: (v: { cfi: string; text: string }) => api<{ highlight: Highlight }>("/api/highlights", { method: "POST", json: { bookId, color: "yellow", ...v } }),
    onSuccess: ({ highlight }) => { clearSelection(); reload(); setActiveId(highlight.id); },
    onError: saveFailed,
  });
  const patch = useMutation({
    mutationFn: (v: { id: string; color?: HlColor; note?: string }) => api(`/api/highlights/${v.id}`, { method: "PATCH", json: { color: v.color, note: v.note } }),
    onSuccess: () => reload(),
    onError: saveFailed,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/highlights/${id}`, { method: "DELETE" }),
    onSuccess: () => { setActiveId(null); reload(); },
    onError: () => onError("Couldn't remove the highlight. Check your connection."),
  });

  useEffect(() => { setNoteDraft(active?.note ?? ""); }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  // keep what is painted on the page in step with the saved list
  useEffect(() => {
    const view = viewRef.current;
    if (!ready || !view || view.isFixedLayout) return;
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

  /** Call once for each new foliate view (reflowable books). */
  const bind = useCallback((view: any) => {
    drawn.current.clear(); indexOf.current.clear();
    if (view.isFixedLayout) return;
    view.addEventListener("draw-annotation", (e: CustomEvent) => {
      const { draw, annotation } = e.detail;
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
    if (view.isFixedLayout) return;
    doc.addEventListener("selectionchange", () => {
      clearTimeout(selTimer.current);
      selTimer.current = window.setTimeout(() => {
        const s = doc.getSelection();
        const text = s?.toString().replace(/\s+/g, " ").trim() ?? "";
        if (!s || s.isCollapsed || !text) { setSel(null); return; }
        try { setSel({ cfi: view.getCFI(index, s.getRangeAt(0)), text: text.slice(0, 2000), doc }); } catch { setSel(null); }
      }, 200);
    });
  }, []);

  /** Call when the view is torn down. */
  const reset = useCallback(() => { clearTimeout(selTimer.current); setSel(null); setActiveId(null); }, []);

  return { list, sorted, sel, active, setActiveId, noteDraft, setNoteDraft, add, addWithNote, patch, remove, bind, watchDoc, reset };
}

export type HighlightsApi = ReturnType<typeof useHighlights>;
