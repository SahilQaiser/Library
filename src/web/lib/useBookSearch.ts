import { useCallback, useRef, useState, type MutableRefObject } from "react";

export interface SearchHit { target: string | number; pre: string; match: string; post: string }
export interface SearchGroup { label: string; hits: SearchHit[] }

const MAX_HITS = 500;
const CONTEXT = 50;

/** Search inside the open book. Reflowable books use foliate's own search; PDFs search each page's text. */
export function useBookSearch(viewRef: MutableRefObject<any>) {
  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState<SearchGroup[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [searched, setSearched] = useState<string | null>(null); // the query the shown results are for
  const [capped, setCapped] = useState(false);
  const run_ = useRef(0); // bumps on every search so an older one stops quietly

  const clear = useCallback(() => {
    run_.current++;
    try { viewRef.current?.clearSearch?.(); } catch { /* nothing drawn */ }
    setGroups([]); setSearched(null); setRunning(false); setProgress(0); setCapped(false);
  }, [viewRef]);

  const run = useCallback(async (raw: string) => {
    const q = raw.trim();
    const view = viewRef.current;
    if (!view || !q) return clear();
    const mine = ++run_.current;
    const live = () => run_.current === mine;
    setGroups([]); setSearched(q); setRunning(true); setProgress(0); setCapped(false);
    let total = 0;
    const found: SearchGroup[] = [];
    const push = (g: SearchGroup) => { found.push(g); total += g.hits.length; setGroups([...found]); };
    try {
      if (view.isFixedLayout) {
        // PDF: look through each page's text
        const sections = view.book.sections as { getText?: () => Promise<string> }[];
        const needle = q.toLocaleLowerCase();
        for (let i = 0; i < sections.length && live(); i++) {
          const text = (await sections[i]!.getText?.()) ?? "";
          const lower = text.toLocaleLowerCase();
          const hits: SearchHit[] = [];
          for (let at = lower.indexOf(needle); at !== -1 && total + hits.length < MAX_HITS; at = lower.indexOf(needle, at + needle.length)) {
            hits.push({
              target: i,
              pre: text.slice(Math.max(0, at - CONTEXT), at).replace(/\s+/g, " ").trimStart(),
              match: text.slice(at, at + needle.length),
              post: text.slice(at + needle.length, at + needle.length + CONTEXT).replace(/\s+/g, " ").trimEnd(),
            });
          }
          if (hits.length) push({ label: `Page ${i + 1}`, hits });
          setProgress((i + 1) / sections.length);
          if (total >= MAX_HITS) { setCapped(true); break; }
        }
      } else {
        for await (const r of view.search({ query: q })) {
          if (!live()) break;
          if (r === "done") break;
          if (typeof r.progress === "number") setProgress(r.progress);
          if (r.subitems) {
            const room = MAX_HITS - total;
            push({
              label: r.label || "Book",
              hits: r.subitems.slice(0, room).map((s: any) => ({ target: s.cfi, pre: s.excerpt.pre, match: s.excerpt.match, post: s.excerpt.post })),
            });
            if (total >= MAX_HITS) { setCapped(true); break; }
          }
        }
      }
    } catch { /* a section that can't be read is skipped; keep what was found */ }
    if (live()) { setRunning(false); setProgress(1); }
  }, [viewRef, clear]);

  const total = groups.reduce((n, g) => n + g.hits.length, 0);
  return { query, setQuery, groups, running, progress, searched, capped, total, run, clear };
}
