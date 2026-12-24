import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePageTitle } from "../lib/pageTitle";
import { useFocusTrap } from "../lib/useFocusTrap";
import { RIcon } from "../components/ReaderIcons";
import { confirmThen } from "../lib/dialog";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { makeBook } from "../../../vendor/foliate-js/view.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, notifyUnauthorized, type BundleLink } from "../lib/api";
import { hardenBook } from "../lib/harden";
import { readWithProgress } from "../lib/download";
import { THEMES, FONTS, MARGINS, DEFAULTS, loadSettings, applySettings, deviceName, reducedMotion, type Settings, type ThemeName } from "../lib/readerSettings";
import { HL_COLORS } from "../lib/highlights";
import { applyBookmarks, cancelQueuedBookmark, isLocal, runOrQueue, useOutbox } from "../lib/outbox";
import { queuedProgress, refreshStaleOffline, sendProgress } from "../lib/offline";
import { useAuth } from "../lib/auth";
import { StatusIcon } from "../components/StatusIcon";
import { lockEnabled, lockNow } from "../lib/appLock";
import { endReadingSession, noteReadingActivity, noteReadingProgress, useReadingTimer } from "../lib/readingTime";
import { useBookSearch } from "../lib/useBookSearch";
import { logBookSearch, useSearchLogging } from "../lib/research";
import { useHighlights } from "../lib/useHighlights";
import { useWakeLock } from "../lib/wakeLock";
import { makePin, paintPin, parsePin, wordAt, type PlaceMarker } from "../lib/placeMarker";
import HighlightUI from "../components/HighlightUI";
import SnapCrop, { type SnapPage } from "../components/SnapCrop";
import QuoteShare from "../components/QuoteShare";
import { PREFS_CHANGED, setPref } from "../lib/prefs";

interface TocItem { label: string; href: string; subitems?: TocItem[] }
interface Bookmark { page: number | null; pageTotal: number | null; id: string; locator: string; percent: number; label: string | null; excerpt: string | null; createdAt: number }
const toTarget = (loc: string) => (loc.startsWith("idx:") || loc.startsWith("sp:") ? Number(loc.slice(loc.indexOf(":") + 1)) : loc);
// Scanned books with two book pages on each PDF sheet can be shown one page at a time. The choice is kept per book, on this device.
const splitKey = (bookId: string) => `reader.split.${bookId}`;
const readSplit = (bookId: string): "on" | "off" | null => { const v = localStorage.getItem(splitKey(bookId)); return v === "on" || v === "off" ? v : null; };
interface Info { chapter?: string; chapterHref?: string; page?: string; pageNum?: number; pageTotal?: number }

/** True when most of the letters in the first part of the text are in a right-to-left script. */
function textIsRtl(text: string): boolean {
  const sample = text.slice(0, 3000);
  let rtl = 0, other = 0;
  for (const ch of sample) { if (RTL_SCRIPT.test(ch)) rtl++; else if (/\p{L}/u.test(ch)) other++; }
  return rtl >= 20 && rtl > other * 1.5;
}
const RTL_LANGS = new Set(["ar", "ur", "fa", "he", "ps", "sd", "ks", "ug", "yi", "dv", "ckb", "azb", "prs", "arz", "apc", "ary", "arb"]);
const RTL_SCRIPT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const RTL_NAMES = ["urdu", "arabic", "persian", "farsi", "dari", "hebrew", "pashto", "pushto", "sindhi", "kashmiri", "uyghur", "uighur", "yiddish", "dhivehi", "maldivian", "sorani", "kurdish (sorani)", "balochi", "punjabi (shahmukhi)", "shahmukhi", "اردو", "عربی", "عربي", "فارسی", "کشمیری", "عبرانی", "עברית"];
/** A language code ("ur", "ar-EG", "ks-Arab") or a name someone typed ("Urdu", "Kashmiri") that is written right to left. */
function isRtlLanguage(value: string): boolean {
  const v = value.trim().toLowerCase();
  if (RTL_NAMES.some((n) => v === n || v.startsWith(n + " ") || v.startsWith(n + ",") || v.startsWith(n + "/"))) return true;
  const [base = "", ...rest] = v.split(/[-_]/);
  return RTL_LANGS.has(base) || rest.includes("arab") || rest.includes("hebr");
}
/** Right-to-left by the book's language, or by its title when no language is given. */
function isRtlBook(bk: any, saved?: string | null): boolean {
  // the language recorded in the library (set or corrected by the uploader) beats whatever the file itself says
  const l = saved || bk.metadata?.language;
  const lang = String(Array.isArray(l) ? l[0] : l ?? "").toLowerCase();
  if (lang) return isRtlLanguage(lang);
  const t = bk.metadata?.title;
  return RTL_SCRIPT.test(typeof t === "string" ? t : Object.values(t ?? {}).join(" "));
}

/** A titled block of settings in the display sheet. */
function ReaderGroup({ title, line, children }: { title: string; line: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={title} className="space-y-3 border-t pt-3" style={{ borderColor: `${line}22` }}>
      <h3 className="text-xs font-bold uppercase tracking-wider opacity-60">{title}</h3>
      {children}
    </div>
  );
}

export default function Reader() {
  const { id } = useParams();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const { user } = useAuth();
  const isGuest = !!user?.guest; // a guest sees the reader only: no way back to a library they have no part of
  useReadingTimer(id);
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<any>(null);

  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [dl, setDl] = useState(0);
  const [title, setTitle] = useState("");
  const [authors, setAuthors] = useState<string[]>([]);
  usePageTitle(title);
  const [fixed, setFixed] = useState(false);
  const [splitTick, setSplitTick] = useState(0);
  const splitPref = useMemo(() => (id ? readSplit(id) : null), [id, splitTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const [offerSplit, setOfferSplit] = useState(false); // "this looks like a two-page scan" prompt
  const [libTwoPage, setLibTwoPage] = useState(false); // the library marks this book as a two-page scan
  const splitOn = splitPref === "on" || (splitPref === null && libTwoPage); // your own choice wins over the library's mark
  const splitRef = useRef(false); // what the open book is showing
  const resumeFraction = useRef<number | null>(null); // where to go after switching between whole and split pages
  const [rtl, setRtl] = useState(false); // right-to-left book (Arabic, Urdu, Kashmiri…): pages turn the other way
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
  const [tab, setTab] = useState<"toc" | "marks" | "hl" | "search">("toc");
  // highlights & notes (reflowable books only: PDFs have no text ranges to anchor to)
  const qc = useQueryClient();
  const [toc, setToc] = useState<TocItem[]>([]);
  const [chapterMarks, setChapterMarks] = useState<{ fraction: number; label: string }[]>([]); // where each chapter starts on the seek bar
  const [ui, setUi] = useState(true);
  const [panel, setPanel] = useState<null | "toc" | "settings">(null);
  const [toast, setToast] = useState("");
  const [jumpBack, setJumpBack] = useState<{ cfi?: string; percent: number } | null>(null);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const settingsSeen = useRef<Settings | null>(null);
  const settingsRef = useRef(settings);
  const set = (p: Partial<Settings>) => setSettings((s) => ({ ...s, ...p }));
  const t = THEMES[settings.theme];
  const search = useBookSearch(viewRef);
  const savingSearches = useSearchLogging(); // an admin turned on saving searches for research for this person: they are told below
  const lastLogged = useRef("");
  useEffect(() => { // a finished search is saved once
    if (!search.searched) { lastLogged.current = ""; return; }
    if (!id || search.running) return;
    const key = `${id}\n${search.searched}`; if (lastLogged.current === key) return;
    lastLogged.current = key; logBookSearch(id, search.searched, search.total);
  }, [id, search.searched, search.running, search.total]);
  const hl = useHighlights({ bookId: id, viewRef, ready: state === "ready", onError: setToast });

  // ---------- mark my place: a pin dropped by hand on the line where you stopped ----------
  const markerQ = useQuery({
    queryKey: ["marker", id], enabled: !!id, retry: false,
    queryFn: () => api<{ marker: PlaceMarker | null }>(`/api/marker?bookId=${id}`),
  });
  const marker = markerQ.data?.marker ?? null;
  const markerRef = useRef(marker);
  markerRef.current = marker;
  const pinnedCfi = useRef<string | null>(null); // the pinned word currently painted (text books)
  const pinIndex = useRef<number | null>(null); // the chapter that holds it
  const pinDocs = useRef(new Map<number, Document>()); // page-image documents on screen (scans, PDFs)
  // the pin appears the instant you let go; if saving fails it goes back to where it was
  const saveMarker = useMutation({
    mutationFn: (v: { locator: string; percent: number }) => api<{ marker: PlaceMarker }>("/api/marker", { method: "PUT", json: { bookId: id, ...v } }),
    onMutate: (v) => {
      const prev = qc.getQueryData<{ marker: PlaceMarker | null }>(["marker", id]);
      qc.setQueryData(["marker", id], { marker: { ...v, createdAt: Math.floor(Date.now() / 1000) } });
      return { prev };
    },
    onSuccess: (r) => qc.setQueryData(["marker", id], r),
    onError: (_e, _v, ctx) => { qc.setQueryData(["marker", id], ctx?.prev ?? { marker: null }); setToast("Couldn't save your place. Check your connection."); },
  });
  const dropMarker = useMutation({
    mutationFn: () => api(`/api/marker?bookId=${id}`, { method: "DELETE" }),
    onMutate: () => { qc.setQueryData(["marker", id], { marker: null }); },
    onError: () => { void qc.invalidateQueries({ queryKey: ["marker", id] }); setToast("Couldn't remove the marker. Check your connection."); },
  });
  // taking the pin off needs no "are you sure": it pops off, and Undo is there for a few seconds
  const [undo, setUndo] = useState<{ text: string; run: () => void } | null>(null);
  useEffect(() => { if (!undo) return; const h = window.setTimeout(() => setUndo(null), 5000); return () => clearTimeout(h); }, [undo]);
  const removeMarkerRef = useRef(() => {});
  removeMarkerRef.current = () => {
    const prev = markerRef.current;
    if (!prev) return;
    dropMarker.mutate();
    setUndo({ text: "Marker removed", run: () => { saveMarker.mutate({ locator: prev.locator, percent: prev.percent }); setUndo(null); } });
  };
  /** Where on the book a spot on the screen is: a pinned word (text books) or a spot on the page (scans). Null when there's nothing to pin there. */
  const locatorAt = (px: number, py: number): string | null => {
    const view = viewRef.current;
    if (!view) return null;
    const vr = view.getBoundingClientRect();
    if (px < vr.left || px > vr.right || py < vr.top || py > vr.bottom) return null;
    for (const c of (view.renderer?.getContents?.() ?? []) as { doc: Document; index: number }[]) {
      const fe = c.doc?.defaultView?.frameElement as HTMLElement | null;
      if (!fe) continue;
      const fr = fe.getBoundingClientRect();
      if (px < fr.left || px > fr.right || py < fr.top || py > fr.bottom) continue;
      const scale = fe.clientWidth ? fr.width / fe.clientWidth : 1;
      const x = (px - fr.left) / scale, y = (py - fr.top) / scale;
      if (view.isFixedLayout) {
        const w = c.doc.defaultView!;
        const page = [...pinDocs.current].find(([, d]) => d === c.doc)?.[0]; // page images don't report their number: we keep track of which page is which
        if (page !== undefined && w.innerWidth && w.innerHeight) return makePin(splitRef.current, page, x / w.innerWidth, y / w.innerHeight); // the page image fills its frame
        continue;
      }
      const range = wordAt(c.doc, x, y);
      if (range) { try { return view.getCFI(c.index, range); } catch { /* not a spot we can anchor to */ } }
    }
    return null;
  };
  // the floating pin: drag it onto the line where you stopped; tap it to jump back to your marker
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [fabHint, setFabHint] = useState(false);
  const bobs = useRef(((): number => { try { const n = Number(localStorage.getItem("reader.pinBob") || 0); localStorage.setItem("reader.pinBob", String(n + 1)); return n; } catch { return 99; } })()); // the pin bobs to get noticed, only the first few times
  const [hitAt, setHitAt] = useState<number | null>(null); // which search result is on screen, for the Previous / Next strip
  const [tapHint, setTapHint] = useState(false); // the one-time "where to tap" overlay
  const [fabShake, setFabShake] = useState(false);
  const dragInfo = useRef<{ sx: number; sy: number; moved: boolean; hold?: number } | null>(null);
  // where the floating pin lives: either edge, any height. Press and hold to pick it up and move it; it remembers on this device.
  const [fabPos, setFabPos] = useState<{ side: "left" | "right"; y: number }>(() => {
    try { const v = JSON.parse(localStorage.getItem("reader.fab") || "null"); if ((v?.side === "left" || v?.side === "right") && v.y >= 0.1 && v.y <= 0.9) return v; } catch { /* use the default */ }
    return { side: "right", y: 0.62 };
  });
  const [carrying, setCarrying] = useState<{ x: number; y: number } | null>(null); // the button itself, being moved
  const LIFT = 26; // the pin rides above your finger so you can see where it will land
  const fabDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const info = { sx: e.clientX, sy: e.clientY, moved: false } as { sx: number; sy: number; moved: boolean; hold?: number };
    const x = e.clientX, y = e.clientY;
    info.hold = window.setTimeout(() => { // held still: pick the button up
      if (dragInfo.current !== info || info.moved) return;
      navigator.vibrate?.(10);
      setFabHint(false);
      setCarrying({ x, y });
    }, 380);
    dragInfo.current = info;
    setFabHint(false);
  };
  const fabMove = (e: React.PointerEvent) => {
    const d = dragInfo.current;
    if (!d) return;
    if (carrying) { setCarrying({ x: e.clientX, y: e.clientY }); return; }
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 8) { d.moved = true; clearTimeout(d.hold); }
    if (d.moved) setDrag({ x: e.clientX, y: e.clientY - LIFT });
  };
  const fabUp = (e: React.PointerEvent) => {
    const d = dragInfo.current;
    dragInfo.current = null;
    if (d) clearTimeout(d.hold);
    setDrag(null);
    if (carrying) { // put the button down on the nearest edge
      const next = { side: e.clientX < window.innerWidth / 2 ? "left" as const : "right" as const, y: Math.min(0.88, Math.max(0.12, e.clientY / window.innerHeight)) };
      setFabPos(next);
      try { localStorage.setItem("reader.fab", JSON.stringify(next)); } catch { /* private mode */ }
      setCarrying(null);
      return;
    }
    if (!d) return;
    if (!d.moved) { // a tap
      if (markerRef.current) goMarker();
      else { setFabHint(true); window.setTimeout(() => setFabHint(false), 3500); }
      return;
    }
    const loc = locatorAt(e.clientX, e.clientY - LIFT);
    if (!loc) { setFabShake(true); window.setTimeout(() => setFabShake(false), 500); setToast("Drop me on a line of text"); return; }
    navigator.vibrate?.(14);
    try { localStorage.setItem("place.hint.seen", "1"); } catch { /* private mode */ }
    saveMarker.mutate({ locator: loc, percent: cur.current?.percent ?? percent });
  };
  // the first time, say hello (once ever), so the pin can be discovered without any instructions
  useEffect(() => {
    if (state !== "ready" || !settings.markPlace) return;
    let seen = true;
    try { seen = localStorage.getItem("place.hint.seen") === "1"; } catch { /* private mode */ }
    if (seen) return;
    const a = window.setTimeout(() => setFabHint(true), 1800), b = window.setTimeout(() => { setFabHint(false); try { localStorage.setItem("place.hint.seen", "1"); } catch { /* private mode */ } }, 7000);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [state, settings.markPlace]);
  // keep the pin painted in step with the saved marker
  useEffect(() => {
    const view = viewRef.current;
    if (state !== "ready" || !view) return;
    const loc = marker?.locator ?? "";
    if (view.isFixedLayout) {
      const pin = parsePin(loc);
      pinDocs.current.forEach((doc, idx) => paintPin(doc, pin && pin.index === idx && pin.split === splitRef.current ? pin : null, () => removeMarkerRef.current()));
      return;
    }
    const cfi = loc.startsWith("epubcfi(") ? loc : null;
    const old = pinnedCfi.current;
    if (old && old !== cfi) view.deleteAnnotation({ value: old })?.catch?.(() => {});
    pinnedCfi.current = cfi;
    pinIndex.current = null;
    if (!cfi) return;
    let stale = false;
    (async () => {
      const r = await view.resolveNavigation(cfi);
      if (stale) return;
      pinIndex.current = r.index;
      await view.addAnnotation({ value: cfi, kind: "marker" });
    })().catch(() => { /* a spot that no longer resolves is simply not painted */ });
    return () => { stale = true; };
  }, [marker?.locator, state]); // eslint-disable-line react-hooks/exhaustive-deps
  const goMarker = () => {
    if (!marker) return;
    markJump();
    const pin = parsePin(marker.locator);
    if (pin) { if (pin.split === splitRef.current) viewRef.current?.goTo(pin.index); else viewRef.current?.goToFraction(marker.percent); }
    else viewRef.current?.goTo(marker.locator);
    setPanel(null);
  };

  // another device changed your display settings
  useEffect(() => {
    const on = () => { setSettings(loadSettings()); setSplitTick((n) => n + 1); };
    window.addEventListener(PREFS_CHANGED, on);
    return () => window.removeEventListener(PREFS_CHANGED, on);
  }, []);

  // persist + apply settings
  useEffect(() => {
    settingsRef.current = settings;
    // opening the reader is not a change: only a choice made here is saved (and shared with the account)
    if (settingsSeen.current !== null && settingsSeen.current !== settings) setPref("reader.settings", JSON.stringify(settings));
    settingsSeen.current = settings;
    applySettings(viewRef.current, settings);
  }, [settings]);

  useWakeLock(state === "ready" && settings.keepAwake); // the screen stays on while a book is open

  // auto-hide chrome after a few idle seconds (overlays, so the page never re-flows)
  const topBar = useRef<HTMLDivElement>(null), bottomBar = useRef<HTMLDivElement>(null);
  const [moreDisplay, setMoreDisplay] = useState(false);
  const tocPanel = useRef<HTMLElement>(null), displayPanel = useRef<HTMLElement>(null);
  const uiRef = useRef(ui), panelRef = useRef(panel);
  uiRef.current = ui; panelRef.current = panel;
  const focusInBars = () => !!document.activeElement && !!(topBar.current?.contains(document.activeElement) || bottomBar.current?.contains(document.activeElement));
  // each side panel is a dialog: focus moves in, Tab stays inside, and focus goes back to where it was on close
  useFocusTrap(tocPanel, panel === "toc", "[data-active-tab]");
  useFocusTrap(displayPanel, panel === "settings");
  // the toolbars show up (and stay) for anyone using the keyboard: Tab or M reveals them, and they don't hide while focus is inside
  const showBars = (focus: boolean) => { setUi(true); if (focus) window.setTimeout(() => topBar.current?.querySelector<HTMLElement>("button:not([disabled])")?.focus(), 40); };
  useEffect(() => {
    if (!ui || panel || state !== "ready" || !settings.autoHide) return;
    const h = window.setTimeout(() => { if (!focusInBars()) setUi(false); }, 4000);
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
    let pending: { locator: string; percent: number; updatedAt: number; page?: number; pageTotal?: number; chapter?: string } | null = null;
    let timer: number | undefined;

    const flush = (keepalive = false) => {
      if (!pending) return;
      const body = { ...pending, device: deviceName() };
      pending = null;
      clearTimeout(timer);
      void sendProgress(id!, body, keepalive); // kept for later if the network is down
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
    setPercent(0); setInfo({}); setToc([]); setChapterMarks([]); setJumpBack(null); // moving to another volume re-uses this screen
    cur.current = null; setDl(0); setTitle("");
    pinnedCfi.current = null; pinIndex.current = null; pinDocs.current.clear();
    (async () => {
      try {
        step("downloading");
        const bc = blobRef.current;
        const cached = bc && bc.id === id ? bc.blob : null;
        let [{ book }, { progress: serverProgress }, res] = await Promise.all([ // eslint-disable-line prefer-const
          api(`/api/books/${id}`),
          api(`/api/progress/${id}`),
          cached ? Promise.resolve(null) : fetch(`/files/${id}`),
        ]);
        if (disposed) return;
        // progress saved while offline and not yet sent may be newer than the server's
        const queued = queuedProgress(id!);
        const progress = queued && (!serverProgress || queued.updatedAt >= serverProgress.updatedAt) ? queued : serverProgress;
        // the book's file was replaced since this device saved it: take the new one, not the saved copy
        if (!cached && res?.ok && await refreshStaleOffline(book)) res = await fetch(`/files/${id}`);
        if (res?.status === 401) notifyUnauthorized();
        if (res && !res.ok) throw new Error("Could not download the book");
        setTitle(book.title); setAuthors(book.authors ?? []);

        let blob: Blob;
        if (cached) blob = cached;
        else {
          const got = await readWithProgress(res!, book.sizeBytes, (f) => { step("downloading"); if (f) setDl(f); }, () => disposed);
          if (!got) return;
          blob = got;
          blobRef.current = { id: id!, blob };
        }

        if (disposed) return;
        const view: any = document.createElement("foliate-view");
        view.style.cssText = "display:block;width:100%;height:100%";
        host.current!.append(view);
        viewRef.current = view;
        step("reading the book file");
        const mine = readSplit(id!);
        endReadingSession(id!); // a fresh sitting: what you reach from here on is what counts
        const wantSplit = book.format === "pdf" && (mine === "on" || (mine === null && !!book.twoPage));
        splitRef.current = wantSplit;
        setLibTwoPage(book.format === "pdf" && !!book.twoPage);
        const bk = await makeBook(new File([blob], `${book.title}.${book.format}`), book.format === "pdf" ? { split: wantSplit, rightFirst: !!(book.language && isRtlLanguage(book.language)), trim: settingsRef.current.pdfTrim, contrast: settingsRef.current.pdfContrast } : undefined);
        if (book.format === "pdf" && settingsRef.current.pdfSpread === "single") bk.rendition = { ...(bk.rendition ?? {}), spread: "none" };
        if ((book.language && isRtlLanguage(book.language)) || (!bk.dir && isRtlBook(bk))) bk.dir = "rtl"; // a language set in the library wins, even over a direction the file declares // most RTL EPUBs don't declare page-progression-direction, so go by language/script
        setRtl(bk.dir === "rtl");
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
        try { // chapter starts as fractions of the book, for ticks on the seek bar and the scrub preview
          const fr: number[] = view.getSectionFractions?.() ?? [], seen = new Set<number>(), marks: { fraction: number; label: string }[] = [];
          for (const it of (view.book.toc ?? []) as TocItem[]) {
            const r = await Promise.resolve(view.resolveNavigation?.(it.href)), i = r?.index;
            if (typeof i === "number" && fr[i] !== undefined && !seen.has(i) && fr[i]! > 0.004 && fr[i]! < 0.996) { seen.add(i); marks.push({ fraction: fr[i]!, label: it.label }); }
          }
          marks.sort((a, b) => a.fraction - b.fraction);
          if (!disposed) setChapterMarks(marks.length <= 120 ? marks : []);
        } catch { /* no ticks: the bar still works */ }
        applySettings(view, settingsRef.current);

        hl.bind(view);
        // the "mark my place" pin: repaint it when its chapter is drawn again, and offer to remove it when tapped
        view.addEventListener("create-overlay", (e: CustomEvent) => {
          const m = markerRef.current;
          if (m && m.locator.startsWith("epubcfi(") && pinIndex.current === e.detail.index) view.addAnnotation({ value: m.locator, kind: "marker" }).catch(() => {});
        });
        view.addEventListener("show-annotation", (e: CustomEvent) => {
          if (e.detail.value === markerRef.current?.locator) removeMarkerRef.current();
        });

        view.addEventListener("external-link", (e: CustomEvent) => {
          e.preventDefault(); // replace the library's default window.open (which keeps window.opener)
          try {
            const u = new URL(e.detail.href_, location.href);
            if (["http:", "https:", "mailto:"].includes(u.protocol)) window.open(u.href, "_blank", "noopener,noreferrer");
          } catch { /* not a link we can open */ }
        });
        view.addEventListener("relocate", (e: CustomEvent) => {
          noteReadingActivity();
          const d = e.detail;
          const p = Math.min(Math.max(d.fraction ?? 0, 0), 1);
          if (!scrubbing.current) setPercent(p);
          const locator: string = d.cfi || `${splitRef.current ? "sp" : "idx"}:${d.section?.current ?? 0}`;
          const isPdf = book.format === "pdf";
          let pageNum: number | undefined = isPdf ? (d.section ? d.section.current + 1 : undefined) : (d.location ? d.location.current + 1 : undefined);
          const pageTotal: number | undefined = isPdf ? d.section?.total : d.location?.total;
          // pages, words and sentences you got through (for Reading stats)
          // pages in the whole book as the reader is laying it out now: this chapter's pages scaled up by its share of the book
          let countTotal = pageTotal;
          if (!view.isFixedLayout) {
            const fr: number[] = view.getSectionFractions?.() ?? [], i = d.section?.current ?? -1;
            const share = fr.length > i + 1 && i >= 0 ? fr[i + 1]! - fr[i]! : 0, here = (view.renderer?.pages ?? 0) - 2;
            if (share > 0 && here >= 1) countTotal = here / share;
          }
          void noteReadingProgress(id!, {
            fraction: p, pageTotal: countTotal, sectionIndex: d.section?.current, fixed: !!view.isFixedLayout,
            visibleText: () => d.range?.toString?.() ?? "",
            sectionTexts: async (a, b) => {
              const parts: string[] = [];
              for (let i = a; i <= b && i < a + 4; i++) parts.push((await view.book.sections?.[i]?.getText?.()) ?? "");
              return parts.join(" ");
            },
          });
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
          if (dir && view.isFixedLayout && settingsRef.current.animated && !reducedMotion()) {
            view.renderer.animate?.(
              [{ transform: `translateX(${dir * (view.book?.dir === "rtl" ? -32 : 32)}px)`, opacity: 0.2 }, { transform: "translateX(0)", opacity: 1 }],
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
          pending = { locator, percent: p, updatedAt: Math.floor(Date.now() / 1000), page: pageNum || undefined, pageTotal: pageTotal || undefined, chapter: d.tocItem?.label?.trim() || undefined };
          clearTimeout(timer);
          timer = window.setTimeout(() => flush(), 8000);
        });

        view.addEventListener("load", (e: CustomEvent) => {
          const doc: Document = e.detail.doc;
          // The book's own language can be missing or wrong, so trust the text itself: mostly right-to-left script means an RTL page.
          if (!view.isFixedLayout && textIsRtl(doc.body?.textContent ?? "")) {
            if (doc.documentElement.dir !== "rtl") doc.documentElement.dir = "rtl";
            if (view.book.dir !== "rtl") { view.book.dir = "rtl"; setRtl(true); }
          }
          hl.watchDoc(view, doc, e.detail.index);
          if (view.isFixedLayout) {
            pinDocs.current.set(e.detail.index, doc);
            const pin = parsePin(markerRef.current?.locator ?? "");
            if (pin && pin.index === e.detail.index && pin.split === splitRef.current) paintPin(doc, pin, () => removeMarkerRef.current());
          }
          if (view.isFixedLayout) {
            let sx = 0, sy = 0;
            doc.addEventListener("touchstart", (ev) => { sx = ev.touches[0]!.clientX; sy = ev.touches[0]!.clientY; }, { passive: true });
            doc.addEventListener("touchend", (ev) => {
              const dx = ev.changedTouches[0]!.clientX - sx, dy = ev.changedTouches[0]!.clientY - sy;
              if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? view.goRight() : view.goLeft()); // direction-aware: right-to-left books turn the other way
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
        let loc: string | undefined = resume ?? progress?.locator;
        // a saved place in the other page layout (whole sheets vs split pages) can't be used as it is: go by how far through the book it was
        let fraction: number | null = resumeFraction.current;
        resumeFraction.current = null;
        if (loc && book.format === "pdf" && (loc.startsWith("sp:") !== wantSplit) && (loc.startsWith("sp:") || loc.startsWith("idx:"))) {
          fraction ??= progress?.percent ?? 0;
          loc = undefined;
        }
        step("rendering the first page");
        try {
          await view.init({ lastLocation: loc ? toTarget(loc) : undefined, showTextStart: !loc });
        } catch {
          await view.init({ showTextStart: true });
        }
        if (fraction != null && fraction > 0.005) view.goToFraction(fraction);
        // scanned books with two pages on every sheet: offer to show them one page at a time (never done without asking)
        if (book.format === "pdf" && !wantSplit && !book.twoPage && readSplit(id!) === null) {
          void bk.looksLikeSpreads?.().then((yes: boolean) => { if (yes && !disposed) setOfferSplit(true); }).catch(() => {});
        }
        if (disposed) return;
        clearTimeout(watchdog);
        setState("ready");
        if (!resume && progress && progress.locator && progress.percent > 0.01) {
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
      if (e.key === "Tab" && !e.altKey && !e.ctrlKey && !e.metaKey && !uiRef.current && !panelRef.current && !typing) { e.preventDefault(); showBars(true); return; }
      if (e.key !== "Escape" && (typing || e.altKey || e.ctrlKey || e.metaKey || (onControl && (e.key === " " || e.key === "Enter")))) return;
      if (e.key === "ArrowLeft") v.goLeft();
      else if (e.key === "ArrowRight") v.goRight();
      else if (e.key === "PageDown" || e.key === " ") { e.preventDefault(); v.next(); }
      else if (e.key === "PageUp") { e.preventDefault(); v.prev(); }
      else if (e.key === "Home") v.goToFraction(0);
      else if (e.key === "End") v.goToFraction(1);
      else if (e.key === "Escape") setPanel(null);
      else if (e.key === "t") setPanel((p) => (p === "toc" ? null : "toc"));
      else if (e.key === "m") { if (uiRef.current) { (document.activeElement as HTMLElement | null)?.blur?.(); setUi(false); } else showBars(true); }
      else if (e.key === "d") setPanel((p) => (p === "settings" ? null : "settings"));
      else if (e.key === "/") { e.preventDefault(); setTab("search"); setPanel("toc"); }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      disposed = true;
      clearTimeout(watchdog);
      hl.reset();
      flush(true);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onHidden);
      window.removeEventListener("keydown", onKey);
      viewRef.current?.close?.();
      viewRef.current?.remove();
      viewRef.current = null;
      setOfferSplit(false);
    };
  }, [id, settings.pdfSpread, settings.pdfTrim, settings.pdfContrast, splitPref]);

  // ---------- next volume (when this book is part of a bundle or series) ----------
  const groupsQ = useQuery({ queryKey: ["bundle-for", id], queryFn: () => api<{ groups: BundleLink[] }>(`/api/bundles/for-book/${id}`), retry: false });
  const grp = groupsQ.data?.groups.find((g) => g.ref === params.get("bundle")) ?? groupsQ.data?.groups[0];
  const nextVol = grp?.nextId ? { id: grp.nextId, ref: grp.ref, title: grp.nextTitle, label: grp.nextLabel } : null;

  // ---------- bookmarks ----------
  const marksQ = useQuery({
    queryKey: ["bookmarks", id],
    queryFn: () => api<{ bookmarks: Bookmark[] }>(`/api/bookmarks?bookId=${id}`),
  });
  const outbox = useOutbox(); // bookmarks made offline, not yet sent
  const serverMarks = marksQ.data?.bookmarks;
  const marks = useMemo(() => applyBookmarks(serverMarks ?? [], outbox, id), [serverMarks, outbox, id]);
  const reloadMarks = () => qc.invalidateQueries({ queryKey: ["bookmarks", id] });
  const isPdf = format === "pdf";
  // "Snap a quote": for PDF pages that are pictures (no text to select), cut a passage out of the page and turn it into a card
  const [snapPages, setSnapPages] = useState<SnapPage[] | null>(null);
  const [snapShot, setSnapShot] = useState<{ crop: ImageBitmap; where?: string } | null>(null);
  const startSnap = async () => {
    const view = viewRef.current;
    const shown = ((view?.renderer?.getContents?.() ?? []) as { doc: Document; index: number }[])
      .map((c) => ({ c, fe: c.doc?.defaultView?.frameElement as HTMLElement | null, canvas: c.doc?.querySelector("#canvas canvas") as HTMLCanvasElement | null }))
      .filter((x) => x.fe && x.fe.offsetWidth > 0 && getComputedStyle(x.fe).display !== "none" && x.canvas && x.canvas.width > 0)
      .sort((a, b) => a.fe!.getBoundingClientRect().left - b.fe!.getBoundingClientRect().left);
    if (!shown.length) { setToast("The page isn't ready yet. Try again in a moment."); return; }
    try {
      const pages = await Promise.all(shown.map(async (x, i) => {
        // the page number: the view's own index if it gave one, else the one we tracked for this page document
        const idx = Number.isFinite(x.c.index) ? x.c.index : [...pinDocs.current].find(([, d]) => d === x.c.doc)?.[0];
        return {
          label: shown.length > 1 ? (idx !== undefined && !splitRef.current ? `Page ${idx + 1}` : i === 0 ? "Left page" : "Right page") : info.page?.replace(/^≈ /, "") ?? "This page",
          bitmap: await createImageBitmap(x.canvas!),
        };
      }));
      setSnapPages(pages);
    } catch { setToast("Couldn't take a picture of the page."); }
  };
  const closeSnap = () => { setSnapPages((p) => { p?.forEach((x) => x.bitmap.close()); return null; }); };
  const pageWord = isPdf ? "Page" : "≈ Page";
  const here = marks.filter((m) => isPdf && m.page && cur.current?.page ? m.page === cur.current.page : m.locator === cur.current?.locator || Math.abs(m.percent - percent) <= (cur.current?.tol ?? 0.004));
  const isMarked = here.length > 0;
  const addMark = useMutation({
    mutationFn: () => {
      const c = cur.current!;
      const body = { locator: c.locator, percent: c.percent, label: c.chapter, excerpt: c.excerpt, page: c.page, pageTotal: c.pageTotal };
      return runOrQueue({ t: "bm-add", cid: crypto.randomUUID(), bookId: id!, body, at: Math.floor(Date.now() / 1000) }, () => api("/api/bookmarks", { method: "POST", json: { bookId: id, ...body } }));
    },
    onSuccess: (r) => { reloadMarks(); setToast(r.queued ? "Bookmark added (will sync when you're online)" : "Bookmark added"); },
    onError: () => setToast("Couldn't save the bookmark. Check your connection."),
  });
  const delMark = useMutation({
    mutationFn: (ids: string[]) => Promise.all(ids.map((x) => {
      // a bookmark that was only ever queued is simply forgotten
      if (isLocal(x) && cancelQueuedBookmark(x.slice("local:".length))) return Promise.resolve();
      return runOrQueue({ t: "bm-del", bookId: id!, id: x }, () => api(`/api/bookmarks/${x}`, { method: "DELETE" }));
    })),
    onSuccess: () => { reloadMarks(); setToast("Bookmark removed"); },
    onError: () => setToast("Couldn't remove the bookmark. Check your connection."),
  });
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
  // opened from the Notes page: go straight to that highlight
  const hlTarget = params.get("hl");
  const hlDone = useRef<string | null>(null);
  useEffect(() => {
    if (!hlTarget || state !== "ready" || hlDone.current === hlTarget) return;
    const h = hl.list.find((x) => x.id === hlTarget);
    if (!h) return;
    hlDone.current = hlTarget;
    viewRef.current?.goTo(h.cfi.startsWith("pdf:") ? Number(h.cfi.split(":")[1]) : h.cfi);
  }, [hlTarget, state, hl.list]); // eslint-disable-line react-hooks/exhaustive-deps

  const openMark = (m: Bookmark) => {
    markJump();
    // a bookmark made in the other page layout: use how far through the book it was
    const other = isPdf && (m.locator.startsWith("sp:") ? !splitOn : m.locator.startsWith("idx:") && splitOn);
    if (other) viewRef.current?.goToFraction(m.percent); else viewRef.current?.goTo(toTarget(m.locator));
    setPanel(null);
  };
  const chooseSplit = (on: boolean) => {
    if (!id) return;
    setPref(splitKey(id), on ? "on" : "off");
    setOfferSplit(false);
    if (on !== splitOn) resumeFraction.current = cur.current?.percent ?? percent; // keep your place when the pages are re-cut
    splitRef.current = on;
    setSplitTick((n) => n + 1);
  };

  // ---------- actions ----------
  const shown = scrub ?? percent;
  const chapterAt = (f: number) => { let label = ""; for (const m of chapterMarks) { if (m.fraction <= f + 1e-6) label = m.label; else break; } return label; };
  const barX = (f: number) => `calc(8px + (100% - 16px) * ${f})`; // the thumb travels the track minus half a thumb each side
  const commitSeek = () => {
    if (scrub === null) return;
    markJump();
    viewRef.current?.goToFraction(scrub);
    setPercent(scrub);
    scrubbing.current = false;
    setScrub(null);
  };
  const flatHits = search.groups.flatMap((g) => g.hits);
  const hitIndex = (gi: number, hi: number) => search.groups.slice(0, gi).reduce((n, g) => n + g.hits.length, 0) + hi;
  const stepHit = (d: 1 | -1) => { if (hitAt === null) return; const h = flatHits[hitAt + d]; if (!h) return; setHitAt(hitAt + d); markJump(); viewRef.current?.goTo(h.target); };
  useEffect(() => { setHitAt(null); }, [search.searched]);
  // first time on a touchscreen: show where to tap
  useEffect(() => {
    if (state !== "ready") return;
    try { if (!matchMedia("(pointer: coarse)").matches || localStorage.getItem("reader.tapHint") || (settings.flow === "scrolled" && !fixed)) return; } catch { return; }
    const h = window.setTimeout(() => setTapHint(true), 700);
    return () => clearTimeout(h);
  }, [state]);
  const dismissTapHint = () => { try { localStorage.setItem("reader.tapHint", "1"); } catch { /* private mode */ } setTapHint(false); };
  const goto = (href: string) => { markJump(); viewRef.current?.goTo(href); setPanel(null); };
  const back = () => {
    if (!jumpBack) return;
    if (jumpBack.cfi) viewRef.current?.goTo(jumpBack.cfi); else viewRef.current?.goToFraction(jumpBack.percent);
    setJumpBack(null);
  };
  const lockApp = () => {
    if (!user) return;
    setPanel(null);
    if (lockEnabled(user.id)) lockNow();
    else confirmThen("PIN lock isn’t set up on this device yet. Set it up now? You can come back to this page afterwards.", () => nav("/settings"), { confirmLabel: "Set up PIN", danger: false });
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
  const btn = "tap rounded-md px-2.5 py-1.5 text-sm hover:bg-black/10 active:bg-black/20";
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
  const TABS = ["toc", "marks", "search", "hl"] as const;
  const tabKeys = (e: React.KeyboardEvent) => { // Left/Right/Home/End move between the panel tabs
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const at = TABS.indexOf(tab), n = TABS.length;
    const next = TABS[e.key === "Home" ? 0 : e.key === "End" ? n - 1 : (at + (e.key === "ArrowRight" ? 1 : -1) + n) % n]!;
    setTab(next);
    window.setTimeout(() => document.getElementById(`tab-${next}`)?.focus(), 0);
  };
  const seg = (active: boolean) =>
    `flex-1 rounded-md border px-2 py-1.5 text-sm ${active ? "border-sky-500 bg-sky-500/15" : "border-current/20"}`;

  return (
    <div className="reader-root fixed inset-0 overflow-clip" style={{ background: t.bg, color: t.fg }} onMouseMove={onMouseMove}>
      {/* page area — never resizes when chrome toggles */}
      <div ref={host} className="absolute" style={{ top: "env(safe-area-inset-top)", bottom: "calc(26px + env(safe-area-inset-bottom))", left: "env(safe-area-inset-left)", right: "env(safe-area-inset-right)" }}>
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
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-3 px-4 text-xs opacity-75"
           style={{ height: "calc(26px + env(safe-area-inset-bottom))", paddingBottom: "env(safe-area-inset-bottom)", paddingLeft: "max(1rem, env(safe-area-inset-left))", paddingRight: "max(1rem, env(safe-area-inset-right))" }}>
        <span className="min-w-0 truncate">{info.chapter ?? title}</span>
        <span className="shrink-0">{Math.round(percent * 100)}%</span>
      </div>

      {settings.brightness < 100 && <div aria-hidden className="pointer-events-none absolute inset-0 z-[15] bg-black" style={{ opacity: 1 - settings.brightness / 100 }} />}

      {/* side buttons for mouse users */}
      {state === "ready" && (
        <>
          <button aria-label={rtl ? "Next page" : "Previous page"} onClick={() => viewRef.current?.goLeft()}
            className="absolute left-1 top-1/2 hidden -translate-y-1/2 rounded-full px-3 py-5 text-2xl opacity-0 transition hover:opacity-70 md:block"><RIcon name="prev" size={28} /></button>
          <button aria-label={rtl ? "Previous page" : "Next page"} onClick={() => viewRef.current?.goRight()}
            className="absolute right-1 top-1/2 hidden -translate-y-1/2 rounded-full px-3 py-5 text-2xl opacity-0 transition hover:opacity-70 md:block"><RIcon name="next" size={28} /></button>
        </>
      )}

      {/* top bar */}
      <div ref={topBar} className={`absolute inset-x-0 top-0 z-20 flex items-center gap-0.5 border-b px-2 py-2 backdrop-blur transition-all duration-200 ${ui ? "translate-y-0 opacity-100" : "pointer-events-none invisible -translate-y-full opacity-0"}`}
           style={{ ...chromeStyle, paddingTop: "max(0.5rem, env(safe-area-inset-top))", paddingLeft: "max(0.5rem, env(safe-area-inset-left))", paddingRight: "max(0.5rem, env(safe-area-inset-right))" }}>
        {!isGuest && <button className={btn} onClick={() => nav(`/book/${id}`)} aria-label="Back to book" title="Back to the book page"><RIcon name="back" /></button>}
        {user?.guest?.browse && <button className={btn} onClick={() => nav("/browse")} aria-label="Browse the library" title="Browse the library"><RIcon name="back" /></button>}
        <span dir="auto" className="min-w-0 flex-1 truncate px-1 text-sm font-medium">{title}</span>
        <button className={`${btn} ${isMarked ? "text-sky-400" : ""}`} onClick={toggleBookmark} disabled={state !== "ready"} aria-label={isMarked ? "Remove bookmark" : "Add bookmark"}title={isMarked ? "Remove bookmark" : "Add bookmark"}><RIcon name="bookmark" filled={isMarked} /></button>
        {isPdf && <button className={btn} onClick={() => void startSnap()} disabled={state !== "ready"} aria-label="Snap a quote from this page" title="Snap a quote from this page"><RIcon name="snap" /></button>}
        <button className={btn} onClick={() => { setTab("search"); setPanel("toc"); }} disabled={state !== "ready"} aria-label="Search in book" title="Search in book (/)"><RIcon name="search" /></button>
        <button className={btn} onClick={() => { setTab("toc"); setPanel(panel === "toc" ? null : "toc"); }} aria-label="Contents and bookmarks" title="Contents and bookmarks (T)"><RIcon name="contents" /></button>
        <button className={btn} onClick={() => setPanel(panel === "settings" ? null : "settings")} aria-label="Display settings" title="Display settings (D)"><span aria-hidden className="font-serif text-[17px] leading-5">A<span className="text-xs">a</span></span></button>
        {document.fullscreenEnabled && <button className={`${btn} hidden md:block`} onClick={toggleFullscreen} aria-label="Fullscreen" title="Fullscreen"><RIcon name="fullscreen" /></button>}
      </div>

      {/* bottom bar: seek */}
      <div ref={bottomBar} className={`absolute inset-x-0 bottom-0 z-20 border-t px-3 pt-2 backdrop-blur transition-all duration-200 ${ui ? "translate-y-0 opacity-100" : "pointer-events-none invisible translate-y-full opacity-0"}`}
           style={{ ...chromeStyle, paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))", paddingLeft: "max(0.75rem, env(safe-area-inset-left))", paddingRight: "max(0.75rem, env(safe-area-inset-right))" }}>
        <div className="mb-1 flex justify-between gap-3 text-xs opacity-80">
          <span className="min-w-0 truncate">{info.chapter ?? ""}</span>
          <span className="shrink-0 tabular-nums">{info.page ? `${info.page} · ` : ""}{(shown * 100).toFixed(scrub !== null ? 1 : 0)}%</span>
        </div>
        <div className="flex items-center gap-1">
          <button className={`${btn} text-lg`} aria-label={rtl ? "Next page" : "Previous page"} onClick={() => viewRef.current?.goLeft()}><RIcon name="prev" size={22} /></button>
          <div className="relative min-w-0 flex-1">
          {scrub !== null && (
            <div aria-hidden className="pointer-events-none absolute bottom-full z-10 mb-1 max-w-[70vw] -translate-x-1/2 rounded-lg px-3 py-1.5 text-center text-xs shadow-lg"
                 style={{ ...chromeStyle, [rtl ? "right" : "left"]: `clamp(4.5rem, ${barX(rtl ? 1 - scrub : scrub)}, calc(100% - 4.5rem))`, ...(rtl ? { transform: "translateX(50%)" } : {}) }}>
              <div className="truncate font-medium">{chapterAt(scrub) || info.chapter || "Book"}</div>
              <div className="tabular-nums opacity-75">{(scrub * 100).toFixed(1)}%{info.pageTotal ? ` · ≈ p. ${Math.max(1, Math.round(scrub * info.pageTotal))} of ${info.pageTotal}` : ""}</div>
            </div>
          )}
          {marks.map((m) => (
            <span key={m.id} className="pointer-events-none absolute top-0.5 h-2 w-1 -translate-x-1/2 rounded-sm bg-amber-400" style={{ [rtl ? "right" : "left"]: `calc(8px + (100% - 16px) * ${m.percent})`, ...(rtl ? { transform: "translateX(50%)" } : {}) }} />
          ))}
          <input type="range" dir={rtl ? "rtl" : undefined} min={0} max={1000} step={1} value={Math.round(shown * 1000)} aria-label="Seek" aria-valuetext={`${chapterAt(shown) ? chapterAt(shown) + ", " : ""}${(shown * 100).toFixed(0)}%`}
            className="h-7 w-full cursor-pointer accent-sky-500 pointer-coarse:h-11"
            onPointerDown={() => { scrubbing.current = true; }}
            onChange={(e) => { scrubbing.current = true; setScrub(Number(e.target.value) / 1000); }}
            onPointerUp={commitSeek} onKeyUp={commitSeek} onBlur={commitSeek} onPointerCancel={() => { scrubbing.current = false; setScrub(null); }} />
          {chapterMarks.map((m) => (
            <span key={m.fraction} aria-hidden className="pointer-events-none absolute top-1/2 h-2.5 w-px -translate-y-1/2 bg-current opacity-45"
                  style={{ [rtl ? "right" : "left"]: barX(m.fraction) }} />
          ))}
          </div>
          <button className={`${btn} text-lg`} aria-label={rtl ? "Previous page" : "Next page"} onClick={() => viewRef.current?.goRight()}><RIcon name="next" size={22} /></button>
        </div>
      </div>


      {/* jump-back chip + toast */}
      {offerSplit && state === "ready" && (
        <div role="dialog" aria-label="Two-page scan" className="absolute inset-x-3 bottom-24 z-30 mx-auto max-w-md rounded-xl border p-4 text-sm shadow-xl" style={chromeStyle}>
          <p className="font-medium">This looks like a scan with two pages on each sheet.</p>
          <p className="mt-1 opacity-70">Show it one page at a time? You can change this later in Aa.</p>
          <div className="mt-3 flex gap-2">
            <button className="rounded-md bg-sky-500 px-4 py-2 font-medium text-white" onClick={() => chooseSplit(true)}>Split into pages</button>
            <button className="rounded-md border px-4 py-2" style={{ borderColor: `${t.fg}33` }} onClick={() => chooseSplit(false)}>Keep whole sheets</button>
          </div>
        </div>
      )}
      {/* messages and shortcuts above the bottom bar: stacked so they never sit on top of each other */}
      <div className="pointer-events-none absolute inset-x-0 z-30 flex flex-col items-center gap-2 px-4" style={{ bottom: `calc(${ui ? 112 : 44}px + env(safe-area-inset-bottom))` }}>
      {nextVol && percent >= 0.97 && state === "ready" && (
        <button onClick={() => nav(`/read/${nextVol.id}?bundle=${encodeURIComponent(nextVol.ref)}`)}
          className="pointer-events-auto max-w-full rounded-full bg-accent px-4 py-2 text-sm font-medium text-on-accent shadow-lg hover:bg-accent-hover">
          <span className="block truncate">Next: {nextVol.label ?? "next volume"}{nextVol.title ? ` — ${nextVol.title}` : ""} →</span>
        </button>
      )}
      {hitAt !== null && flatHits[hitAt] && (
        <div role="group" aria-label="Search results" className="pointer-events-auto flex items-center rounded-full bg-black/85 text-sm text-white shadow-lg">
          <button className="tap rounded-full px-2 disabled:opacity-30" disabled={hitAt === 0} aria-label="Previous result" onClick={() => stepHit(-1)}><RIcon name="prev" size={20} /></button>
          <button className="tap px-1 tabular-nums" onClick={() => { setTab("search"); setPanel("toc"); }} aria-live="polite">Result {hitAt + 1} of {flatHits.length}{search.capped ? "+" : ""}</button>
          <button className="tap rounded-full px-2 disabled:opacity-30" disabled={hitAt >= flatHits.length - 1} aria-label="Next result" onClick={() => stepHit(1)}><RIcon name="next" size={20} /></button>
          <button className="tap rounded-full px-2 opacity-70" aria-label="Close search results" onClick={() => setHitAt(null)}><RIcon name="close" size={18} /></button>
        </div>
      )}
      {jumpBack && (
        <button onClick={back} className="pointer-events-auto rounded-full bg-sky-600 px-4 py-2 text-sm text-white shadow-lg">↩ Back to {Math.round(jumpBack.percent * 100)}%</button>
      )}
      {undo && (
        <div className="pointer-events-auto flex w-max max-w-full items-center gap-3 rounded-full bg-black/80 px-4 py-2 text-sm text-white shadow-lg" role="status">
          <span>{undo.text}</span>
          <button className="font-semibold text-sky-300" onClick={undo.run}>Undo</button>
        </div>
      )}
      </div>
      {/* the floating pin: drag me onto the line where you stopped */}
      {state === "ready" && settings.markPlace && (
        <>
          <div className="absolute z-20" style={carrying ? { position: "fixed", left: carrying.x - 22, top: carrying.y - 22, zIndex: 50 } : { top: `${fabPos.y * 100}%`, [fabPos.side]: 8, transform: "translateY(-50%)" }}>
            {fabHint && (
              <div className={`pointer-events-none absolute top-1/2 w-max max-w-[60vw] -translate-y-1/2 rounded-xl bg-rose-600 px-3 py-2 text-sm text-white shadow-lg ${fabPos.side === "right" ? "right-12" : "left-12"}`} role="status">
                {marker ? "Tap me to jump back to your place" : "Drag me onto the line where you stopped"}
                <span className={`absolute top-1/2 h-2.5 w-2.5 -translate-y-1/2 rotate-45 bg-rose-600 ${fabPos.side === "right" ? "-right-1" : "-left-1"}`} aria-hidden />
                <span className="mt-0.5 block text-xs opacity-80">Hold me to move me</span>
              </div>
            )}
            <button type="button" onPointerDown={fabDown} onPointerMove={fabMove} onPointerUp={fabUp} onPointerCancel={() => { if (dragInfo.current) clearTimeout(dragInfo.current.hold); dragInfo.current = null; setDrag(null); setCarrying(null); }}
              aria-label={marker ? "Your place marker: tap to jump to it, or drag to move it" : "Mark my place: drag this onto the line where you stopped"} title={marker ? "Tap to jump to your place · drag to move it" : "Drag me onto the line where you stopped"}
              style={{ touchAction: "none", opacity: drag ? 0.35 : carrying || ui || fabHint ? 0.95 : 0.4, transform: carrying ? "scale(1.2)" : undefined }}
              className={`grid h-11 w-11 select-none place-items-center rounded-full bg-rose-600 text-white shadow-lg transition-opacity active:scale-95 ${fabShake ? "animate-[place-shake_.4s]" : !marker && !drag && bobs.current < 3 ? "animate-[place-bob_3.2s_ease-in-out_infinite]" : ""}`}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill={marker ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 22s7-6.2 7-12a7 7 0 10-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="10" r="2.5" fill={marker ? "#e11d48" : "none"} /></svg>
            </button>
          </div>
          {drag && (
            <div className="pointer-events-none fixed z-50 text-rose-600 drop-shadow-lg" style={{ left: drag.x, top: drag.y, transform: "translate(-50%,-100%) scale(1.25)" }} aria-hidden>
              <svg width="34" height="42" viewBox="0 0 24 30"><path d="M12 29 C12 29 2 17.5 2 11 a10 10 0 1 1 20 0 C22 17.5 12 29 12 29z" fill="currentColor" stroke="#fff" strokeWidth="1.6" /><circle cx="12" cy="11" r="3.6" fill="#fff" /></svg>
            </div>
          )}
        </>
      )}
      {tapHint && state === "ready" && (
        <div role="dialog" aria-label="How to turn pages" className="absolute inset-0 z-[45] flex bg-black/75 text-center text-sm text-white" onClick={dismissTapHint}>
          <div className="grid w-1/4 place-items-center border-r border-dashed border-white/40 px-1">Tap here for the {rtl ? "next" : "previous"} page</div>
          <div className="flex w-1/2 flex-col items-center justify-center gap-4 px-3">
            <p>Tap the middle to show or hide the menus</p>
            <button autoFocus className="rounded-md bg-sky-500 px-5 py-2.5 font-medium text-white" onClick={dismissTapHint}>Got it</button>
          </div>
          <div className="grid w-1/4 place-items-center border-l border-dashed border-white/40 px-1">Tap here for the {rtl ? "previous" : "next"} page</div>
        </div>
      )}
      {toast && (
        <div className="pointer-events-none absolute left-1/2 top-16 z-30 w-max max-w-[92vw] -translate-x-1/2 rounded-full bg-black/75 px-4 py-2 text-sm text-white">{toast}</div>
      )}

      <HighlightUI hl={hl} theme={t} panelOpen={!!panel} source={{ title, authors, where: [info.chapter, info.page?.replace(/^≈ /, "")].filter(Boolean).join(" · ") || undefined }} />

      {snapPages && <SnapCrop pages={snapPages} onClose={closeSnap} onDone={(crop, where) => { setSnapShot({ crop, where }); closeSnap(); }} />}
      {snapShot && <QuoteShare snap={snapShot.crop} quote={{ text: "", title, authors, where: snapShot.where }} onClose={() => { snapShot.crop.close(); setSnapShot(null); }} />}

      {/* panels */}
      {panel && <div className={`absolute inset-0 z-30 ${panel === "settings" ? "" : "bg-black/40"}`} onClick={() => setPanel(null)} />}

      <aside ref={tocPanel} role="dialog" aria-modal={panel === "toc"} aria-label="Contents, bookmarks, search and notes" className={`absolute inset-y-0 left-0 z-40 flex w-80 max-w-[85%] flex-col border-r shadow-2xl transition-transform duration-200 ${panel === "toc" ? "translate-x-0" : "invisible -translate-x-full"}`}
             style={{ background: t.bg, color: t.fg, borderColor: `${t.fg}22` }}>
        <div className="flex items-center justify-between border-b px-3 py-3" style={{ borderColor: `${t.fg}22` }}>
          <div role="tablist" aria-label="Book panels" onKeyDown={tabKeys} className="flex min-w-0 gap-0 overflow-x-auto [&>button]:px-1.5 [&>button]:text-[13px]">
            <button role="tab" id="tab-toc" aria-selected={tab === "toc"} aria-controls="tabpanel" tabIndex={tab === "toc" ? 0 : -1} data-active-tab={tab === "toc" ? "" : undefined} className={`${btn} ${tab === "toc" ? "font-semibold text-sky-400" : "opacity-70"}`} onClick={() => setTab("toc")}>Contents</button>
            <button role="tab" id="tab-marks" aria-selected={tab === "marks"} aria-controls="tabpanel" tabIndex={tab === "marks" ? 0 : -1} data-active-tab={tab === "marks" ? "" : undefined} className={`${btn} ${tab === "marks" ? "font-semibold text-sky-400" : "opacity-70"}`} onClick={() => setTab("marks")}>Bookmarks{marks.length ? ` (${marks.length})` : ""}</button>
            <button role="tab" id="tab-search" aria-selected={tab === "search"} aria-controls="tabpanel" tabIndex={tab === "search" ? 0 : -1} data-active-tab={tab === "search" ? "" : undefined} className={`${btn} ${tab === "search" ? "font-semibold text-sky-400" : "opacity-70"}`} onClick={() => setTab("search")}>Search</button>
            {<button role="tab" id="tab-hl" aria-selected={tab === "hl"} aria-controls="tabpanel" tabIndex={tab === "hl" ? 0 : -1} data-active-tab={tab === "hl" ? "" : undefined} className={`${btn} ${tab === "hl" ? "font-semibold text-sky-400" : "opacity-70"}`} onClick={() => setTab("hl")}>Notes{hl.list.length ? ` (${hl.list.length})` : ""}</button>}
          </div>
          <button className={`${btn} ml-1 shrink-0`} onClick={() => setPanel(null)} aria-label="Close"><RIcon name="close" /></button>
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
        {marker && (
          <div className="flex items-center gap-2 border-b px-3 py-2 text-sm" style={{ borderColor: `${t.fg}22` }}>
            <span aria-hidden>📍</span>
            <button className="min-w-0 flex-1 truncate text-left" onClick={goMarker}>My place · {Math.round(marker.percent * 100)}% · {new Date(marker.createdAt * 1000).toLocaleDateString()}</button>
            <button className="rounded bg-sky-600 px-3 py-1 text-white" onClick={goMarker}>Go</button>
            <button className="tap rounded px-2 py-1 opacity-60 hover:text-red-400 hover:opacity-100" aria-label="Remove my place marker" onClick={() => { removeMarkerRef.current(); }}><RIcon name="close" /></button>
          </div>
        )}
        <div ref={tocList} id="tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto py-1">
          {tab === "toc" ? (
            toc.length ? renderToc(toc) : <p className="p-4 text-sm opacity-60">This book has no table of contents.</p>
          ) : tab === "search" ? (
            <div>
              <form className="flex gap-2 border-b px-3 py-2" style={{ borderColor: `${t.fg}14` }} onSubmit={(e) => { e.preventDefault(); void search.run(search.query); }}>
                <input autoFocus type="search" enterKeyHint="search" placeholder="Search this book" value={search.query} maxLength={200}
                  onChange={(e) => { search.setQuery(e.target.value); if (!e.target.value) search.clear(); }}
                  className="min-w-0 flex-1 rounded border bg-transparent px-2 py-1.5 text-sm" style={{ borderColor: `${t.fg}44` }} />
                <button className="rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50" disabled={!search.query.trim() || search.running}>Go</button>
              </form>
              {search.running && <div className="h-0.5" style={{ background: `${t.fg}22` }}><div className="h-0.5 bg-sky-500" style={{ width: `${search.progress * 100}%` }} /></div>}
              {search.searched && !search.running && (
                <p className="px-3 py-2 text-xs opacity-60">
                  {search.total ? `${search.total}${search.capped ? "+" : ""} result${search.total === 1 ? "" : "s"} for “${search.searched}”` : `No results for “${search.searched}”`}
                  {search.total > 0 && <button className="ml-2 underline" onClick={search.clear}>Clear</button>}
                </p>
              )}
              {search.groups.map((g, gi) => (
                <div key={gi}>
                  <div className="truncate px-3 pt-2 text-xs font-medium opacity-60">{g.label}</div>
                  {g.hits.map((h, hi) => (
                    <button key={hi} className="block w-full border-b px-3 py-2 text-left text-sm leading-snug" style={{ borderColor: `${t.fg}14` }}
                      onClick={() => { markJump(); viewRef.current?.goTo(h.target); setHitAt(hitIndex(gi, hi)); setPanel(null); }}>
                      <span className="opacity-70">{h.pre}</span><mark className="rounded bg-yellow-300/70 px-0.5 text-inherit">{h.match}</mark><span className="opacity-70">{h.post}</span>
                    </button>
                  ))}
                </div>
              ))}
              {savingSearches && <p className="px-4 pt-2 text-xs opacity-70">Your searches in books are being saved for research. You can see and delete them in Settings.</p>}
              {!search.searched && <p className="p-4 text-sm opacity-60">Type a word or phrase and press Enter.{fixed ? " Searching a PDF only finds text that can be selected." : ""}</p>}
            </div>
          ) : tab === "hl" ? (
            hl.sorted.length ? hl.sorted.map((h) => (
              <div key={h.id} className="flex items-start gap-1 border-b px-3 py-2.5" style={{ borderColor: `${t.fg}14` }}>
                <button className="min-w-0 flex-1 border-l-4 pl-2 text-left" style={{ borderColor: HL_COLORS[h.color] }} onClick={() => { markJump(); viewRef.current?.goTo(h.cfi.startsWith("pdf:") ? Number(h.cfi.split(":")[1]) : h.cfi); setPanel(null); }}>
                  {h.text && <div className="line-clamp-3 text-sm leading-snug">{h.text}</div>}
                  {h.note && <div className="mt-1 line-clamp-3 text-sm italic opacity-80">{h.note}</div>}
                </button>
                <button className="rounded px-2 py-1 text-sm opacity-60 hover:opacity-100" aria-label="Edit highlight" onClick={() => { setPanel(null); hl.setActiveId(h.id); }}>✎</button>
                <button className="tap rounded px-2 py-1 text-sm opacity-60 hover:text-red-400 hover:opacity-100" aria-label="Delete highlight" onClick={() => hl.remove.mutate(h.id)}><RIcon name="close" /></button>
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
              <button className="tap rounded px-2 py-1 text-sm opacity-60 hover:text-red-400 hover:opacity-100" aria-label="Delete bookmark" onClick={() => delMark.mutate([m.id])}><RIcon name="close" /></button>
            </div>
          )) : <p className="p-4 text-sm opacity-60">No bookmarks yet. Tap ☆ in the top bar to bookmark the current page.</p>}
        </div>
      </aside>

      <section ref={displayPanel} role="dialog" aria-modal={panel === "settings"} aria-label="Display settings" className={`absolute inset-x-0 bottom-0 z-40 mx-auto ${moreDisplay ? "max-h-[80vh]" : "max-h-[60vh]"} w-full max-w-md overflow-y-auto rounded-t-2xl border p-4 shadow-2xl transition-transform duration-200 ${panel === "settings" ? "translate-y-0" : "invisible translate-y-full"}`}
               style={{ background: t.bg, color: t.fg, borderColor: `${t.fg}22`, paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}>
        <div className="mb-3 flex items-center justify-between">
          <span className="sr-only">Display</span>
          <button className={`${btn} ml-auto`} onClick={() => setPanel(null)} aria-label="Close"><RIcon name="close" /></button>
        </div>
        <div className="space-y-5 text-sm">
          {user && (
            <div role="group" aria-label="Shortcuts">
              <span className="sr-only">Shortcuts</span>
              <div className="grid grid-cols-4 gap-2">
                {!isGuest && <button className="tap flex min-h-16 flex-col items-center justify-center gap-1 rounded-lg border border-current/20 px-1 py-2 text-xs" onClick={lockApp} title="Asks for your PIN to carry on reading from this page"><StatusIcon kind="private" size={20} label="" />Lock</button>}
              </div>
            </div>
          )}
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
          <div>
            <div className="mb-1.5 flex justify-between opacity-60"><span>Brightness</span><span aria-live="polite">{settings.brightness}%</span></div>
            <div className="flex items-center gap-2">
              <span className="text-xs" aria-hidden>☼</span>
              <input type="range" min={30} max={100} step={5} value={settings.brightness} aria-label="Brightness" onChange={(e) => set({ brightness: Number(e.target.value) })} className="min-w-0 flex-1 accent-sky-500" />
              <span className="text-xl" aria-hidden>☼</span>
            </div>
          </div>
          {!fixed && (
            <>
              <div>
                <div className="mb-1.5 flex justify-between opacity-60"><span>Text size</span><span aria-live="polite">{settings.size}%</span></div>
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
            </>
          )}
          <button className="w-full rounded-md border border-current/20 py-2.5" aria-expanded={moreDisplay} onClick={() => setMoreDisplay((v) => !v)}>{moreDisplay ? "Fewer options" : "More options"}</button>
          {moreDisplay && (
            <>
          {!fixed && (
            <ReaderGroup title="Text spacing" line={t.fg}>
              <div>
                <div className="mb-1.5 flex justify-between opacity-60"><span>Line spacing</span><span>{settings.lineHeight.toFixed(1)}</span></div>
                <input type="range" min={1.2} max={2.2} step={0.1} value={settings.lineHeight} onChange={(e) => set({ lineHeight: Number(e.target.value) })} className="w-full accent-sky-500" />
              </div>
              <label className="flex items-center justify-between">
                <span>Justify text</span>
                <input type="checkbox" className="h-5 w-5 accent-sky-500" checked={settings.justify} onChange={(e) => set({ justify: e.target.checked })} />
              </label>
            </ReaderGroup>
          )}
          <ReaderGroup title={fixed ? "Pages" : "Page layout"} line={t.fg}>
            {!fixed && (
              <>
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
              </>
            )}
              <label className="flex items-center justify-between">
                <span>Page-turn animation{reducedMotion() && <span className="block text-xs opacity-60">Off: your device asks for less motion</span>}</span>
                <input type="checkbox" className="h-5 w-5 accent-sky-500" checked={settings.animated} onChange={(e) => set({ animated: e.target.checked })} />
              </label>
          </ReaderGroup>
          {fixed && format === "pdf" && (
            <ReaderGroup title="Scans and PDFs" line={t.fg}>
                <div>
                  <div className="mb-1.5 opacity-60">Pages on screen</div>
                  <div className="flex gap-2">
                    <button className={seg(settings.pdfSpread === "auto")} onClick={() => set({ pdfSpread: "auto" })}>Two pages on wide screens</button>
                    <button className={seg(settings.pdfSpread === "single")} onClick={() => set({ pdfSpread: "single" })}>Single page</button>
                  </div>
                  <div className="mb-1.5 mt-4 opacity-60">Scan clean-up</div>
                  <div className="flex gap-2">
                    <button className={seg(settings.pdfTrim)} aria-pressed={settings.pdfTrim} onClick={() => set({ pdfTrim: !settings.pdfTrim })}>Trim dark edges</button>
                    <button className={seg(settings.pdfContrast)} aria-pressed={settings.pdfContrast} onClick={() => set({ pdfContrast: !settings.pdfContrast })}>Boost contrast</button>
                  </div>
                  <p className="mt-1.5 text-xs opacity-60">For photographed or scanned pages. Trim leaves out the dark border; contrast makes small print darker on whiter paper.</p>
                  <div className="mb-1.5 mt-4 opacity-60">Scans with two pages on each sheet</div>
                  <div className="flex gap-2">
                    <button className={seg(!splitOn)} onClick={() => chooseSplit(false)}>Whole sheets</button>
                    <button className={seg(splitOn)} onClick={() => chooseSplit(true)}>Split into pages</button>
                  </div>
                  <p className="mt-1.5 text-xs opacity-60">Cuts each wide sheet in half, {rtl ? "right half first" : "left half first"}. {libTwoPage && splitPref === null ? "Chosen by the library for this book; your choice here overrides it on this device." : "Remembered for this book on this device."}</p>
                </div>
            </ReaderGroup>
          )}
          <ReaderGroup title="While reading" line={t.fg}>
          <label className="flex items-center justify-between">
            <span>Auto-hide toolbars</span>
            <input type="checkbox" className="h-5 w-5 accent-sky-500" checked={settings.autoHide} onChange={(e) => set({ autoHide: e.target.checked })} />
          </label>
          <label className="flex items-center justify-between">
            <span>Show “Mark my place” button</span>
            <input type="checkbox" className="h-5 w-5 accent-sky-500" checked={settings.markPlace} onChange={(e) => set({ markPlace: e.target.checked })} />
          </label>
          {"wakeLock" in navigator && (
            <label className="flex items-center justify-between">
              <span>Keep screen on while reading</span>
              <input type="checkbox" className="h-5 w-5 accent-sky-500" checked={settings.keepAwake} onChange={(e) => set({ keepAwake: e.target.checked })} />
            </label>
          )}
          </ReaderGroup>
          {fixed ? <p className="text-xs opacity-60">PDFs and comics keep their original layout, so font and spacing options don't apply.</p>
            : <button className="w-full rounded-md border border-current/20 py-2 opacity-70" onClick={() => setSettings(DEFAULTS)}>Reset to defaults</button>}
          <p className="hidden text-xs opacity-60 md:block">Keys: ← → turn pages · T contents · / search · D display · M toolbars · Esc close</p>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
