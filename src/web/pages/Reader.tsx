import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { makeBook } from "../../../vendor/foliate-js/view.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, notifyUnauthorized, type BundleLink } from "../lib/api";
import { hardenBook } from "../lib/harden";
import { Overlayer } from "../../../vendor/foliate-js/overlayer.js";
import { compare as compareCfi } from "../../../vendor/foliate-js/epubcfi.js";
import { HL_COLORS, HL_NAMES, type Highlight, type HlColor, type Selection } from "../lib/highlights";

// ---------- settings ----------
type ThemeName = "dark" | "black" | "sepia" | "light";
const THEMES: Record<ThemeName, { bg: string; fg: string; label: string }> = {
  light: { bg: "#ffffff", fg: "#1f2937", label: "Light" },
  sepia: { bg: "#f4ecd8", fg: "#433422", label: "Sepia" },
  dark: { bg: "#1b2333", fg: "#dbe3ef", label: "Dark" },
  black: { bg: "#000000", fg: "#b8bcc4", label: "Black" },
};
const FONTS = {
  book: { label: "Book default", css: "" },
  serif: { label: "Serif", css: "Georgia, 'Iowan Old Style', 'Times New Roman', serif" },
  sans: { label: "Sans", css: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" },
} as const;
const MARGINS = {
  narrow: { label: "Narrow", gap: "3%", max: "1000px" },
  medium: { label: "Medium", gap: "6%", max: "760px" },
  wide: { label: "Wide", gap: "12%", max: "620px" },
} as const;

interface Settings {
  theme: ThemeName; font: keyof typeof FONTS; size: number; lineHeight: number;
  justify: boolean; margin: keyof typeof MARGINS; flow: "paginated" | "scrolled"; animated: boolean; autoHide: boolean;
  pdfSpread: "auto" | "single"; // PDFs: two-page spreads on wide screens, or always one page
}
const DEFAULTS: Settings = {
  theme: "dark", font: "book", size: 100, lineHeight: 1.6, justify: false, margin: "medium", flow: "paginated", animated: true, autoHide: true, pdfSpread: "auto",
};
const loadSettings = (): Settings => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem("reader.settings") || "{}") }; }
  catch { return DEFAULTS; }
};

const contentCss = (s: Settings) => {
  const t = THEMES[s.theme];
  const f = FONTS[s.font].css;
  return `
    html{color:${t.fg} !important;background:${t.bg} !important;font-size:${s.size}% !important}
    a{color:inherit}
    ${f ? `body, body *:not(pre):not(code):not(tt){font-family:${f} !important}` : ""}
    p,li,blockquote,dd{line-height:${s.lineHeight} !important}
    ${s.justify ? "p{text-align:justify !important;hyphens:auto;-webkit-hyphens:auto}" : ""}
  `;
};

function applySettings(view: any, s: Settings) {
  const r = view?.renderer;
  if (!r) return;
  r.setStyles?.(contentCss(s));
  if (view.isFixedLayout) return; // PDFs/comics: pages are images, layout options don't apply
  const m = MARGINS[s.margin];
  r.setAttribute("flow", s.flow);
  r.setAttribute("gap", m.gap);
  r.setAttribute("max-inline-size", m.max);
  if (s.animated) r.setAttribute("animated", ""); else r.removeAttribute("animated");
}

const deviceName = () => {
  const ua = navigator.userAgent;
  return /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "Browser";
};

interface TocItem { label: string; href: string; subitems?: TocItem[] }
interface Bookmark { page: number | null; pageTotal: number | null; id: string; locator: string; percent: number; label: string | null; excerpt: string | null; createdAt: number }
const toTarget = (loc: string) => (loc.startsWith("idx:") ? Number(loc.slice(4)) : loc);
interface Info { chapter?: string; chapterHref?: string; page?: string; pageNum?: number; pageTotal?: number }

export default function Reader() {
  const { id } = useParams();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<any>(null);

  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [dl, setDl] = useState(0);
  const [title, setTitle] = useState("");
  const [fixed, setFixed] = useState(false);
  const [percent, setPercent] = useState(0);
  const [info, setInfo] = useState<Info>({});
  const [scrub, setScrub] = useState<number | null>(null);
  const scrubbing = useRef(false);
  const blobRef = useRef<{ id: string; blob: Blob } | null>(null); // keep the file so re-opening (layout change) doesn't re-download
  const lastLoc = useRef<{ id: string; locator: string } | null>(null);
  const turnDir = useRef<1 | -1 | 0>(0); // direction of the page turn in flight, for the slide animation
  const cur = useRef<{ page?: number; pageTotal?: number; locator: string; percent: number; excerpt: string; chapter?: string; tol: number } | null>(null);
  const [format, setFormat] = useState("");
  const tocList = useRef<HTMLDivElement>(null);
  const [gotoVal, setGotoVal] = useState("");
  const [tab, setTab] = useState<"toc" | "marks" | "hl">("toc");
  // highlights & notes (reflowable books only: PDFs have no text ranges to anchor to)
  const [sel, setSel] = useState<Selection | null>(null);
  const [activeHl, setActiveHl] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const hlRef = useRef<Highlight[]>([]);
  const hlIndex = useRef(new Map<string, number>()); // highlight id -> section index
  const hlDrawn = useRef(new Map<string, string>()); // highlight id -> cfi currently painted
  const qc = useQueryClient();
  const [toc, setToc] = useState<TocItem[]>([]);
  const [ui, setUi] = useState(true);
  const [panel, setPanel] = useState<null | "toc" | "settings">(null);
  const [toast, setToast] = useState("");
  const [jumpBack, setJumpBack] = useState<{ cfi?: string; percent: number } | null>(null);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const settingsRef = useRef(settings);
  const set = (p: Partial<Settings>) => setSettings((s) => ({ ...s, ...p }));
  const t = THEMES[settings.theme];

  // persist + apply settings
  useEffect(() => {
    settingsRef.current = settings;
    localStorage.setItem("reader.settings", JSON.stringify(settings));
    applySettings(viewRef.current, settings);
  }, [settings]);

  // auto-hide chrome after a few idle seconds (overlays, so the page never re-flows)
  useEffect(() => {
    if (!ui || panel || state !== "ready" || !settings.autoHide) return;
    const h = window.setTimeout(() => setUi(false), 4000);
    return () => clearTimeout(h);
  }, [ui, panel, state, percent, scrub, settings.autoHide]);

  useEffect(() => {
    if (panel !== "toc" || tab !== "toc") return;
    const list = tocList.current;
    const el = list?.querySelector<HTMLElement>("[data-active]");
    if (list && el) list.scrollTop = el.offsetTop - list.clientHeight / 2 + el.clientHeight / 2;
  }, [panel, tab]);

  useEffect(() => {
    if (!toast) return;
    const h = window.setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(h);
  }, [toast]);
  useEffect(() => {
    if (!jumpBack) return;
    const h = window.setTimeout(() => setJumpBack(null), 20000);
    return () => clearTimeout(h);
  }, [jumpBack]);

  const markJump = useCallback(() => {
    const v = viewRef.current;
    if (!v?.lastLocation) return;
    setJumpBack({ cfi: v.lastLocation.cfi, percent: v.lastLocation.fraction ?? 0 });
  }, []);

  // ---------- open book + progress sync ----------
  useEffect(() => {
    let disposed = false;
    let pending: { locator: string; percent: number; updatedAt: number } | null = null;
    let timer: number | undefined;
    let selTimer: number | undefined;

    const flush = (keepalive = false) => {
      if (!pending) return;
      const body = JSON.stringify({ ...pending, device: deviceName() });
      pending = null;
      clearTimeout(timer);
      fetch(`/api/progress/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body, keepalive }).then((r) => { if (r.status === 401) notifyUnauthorized(); }).catch(() => {});
    };
    const onHidden = () => { if (document.visibilityState === "hidden") flush(true); };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onHidden);

    // Diagnostics: if opening stalls (seen on iOS), say where instead of spinning forever.
    let stage = "starting";
    let watchdog = 0;
    const step = (name: string) => { // restart the stall timer at every stage (and on every download chunk)
      stage = name;
      clearTimeout(watchdog);
      watchdog = window.setTimeout(() => {
        if (!disposed) { setError(`The book stalled while ${stage}. Please report this (device, browser, book format).`); setState("error"); }
      }, 30000);
    };
    step("starting");
    setState("loading");
    setError("");
    setPercent(0); setInfo({}); setToc([]); setJumpBack(null); // moving to another volume re-uses this screen
    cur.current = null; setDl(0); setTitle("");
    (async () => {
      try {
        step("downloading");
        const bc = blobRef.current;
        const cached = bc && bc.id === id ? bc.blob : null;
        const [{ book }, { progress }, res] = await Promise.all([
          api(`/api/books/${id}`),
          api(`/api/progress/${id}`),
          cached ? Promise.resolve(null) : fetch(`/files/${id}`),
        ]);
        if (disposed) return;
        if (res?.status === 401) notifyUnauthorized();
        if (res && !res.ok) throw new Error("Could not download the book");
        setTitle(book.title);

        let blob: Blob;
        if (cached) blob = cached;
        else {
          // stream the download so we can show progress
          const total = Number(res!.headers.get("content-length")) || book.sizeBytes || 0;
          const reader = res!.body!.getReader();
          const chunks: Uint8Array[] = [];
          let got = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value); got += value.length; step("downloading");
            if (total) setDl(Math.min(got / total, 1));
            if (disposed) { reader.cancel(); return; }
          }
          blob = new Blob(chunks as BlobPart[]);
          blobRef.current = { id: id!, blob };
        }

        if (disposed) return;
        const view: any = document.createElement("foliate-view");
        view.style.cssText = "display:block;width:100%;height:100%";
        host.current!.append(view);
        viewRef.current = view;
        step("reading the book file");
        const bk = await makeBook(new File([blob], `${book.title}.${book.format}`));
        if (book.format === "pdf" && settingsRef.current.pdfSpread === "single") bk.rendition = { ...(bk.rendition ?? {}), spread: "none" };
        hardenBook(bk); // untrusted uploads: strip scripts and active content from every page
        step("preparing the reader");
        await view.open(bk);
        if (disposed) return;
        // remember which way each page turn goes so the turn can be animated
        for (const [name, dir] of [["goLeft", -1], ["goRight", 1], ["next", 1], ["prev", -1]] as const) {
          const orig = view[name].bind(view);
          view[name] = (...a: unknown[]) => { turnDir.current = dir; return orig(...a); };
        }
        setFixed(!!view.isFixedLayout);
        setFormat(book.format);
        setToc(view.book.toc ?? []);
        applySettings(view, settingsRef.current);

        hlDrawn.current.clear(); hlIndex.current.clear();
        if (!view.isFixedLayout) {
          view.addEventListener("draw-annotation", (e: CustomEvent) => {
            const { draw, annotation } = e.detail;
            draw(Overlayer.highlight, { color: HL_COLORS[annotation.color as HlColor] ?? HL_COLORS.yellow });
          });
          // each time a chapter is (re)rendered, paint the highlights that live in it
          view.addEventListener("create-overlay", (e: CustomEvent) => {
            for (const h of hlRef.current) if (hlIndex.current.get(h.id) === e.detail.index) view.addAnnotation({ value: h.cfi, color: h.color }).catch(() => {});
          });
          view.addEventListener("show-annotation", (e: CustomEvent) => {
            const h = hlRef.current.find((x) => x.cfi === e.detail.value);
            if (h) setActiveHl(h.id);
          });
        }

        view.addEventListener("external-link", (e: CustomEvent) => {
          e.preventDefault(); // replace the library's default window.open (which keeps window.opener)
          try {
            const u = new URL(e.detail.href_, location.href);
            if (["http:", "https:", "mailto:"].includes(u.protocol)) window.open(u.href, "_blank", "noopener,noreferrer");
          } catch { /* not a link we can open */ }
        });
        view.addEventListener("relocate", (e: CustomEvent) => {
          const d = e.detail;
          const p = Math.min(Math.max(d.fraction ?? 0, 0), 1);
          if (!scrubbing.current) setPercent(p);
          const locator: string = d.cfi || `idx:${d.section?.current ?? 0}`;
          const isPdf = book.format === "pdf";
          let pageNum: number | undefined = isPdf ? (d.section ? d.section.current + 1 : undefined) : (d.location ? d.location.current + 1 : undefined);
          const pageTotal: number | undefined = isPdf ? d.section?.total : d.location?.total;
          // two pages on screen (a spread)? show both numbers: pages pair up as (1) (2,3) (4,5) ...
          let pageLabel = pageNum ? `${isPdf ? "Page" : "≈ Page"} ${pageNum} / ${pageTotal}` : undefined;
          if (isPdf && view.isFixedLayout && pageNum && pageTotal) {
            const shown = (view.renderer.getContents?.() ?? []).filter((c: any) => {
              const fe = c.doc?.defaultView?.frameElement as HTMLElement | null;
              return fe && fe.offsetWidth > 0 && getComputedStyle(fe).display !== "none";
            }).length;
            if (shown >= 2) {
              const left = pageNum % 2 === 0 ? pageNum : pageNum - 1;
              pageNum = left;
              pageLabel = `Pages ${left}–${Math.min(left + 1, pageTotal)} / ${pageTotal}`;
            }
          }
          lastLoc.current = { id: id!, locator };
          const dir = turnDir.current;
          turnDir.current = 0;
          if (dir && view.isFixedLayout && settingsRef.current.animated && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
            view.renderer.animate?.(
              [{ transform: `translateX(${dir * 32}px)`, opacity: 0.2 }, { transform: "translateX(0)", opacity: 1 }],
              { duration: 260, easing: "cubic-bezier(.2,.7,.2,1)" },
            );
          }
          cur.current = {
            page: pageNum, pageTotal,
            locator, percent: p, chapter: d.tocItem?.label?.trim(),
            excerpt: (d.range?.toString?.() ?? "").replace(/\s+/g, " ").trim().slice(0, 140),
            tol: Math.max(d.location?.total ? 1 / d.location.total : 0.004, 0.001),
          };
          setInfo({
            chapter: d.tocItem?.label?.trim(),
            chapterHref: d.tocItem?.href,
            pageNum, pageTotal,
            page: pageLabel,
          });
          pending = { locator, percent: p, updatedAt: Math.floor(Date.now() / 1000) };
          clearTimeout(timer);
          timer = window.setTimeout(() => flush(), 8000);
        });

        view.addEventListener("load", (e: CustomEvent) => {
          const doc: Document = e.detail.doc;
          if (!view.isFixedLayout) {
            const index: number = e.detail.index;
            doc.addEventListener("selectionchange", () => {
              clearTimeout(selTimer);
              selTimer = window.setTimeout(() => {
                const s = doc.getSelection();
                const text = s?.toString().replace(/\s+/g, " ").trim() ?? "";
                if (!s || s.isCollapsed || !text) { setSel(null); return; }
                try { setSel({ cfi: view.getCFI(index, s.getRangeAt(0)), text: text.slice(0, 2000), doc }); } catch { setSel(null); }
              }, 200);
            });
          }
          if (view.isFixedLayout) {
            let sx = 0, sy = 0;
            doc.addEventListener("touchstart", (ev) => { sx = ev.touches[0]!.clientX; sy = ev.touches[0]!.clientY; }, { passive: true });
            doc.addEventListener("touchend", (ev) => {
              const dx = ev.changedTouches[0]!.clientX - sx, dy = ev.changedTouches[0]!.clientY - sy;
              if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? view.next() : view.prev());
            }, { passive: true });
          }
          doc.addEventListener("click", (ev: MouseEvent) => {
            if ((ev.target as HTMLElement).closest?.("a")) return;
            if (doc.getSelection()?.toString()) return; // user is selecting text
            // Paginated books render as one very wide strip scrolled inside the view, so measure the
            // tap against the visible view, translating from the frame's own coordinates.
            const fe = doc.defaultView?.frameElement as HTMLElement | null;
            const fr = fe?.getBoundingClientRect();
            const vr = view.getBoundingClientRect();
            const scale = fr && fe && fe.clientWidth ? fr.width / fe.clientWidth : 1;
            const x = (fr ? fr.left + ev.clientX * scale : ev.clientX) - vr.left;
            const w = vr.width || 1;
            const scrolled = settingsRef.current.flow === "scrolled" && !view.isFixedLayout;
            if (!scrolled && x < w * 0.25) view.goLeft();
            else if (!scrolled && x > w * 0.75) view.goRight();
            else { setPanel(null); setUi((v) => !v); }
          });
        });

        const ll = lastLoc.current;
        const resume = ll && ll.id === id ? ll.locator : undefined; // reopening after a layout change
        const loc: string | undefined = resume ?? progress?.locator;
        step("rendering the first page");
        try {
          await view.init({ lastLocation: loc?.startsWith("idx:") ? Number(loc.slice(4)) : loc, showTextStart: !loc });
        } catch {
          await view.init({ showTextStart: true });
        }
        if (disposed) return;
        clearTimeout(watchdog);
        setState("ready");
        if (!resume && progress && progress.percent > 0.01) {
          const when = progress.device && progress.device !== deviceName() ? ` from ${progress.device}` : "";
          setToast(`Resumed at ${Math.round(progress.percent * 100)}%${when}`);
        }
      } catch (e: any) {
        clearTimeout(watchdog);
        if (!disposed) { setError(`${e?.message || "Failed to open book"} (while ${stage})`); setState("error"); }
      }
    })();

    const onKey = (e: KeyboardEvent) => {
      const v = viewRef.current;
      if (!v) return;
      const t = e.target as HTMLElement | null;
      const typing = !!t?.closest?.("input, textarea, select, [contenteditable=true]");
      const onControl = !!t?.closest?.("button, a");
      if (e.key !== "Escape" && (typing || e.altKey || e.ctrlKey || e.metaKey || (onControl && (e.key === " " || e.key === "Enter")))) return;
      if (e.key === "ArrowLeft") v.goLeft();
      else if (e.key === "ArrowRight") v.goRight();
      else if (e.key === "PageDown" || e.key === " ") { e.preventDefault(); v.next(); }
      else if (e.key === "PageUp") { e.preventDefault(); v.prev(); }
      else if (e.key === "Home") v.goToFraction(0);
      else if (e.key === "End") v.goToFraction(1);
      else if (e.key === "Escape") setPanel(null);
      else if (e.key === "t") setPanel((p) => (p === "toc" ? null : "toc"));
    };
    window.addEventListener("keydown", onKey);

    return () => {
      disposed = true;
      clearTimeout(watchdog);
      clearTimeout(selTimer);
      setSel(null); setActiveHl(null);
      flush(true);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onHidden);
      window.removeEventListener("keydown", onKey);
      viewRef.current?.close?.();
      viewRef.current?.remove();
      viewRef.current = null;
    };
  }, [id, settings.pdfSpread]);

  // ---------- next volume (when this book is part of a bundle or series) ----------
  const groupsQ = useQuery({ queryKey: ["bundle-for", id], queryFn: () => api<{ groups: BundleLink[] }>(`/api/bundles/for-book/${id}`), retry: false });
  const grp = groupsQ.data?.groups.find((g) => g.ref === params.get("bundle")) ?? groupsQ.data?.groups[0];
  const nextVol = grp?.nextId ? { id: grp.nextId, ref: grp.ref, title: grp.nextTitle, label: grp.nextLabel } : null;

  // ---------- bookmarks ----------
  const marksQ = useQuery({
    queryKey: ["bookmarks", id],
    queryFn: () => api<{ bookmarks: Bookmark[] }>(`/api/bookmarks?bookId=${id}`),
  });
  const marks = marksQ.data?.bookmarks ?? [];
  const reloadMarks = () => qc.invalidateQueries({ queryKey: ["bookmarks", id] });
  const isPdf = format === "pdf";
  const pageWord = isPdf ? "Page" : "≈ Page";
  const here = marks.filter((m) => isPdf && m.page && cur.current?.page ? m.page === cur.current.page : m.locator === cur.current?.locator || Math.abs(m.percent - percent) <= (cur.current?.tol ?? 0.004));
  const isMarked = here.length > 0;
  const addMark = useMutation({
    mutationFn: () => api("/api/bookmarks", { method: "POST", json: {
      bookId: id, locator: cur.current!.locator, percent: cur.current!.percent,
      label: cur.current!.chapter, excerpt: cur.current!.excerpt,
      page: cur.current!.page, pageTotal: cur.current!.pageTotal } }),
    onSuccess: () => { reloadMarks(); setToast("Bookmark added"); },
    onError: () => setToast("Couldn't save the bookmark. Check your connection."),
  });
  const delMark = useMutation({
    mutationFn: (ids: string[]) => Promise.all(ids.map((x) => api(`/api/bookmarks/${x}`, { method: "DELETE" }))),
    onSuccess: () => { reloadMarks(); setToast("Bookmark removed"); },
    onError: () => setToast("Couldn't remove the bookmark. Check your connection."),
  });
  // ---------- highlights & notes ----------
  const hlQ = useQuery({
    queryKey: ["highlights", id], queryFn: () => api<{ highlights: Highlight[] }>(`/api/highlights?bookId=${id}`),
    enabled: !fixed && state === "ready", retry: false,
  });
  const hlList = hlQ.data?.highlights ?? [];
  hlRef.current = hlList;
  const hlSorted = [...hlList].sort((a, b) => { try { return compareCfi(a.cfi, b.cfi); } catch { return a.createdAt - b.createdAt; } });
  const reloadHl = () => qc.invalidateQueries({ queryKey: ["highlights", id] });
  const hlFail = () => setToast("Couldn't save the highlight. Check your connection.");
  const addHl = useMutation({
    mutationFn: (v: { cfi: string; text: string; color: HlColor }) => api<{ highlight: Highlight }>("/api/highlights", { method: "POST", json: { bookId: id, ...v } }),
    onSuccess: () => { sel?.doc.getSelection()?.removeAllRanges(); setSel(null); reloadHl(); },
    onError: hlFail,
  });
  const addHlWithNote = useMutation({
    mutationFn: (v: { cfi: string; text: string }) => api<{ highlight: Highlight }>("/api/highlights", { method: "POST", json: { bookId: id, color: "yellow", ...v } }),
    onSuccess: ({ highlight }) => { sel?.doc.getSelection()?.removeAllRanges(); setSel(null); reloadHl(); setActiveHl(highlight.id); },
    onError: hlFail,
  });
  const patchHl = useMutation({
    mutationFn: (v: { id: string; color?: HlColor; note?: string }) => api(`/api/highlights/${v.id}`, { method: "PATCH", json: { color: v.color, note: v.note } }),
    onSuccess: () => reloadHl(),
    onError: hlFail,
  });
  const delHl = useMutation({
    mutationFn: (hid: string) => api(`/api/highlights/${hid}`, { method: "DELETE" }),
    onSuccess: () => { setActiveHl(null); reloadHl(); },
    onError: () => setToast("Couldn't remove the highlight. Check your connection."),
  });
  const active = hlList.find((h) => h.id === activeHl) ?? null;
  useEffect(() => { setNoteDraft(active?.note ?? ""); }, [activeHl]); // eslint-disable-line react-hooks/exhaustive-deps

  // keep what is painted on the page in step with the saved list
  useEffect(() => {
    const view = viewRef.current;
    if (state !== "ready" || !view || view.isFixedLayout) return;
    const wanted = new Set(hlList.map((h) => h.id));
    for (const [hid, cfi] of hlDrawn.current) {
      if (wanted.has(hid)) continue;
      view.deleteAnnotation({ value: cfi })?.catch?.(() => {});
      hlDrawn.current.delete(hid); hlIndex.current.delete(hid);
    }
    let stale = false;
    (async () => {
      for (const h of hlList) {
        try {
          const r = await view.resolveNavigation(h.cfi);
          if (stale) return;
          hlIndex.current.set(h.id, r.index);
          await view.addAnnotation({ value: h.cfi, color: h.color });
          hlDrawn.current.set(h.id, h.cfi);
        } catch { /* a highlight that no longer resolves is simply not painted */ }
      }
    })();
    return () => { stale = true; };
  }, [hlList, state]);

  const toggleBookmark = () => {
    if (isMarked) delMark.mutate(here.map((m) => m.id));
    else if (cur.current) addMark.mutate();
  };
  const goPage = (e: React.FormEvent) => {
    e.preventDefault();
    const total = info.pageTotal, n = Math.round(Number(gotoVal));
    if (!total || !Number.isFinite(n) || n < 1) return;
    const page = Math.min(n, total);
    markJump();
    if (isPdf) viewRef.current?.goTo(page - 1); else viewRef.current?.goToFraction((page - 1) / total);
    setGotoVal(""); setPanel(null);
  };
  const openMark = (m: Bookmark) => { markJump(); viewRef.current?.goTo(toTarget(m.locator)); setPanel(null); };

  // ---------- actions ----------
  const shown = scrub ?? percent;
  const commitSeek = () => {
    if (scrub === null) return;
    markJump();
    viewRef.current?.goToFraction(scrub);
    setPercent(scrub);
    scrubbing.current = false;
    setScrub(null);
  };
  const goto = (href: string) => { markJump(); viewRef.current?.goTo(href); setPanel(null); };
  const back = () => {
    if (!jumpBack) return;
    if (jumpBack.cfi) viewRef.current?.goTo(jumpBack.cfi); else viewRef.current?.goToFraction(jumpBack.percent);
    setJumpBack(null);
  };
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.();
  };
  const onMouseMove = (e: React.MouseEvent) => {
    const h = window.innerHeight;
    if (!ui && (e.clientY < 70 || e.clientY > h - 90)) setUi(true);
  };

  // ---------- render ----------
  const chromeStyle = { background: `${t.bg}f0`, color: t.fg, borderColor: `${t.fg}22` };
  const btn = "rounded-md px-2.5 py-1.5 text-sm hover:bg-black/10 active:bg-black/20";
  const renderToc = (items: TocItem[], depth = 0): React.ReactNode =>
    items.map((i, k) => {
      const active = !!info.chapterHref && i.href === info.chapterHref;
      return (
        <div key={`${depth}-${k}`}>
          <button
            className={`block w-full py-2 pr-3 text-left text-sm leading-snug hover:text-sky-400 ${active ? "font-semibold text-sky-400" : ""}`}
            style={{ paddingLeft: 12 + depth * 14 }} onClick={() => goto(i.href)}
            data-active={active ? "true" : undefined}
          >{i.label}</button>
          {i.subitems && renderToc(i.subitems, depth + 1)}
        </div>
      );
    });
  const seg = (active: boolean) =>
    `flex-1 rounded-md border px-2 py-1.5 text-sm ${active ? "border-sky-500 bg-sky-500/15" : "border-current/20"}`;

  return (
    <div className="fixed inset-0 overflow-clip" style={{ background: t.bg, color: t.fg }} onMouseMove={onMouseMove}>
      {/* page area — never resizes when chrome toggles */}
      <div ref={host} className="absolute inset-x-0" style={{ top: "env(safe-area-inset-top)", bottom: 26 }}>
        {state === "loading" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 opacity-80">
            <div>{dl > 0 && dl < 1 ? `Downloading… ${Math.round(dl * 100)}%` : "Opening book…"}</div>
            <div className="h-1 w-48 overflow-hidden rounded bg-current/20"><div className="h-1 bg-sky-500 transition-all" style={{ width: `${dl * 100}%` }} /></div>
          </div>
        )}
        {state === "error" && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-red-500">{error}</div>}
      </div>

      {isMarked && state === "ready" && (
        <div className="pointer-events-none absolute right-5 z-10 h-7 w-3.5 bg-sky-500"
             style={{ top: "env(safe-area-inset-top)", clipPath: "polygon(0 0,100% 0,100% 100%,50% 75%,0 100%)" }} />
      )}

      {/* always-visible slim footer */}
      <div className="absolute inset-x-0 bottom-0 flex h-[26px] items-center justify-between gap-3 px-4 text-[11px] opacity-60"
           style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        <span className="min-w-0 truncate">{info.chapter ?? title}</span>
        <span className="shrink-0">{Math.round(percent * 100)}%</span>
      </div>

      {/* side buttons for mouse users */}
      {state === "ready" && (
        <>
          <button aria-label="Previous page" onClick={() => viewRef.current?.goLeft()}
            className="absolute left-1 top-1/2 hidden -translate-y-1/2 rounded-full px-3 py-5 text-2xl opacity-0 transition hover:opacity-70 md:block">‹</button>
          <button aria-label="Next page" onClick={() => viewRef.current?.goRight()}
            className="absolute right-1 top-1/2 hidden -translate-y-1/2 rounded-full px-3 py-5 text-2xl opacity-0 transition hover:opacity-70 md:block">›</button>
        </>
      )}

      {/* top bar */}
      <div className={`absolute inset-x-0 top-0 z-20 flex items-center gap-1 border-b px-2 py-2 backdrop-blur transition-all duration-200 ${ui ? "translate-y-0 opacity-100" : "pointer-events-none invisible -translate-y-full opacity-0"}`}
           style={{ ...chromeStyle, paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}>
        <button className={btn} onClick={() => nav(`/book/${id}`)} aria-label="Back to book">←</button>
        <span className="min-w-0 flex-1 truncate px-1 text-sm font-medium">{title}</span>
        <button className={`${btn} ${isMarked ? "text-sky-400" : ""}`} onClick={toggleBookmark} disabled={state !== "ready"} aria-label={isMarked ? "Remove bookmark" : "Add bookmark"}>{isMarked ? "★" : "☆"}</button>
        <button className={btn} onClick={() => { setTab("toc"); setPanel(panel === "toc" ? null : "toc"); }} aria-label="Contents and bookmarks">☰</button>
        <button className={btn} onClick={() => setPanel(panel === "settings" ? null : "settings")} aria-label="Display settings">Aa</button>
        {document.fullscreenEnabled && <button className={`${btn} hidden md:block`} onClick={toggleFullscreen} aria-label="Fullscreen">⛶</button>}
      </div>

      {/* bottom bar: seek */}
      <div className={`absolute inset-x-0 bottom-0 z-20 border-t px-3 pt-2 backdrop-blur transition-all duration-200 ${ui ? "translate-y-0 opacity-100" : "pointer-events-none invisible translate-y-full opacity-0"}`}
           style={{ ...chromeStyle, paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}>
        <div className="mb-1 flex justify-between gap-3 text-xs opacity-80">
          <span className="min-w-0 truncate">{info.chapter ?? ""}</span>
          <span className="shrink-0 tabular-nums">{info.page ? `${info.page} · ` : ""}{(shown * 100).toFixed(scrub !== null ? 1 : 0)}%</span>
        </div>
        <div className="flex items-center gap-1">
          <button className={`${btn} text-lg`} aria-label="Previous page" onClick={() => viewRef.current?.goLeft()}>‹</button>
          <div className="relative min-w-0 flex-1">
          {marks.map((m) => (
            <span key={m.id} className="pointer-events-none absolute top-0.5 h-2 w-1 -translate-x-1/2 rounded-sm bg-amber-400" style={{ left: `calc(8px + (100% - 16px) * ${m.percent})` }} />
          ))}
          <input type="range" min={0} max={1000} step={1} value={Math.round(shown * 1000)} aria-label="Seek"
            className="h-7 w-full cursor-pointer accent-sky-500"
            onPointerDown={() => { scrubbing.current = true; }}
            onChange={(e) => { scrubbing.current = true; setScrub(Number(e.target.value) / 1000); }}
            onPointerUp={commitSeek} onKeyUp={commitSeek} onBlur={commitSeek} onPointerCancel={() => { scrubbing.current = false; setScrub(null); }} />
          </div>
          <button className={`${btn} text-lg`} aria-label="Next page" onClick={() => viewRef.current?.goRight()}>›</button>
        </div>
      </div>

      {nextVol && percent >= 0.97 && state === "ready" && (
        <button onClick={() => nav(`/read/${nextVol.id}?bundle=${encodeURIComponent(nextVol.ref)}`)}
          className="absolute right-4 z-30 max-w-[calc(100%-2rem)] rounded-full bg-accent px-4 py-2 text-sm font-medium text-white shadow-lg hover:bg-accent-hover"
          style={{ bottom: ui ? 116 : 44 }}>
          <span className="block truncate">Next: {nextVol.label ?? "next volume"}{nextVol.title ? ` — ${nextVol.title}` : ""} →</span>
        </button>
      )}

      {/* jump-back chip + toast */}
      {jumpBack && (
        <button onClick={back} className="absolute left-1/2 z-30 -translate-x-1/2 rounded-full bg-sky-600 px-4 py-2 text-sm text-white shadow-lg"
                style={{ bottom: ui ? 110 : 44 }}>↩ Back to {Math.round(jumpBack.percent * 100)}%</button>
      )}
      {toast && (
        <div className="pointer-events-none absolute left-1/2 top-16 z-30 -translate-x-1/2 rounded-full bg-black/75 px-4 py-2 text-sm text-white">{toast}</div>
      )}

      {/* selected text: pick a colour to highlight it, or add a note */}
      {sel && !panel && !active && (
        <div className="absolute inset-x-0 bottom-0 z-50 flex justify-center px-3" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          <div className="flex items-center gap-2 rounded-full border px-3 py-2 shadow-2xl" style={{ background: t.bg, color: t.fg, borderColor: `${t.fg}33` }}
               onPointerDown={(e) => e.preventDefault()} role="toolbar" aria-label="Highlight selected text">
            {HL_NAMES.map((c) => (
              <button key={c} className="h-8 w-8 rounded-full border-2 border-white/60 disabled:opacity-50" style={{ background: HL_COLORS[c] }} aria-label={`Highlight ${c}`}
                disabled={addHl.isPending || addHlWithNote.isPending} onClick={() => addHl.mutate({ cfi: sel.cfi, text: sel.text, color: c })} />
            ))}
            <button className="rounded-full px-3 py-1 text-sm font-medium" style={{ background: `${t.fg}1a` }} disabled={addHl.isPending || addHlWithNote.isPending}
              onClick={() => addHlWithNote.mutate({ cfi: sel.cfi, text: sel.text })}>Note</button>
          </div>
        </div>
      )}

      {/* a tapped highlight: change colour, edit the note, or remove it */}
      {active && (
        <>
          <div className="absolute inset-0 z-40 bg-black/40" onClick={() => setActiveHl(null)} />
          <section className="absolute inset-x-0 bottom-0 z-50 mx-auto w-full max-w-md space-y-3 rounded-t-2xl border p-4 shadow-2xl" role="dialog" aria-label="Highlight"
                   style={{ background: t.bg, color: t.fg, borderColor: `${t.fg}22`, paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}>
            {active.text && <p className="line-clamp-4 border-l-4 pl-3 text-sm leading-snug" style={{ borderColor: HL_COLORS[active.color] }}>{active.text}</p>}
            <div className="flex items-center gap-2">
              {HL_NAMES.map((c) => (
                <button key={c} className={`h-8 w-8 rounded-full border-2 ${active.color === c ? "border-sky-500" : "border-white/60"}`} style={{ background: HL_COLORS[c] }}
                  aria-label={`Change to ${c}`} aria-pressed={active.color === c} onClick={() => patchHl.mutate({ id: active.id, color: c })} />
              ))}
              <button className="ml-auto text-sm text-red-400 hover:underline" onClick={() => delHl.mutate(active.id)}>Remove</button>
            </div>
            <textarea className="min-h-24 w-full rounded border bg-transparent p-2 text-sm" style={{ borderColor: `${t.fg}44` }} placeholder="Add a note…" maxLength={2000}
              value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} />
            <div className="flex gap-2">
              <button className="rounded bg-sky-600 px-4 py-1.5 text-sm text-white disabled:opacity-50" disabled={patchHl.isPending || noteDraft === (active.note ?? "")}
                onClick={() => patchHl.mutate({ id: active.id, note: noteDraft })}>Save note</button>
              <button className="rounded px-4 py-1.5 text-sm" style={{ background: `${t.fg}1a` }} onClick={() => setActiveHl(null)}>Close</button>
            </div>
          </section>
        </>
      )}

      {/* panels */}
      {panel && <div className="absolute inset-0 z-30 bg-black/40" onClick={() => setPanel(null)} />}

      <aside className={`absolute inset-y-0 left-0 z-40 flex w-80 max-w-[85%] flex-col border-r shadow-2xl transition-transform duration-200 ${panel === "toc" ? "translate-x-0" : "invisible -translate-x-full"}`}
             style={{ background: t.bg, color: t.fg, borderColor: `${t.fg}22` }}>
        <div className="flex items-center justify-between border-b px-3 py-3" style={{ borderColor: `${t.fg}22` }}>
          <div className="flex gap-1">
            <button className={`${btn} ${tab === "toc" ? "font-semibold text-sky-400" : "opacity-70"}`} onClick={() => setTab("toc")}>Contents</button>
            <button className={`${btn} ${tab === "marks" ? "font-semibold text-sky-400" : "opacity-70"}`} onClick={() => setTab("marks")}>Bookmarks{marks.length ? ` (${marks.length})` : ""}</button>
            {!fixed && <button className={`${btn} ${tab === "hl" ? "font-semibold text-sky-400" : "opacity-70"}`} onClick={() => setTab("hl")}>Notes{hlList.length ? ` (${hlList.length})` : ""}</button>}
          </div>
          <button className={btn} onClick={() => setPanel(null)} aria-label="Close">✕</button>
        </div>
        {!!info.pageTotal && (
          <form onSubmit={goPage} className="flex items-center gap-2 border-b px-3 py-2 text-sm" style={{ borderColor: `${t.fg}22` }}>
            <span className="opacity-70">Go to {isPdf ? "page" : "≈ page"}</span>
            <input type="number" inputMode="numeric" min={1} max={info.pageTotal} value={gotoVal} onChange={(e) => setGotoVal(e.target.value)}
              placeholder={String(info.pageNum ?? "")} className="w-20 rounded border bg-transparent px-2 py-1" style={{ borderColor: `${t.fg}44` }} />
            <span className="opacity-60">/ {info.pageTotal}</span>
            <button className="ml-auto rounded bg-sky-600 px-3 py-1 text-white">Go</button>
          </form>
        )}
        <div ref={tocList} className="min-h-0 flex-1 overflow-y-auto py-1">
          {tab === "toc" ? (
            toc.length ? renderToc(toc) : <p className="p-4 text-sm opacity-60">This book has no table of contents.</p>
          ) : tab === "hl" ? (
            hlSorted.length ? hlSorted.map((h) => (
              <div key={h.id} className="flex items-start gap-1 border-b px-3 py-2.5" style={{ borderColor: `${t.fg}14` }}>
                <button className="min-w-0 flex-1 border-l-4 pl-2 text-left" style={{ borderColor: HL_COLORS[h.color] }} onClick={() => { markJump(); viewRef.current?.goTo(h.cfi); setPanel(null); }}>
                  {h.text && <div className="line-clamp-3 text-sm leading-snug">{h.text}</div>}
                  {h.note && <div className="mt-1 line-clamp-3 text-sm italic opacity-80">{h.note}</div>}
                </button>
                <button className="rounded px-2 py-1 text-sm opacity-60 hover:opacity-100" aria-label="Edit highlight" onClick={() => { setPanel(null); setActiveHl(h.id); }}>✎</button>
                <button className="rounded px-2 py-1 text-sm opacity-60 hover:text-red-400 hover:opacity-100" aria-label="Delete highlight" onClick={() => delHl.mutate(h.id)}>✕</button>
              </div>
            )) : <p className="p-4 text-sm opacity-60">No highlights yet. Select some text in the book to highlight it or add a note.</p>
          ) : marks.length ? marks.map((m) => (
            <div key={m.id} className="flex items-start gap-1 border-b px-3 py-2.5" style={{ borderColor: `${t.fg}14` }}>
              <button className="min-w-0 flex-1 text-left" onClick={() => openMark(m)}>
                <div className="flex justify-between gap-2 text-xs opacity-60">
                  <span className="truncate">{m.page ? `${pageWord} ${m.page}` : "Bookmark"}{m.label ? ` · ${m.label}` : ""}</span>
                  <span className="shrink-0">{Math.round(m.percent * 100)}% · {new Date(m.createdAt * 1000).toLocaleDateString()}</span>
                </div>
                {m.excerpt && <div className="mt-1 line-clamp-2 text-sm leading-snug">{m.excerpt}</div>}
              </button>
              <button className="rounded px-2 py-1 text-sm opacity-60 hover:text-red-400 hover:opacity-100" aria-label="Delete bookmark" onClick={() => delMark.mutate([m.id])}>✕</button>
            </div>
          )) : <p className="p-4 text-sm opacity-60">No bookmarks yet. Tap ☆ in the top bar to bookmark the current page.</p>}
        </div>
      </aside>

      <section className={`absolute inset-x-0 bottom-0 z-40 mx-auto max-h-[80vh] w-full max-w-md overflow-y-auto rounded-t-2xl border p-4 shadow-2xl transition-transform duration-200 ${panel === "settings" ? "translate-y-0" : "invisible translate-y-full"}`}
               style={{ background: t.bg, color: t.fg, borderColor: `${t.fg}22`, paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}>
        <div className="mb-3 flex items-center justify-between">
          <span className="font-medium">Display</span>
          <button className={btn} onClick={() => setPanel(null)} aria-label="Close">✕</button>
        </div>
        <div className="space-y-4 text-sm">
          <div>
            <div className="mb-1.5 opacity-60">Theme</div>
            <div className="grid grid-cols-4 gap-2">
              {(Object.keys(THEMES) as ThemeName[]).map((k) => (
                <button key={k} onClick={() => set({ theme: k })} aria-label={THEMES[k].label}
                  className={`rounded-lg border-2 py-2 text-xs ${settings.theme === k ? "border-sky-500" : "border-transparent"}`}
                  style={{ background: THEMES[k].bg, color: THEMES[k].fg, outline: `1px solid ${t.fg}33` }}>{THEMES[k].label}</button>
              ))}
            </div>
          </div>

          <label className="flex items-center justify-between">
            <span>Auto-hide toolbars</span>
            <input type="checkbox" className="h-5 w-5 accent-sky-500" checked={settings.autoHide} onChange={(e) => set({ autoHide: e.target.checked })} />
          </label>

          {fixed ? (
            <>
              {format === "pdf" && (
                <div>
                  <div className="mb-1.5 opacity-60">Page layout</div>
                  <div className="flex gap-2">
                    <button className={seg(settings.pdfSpread === "auto")} onClick={() => set({ pdfSpread: "auto" })}>Two pages on wide screens</button>
                    <button className={seg(settings.pdfSpread === "single")} onClick={() => set({ pdfSpread: "single" })}>Single page</button>
                  </div>
                </div>
              )}
              <label className="flex items-center justify-between">
                <span>Page-turn animation</span>
                <input type="checkbox" className="h-5 w-5 accent-sky-500" checked={settings.animated} onChange={(e) => set({ animated: e.target.checked })} />
              </label>
              <p className="opacity-60">PDFs and comics keep their original layout, so font and spacing options don't apply.</p>
            </>
          ) : (
            <>
              <div>
                <div className="mb-1.5 flex justify-between opacity-60"><span>Text size</span><span>{settings.size}%</span></div>
                <div className="flex items-center gap-2">
                  <span className="text-xs">A</span>
                  <input type="range" min={70} max={250} step={5} value={settings.size} onChange={(e) => set({ size: Number(e.target.value) })} className="min-w-0 flex-1 accent-sky-500" />
                  <span className="text-xl">A</span>
                </div>
              </div>
              <div>
                <div className="mb-1.5 opacity-60">Font</div>
                <div className="flex gap-2">
                  {(Object.keys(FONTS) as (keyof typeof FONTS)[]).map((k) => (
                    <button key={k} className={seg(settings.font === k)} style={{ fontFamily: FONTS[k].css || undefined }} onClick={() => set({ font: k })}>{FONTS[k].label}</button>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-1.5 flex justify-between opacity-60"><span>Line spacing</span><span>{settings.lineHeight.toFixed(1)}</span></div>
                <input type="range" min={1.2} max={2.2} step={0.1} value={settings.lineHeight} onChange={(e) => set({ lineHeight: Number(e.target.value) })} className="w-full accent-sky-500" />
              </div>
              <div>
                <div className="mb-1.5 opacity-60">Margins</div>
                <div className="flex gap-2">
                  {(Object.keys(MARGINS) as (keyof typeof MARGINS)[]).map((k) => (
                    <button key={k} className={seg(settings.margin === k)} onClick={() => set({ margin: k })}>{MARGINS[k].label}</button>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-1.5 opacity-60">Layout</div>
                <div className="flex gap-2">
                  <button className={seg(settings.flow === "paginated")} onClick={() => set({ flow: "paginated" })}>Pages</button>
                  <button className={seg(settings.flow === "scrolled")} onClick={() => set({ flow: "scrolled" })}>Scroll</button>
                </div>
              </div>
              <label className="flex items-center justify-between">
                <span>Justify text</span>
                <input type="checkbox" className="h-5 w-5 accent-sky-500" checked={settings.justify} onChange={(e) => set({ justify: e.target.checked })} />
              </label>
              <label className="flex items-center justify-between">
                <span>Page-turn animation</span>
                <input type="checkbox" className="h-5 w-5 accent-sky-500" checked={settings.animated} onChange={(e) => set({ animated: e.target.checked })} />
              </label>
              <button className="w-full rounded-md border border-current/20 py-2 opacity-70" onClick={() => setSettings(DEFAULTS)}>Reset to defaults</button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
