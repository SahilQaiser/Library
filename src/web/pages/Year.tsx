import { useEffect, useMemo, useState } from "react";
import { RowsSkeleton } from "../components/Skeleton";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, ApiError } from "../lib/api";
import Cover from "../components/Cover";
import { useLibraryName } from "../lib/libraryName";
import { bestStreak } from "../lib/useStats"; // the same streak rule Home and Stats use

interface Day { day: string; seconds: number; pages: number; words: number; sentences: number }
interface BookRow { id: string; title: string; authors: string[]; hasCover: boolean; coverV: number }
interface Data { year: number; years: number[]; prev: { seconds: number; pages: number; finished: number }; days: Day[]; books: (BookRow & { seconds: number; pages: number })[]; finished: (BookRow & { at: number })[] }

const MIN_ACTIVE = 60; // seconds that make a day count towards a streak (same as useStats)
const AI_STYLES: [string, string][] = [["cozy", "Cozy reading nook"], ["watercolor", "Watercolour"], ["retro", "Retro poster"], ["papercut", "Paper-cut"], ["night", "Night sky"], ["minimal", "Bold minimal"]];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const hours = (s: number) => (s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(s >= 36000 ? 0 : 1)} h`);

/** Draw the year as a picture you can save and share. */
function poster(year: number, s: { finished: number; seconds: number; pages: number; streak: number; top: string | null; busiest: string | null; name: string }): Promise<Blob | null> {
  const W = 1080, H = 1350;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d")!;
  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, "#1f5d44"); g.addColorStop(1, "#16352b");
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.textAlign = "center"; x.fillStyle = "#f4efe3";
  x.font = "bold 40px Georgia, serif"; x.globalAlpha = 0.75; x.fillText("MY YEAR IN READING", W / 2, 150); x.globalAlpha = 1;
  x.font = "bold 220px Georgia, serif"; x.fillText(String(year), W / 2, 360);
  const big = (n: string, label: string, cx: number, cy: number) => {
    x.font = "bold 150px Georgia, serif"; x.fillStyle = "#fff"; x.fillText(n, cx, cy);
    x.font = "34px Georgia, serif"; x.fillStyle = "#cfe3d8"; x.fillText(label, cx, cy + 66);
  };
  big(String(s.finished), s.finished === 1 ? "book finished" : "books finished", W / 2, 600);
  big(hours(s.seconds).replace(" h", "").replace(" min", ""), s.seconds < 3600 ? "minutes read" : "hours read", W / 4, 860);
  big(s.pages.toLocaleString(), "pages turned", (3 * W) / 4, 860);
  x.font = "bold 44px Georgia, serif"; x.fillStyle = "#f4efe3";
  if (s.streak > 0) x.fillText(`${s.streak}-day longest streak`, W / 2, 1040);
  x.font = "32px Georgia, serif"; x.fillStyle = "#cfe3d8";
  const clip = (t: string) => (t.length > 44 ? t.slice(0, 43) + "…" : t);
  if (s.top) x.fillText(`Most read: ${clip(s.top)}`, W / 2, 1110);
  if (s.busiest) x.fillText(`Busiest month: ${s.busiest}`, W / 2, 1160);
  x.font = "28px Georgia, serif"; x.globalAlpha = 0.6; x.fillText(s.name || "Library", W / 2, 1290);
  return new Promise((res) => c.toBlob(res, "image/png"));
}

/** A look back at a year of reading. */
export default function Year() {
  const now = new Date().getFullYear();
  const [year, setYear] = useState(now);
  const q = useQuery({ queryKey: ["year", year], queryFn: () => api<Data>(`/api/stats/year?year=${year}`), placeholderData: keepPreviousData });
  const other = year === now ? now - 1 : now; // the year the empty state suggests
  const [hover, setHover] = useState<number | null>(null);
  const [allBooks, setAllBooks] = useState(false);
  const libraryName = useLibraryName();
  const [picOpen, setPicOpen] = useState(false);
  const [showTop, setShowTop] = useState(true);
  const [pic, setPic] = useState<{ url: string; blob: Blob } | null>(null);
  const [picMsg, setPicMsg] = useState<{ ok: boolean; text: string }>({ ok: true, text: "" });
  const [ai, setAi] = useState<{ url: string; blob: Blob } | null>(null); // the AI poster, if one has been made (the plain picture stays underneath)
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStyle, setAiStyle] = useState("cozy");
  const aiStatus = useQuery({ queryKey: ["year-picture-status"], queryFn: () => api<{ enabled: boolean; left: number; perDay: number }>("/api/stats/year-picture/status"), enabled: picOpen });
  useEffect(() => () => { if (ai) URL.revokeObjectURL(ai.url); }, [ai]);
  useEffect(() => { setAi(null); }, [year, picOpen]); // a poster belongs to the year it was made for
  const [madeAt, setMadeAt] = useState<number | null>(null); // when the saved poster was made (ms)
  const [saved, setSaved] = useState(false); // the poster on show is the one kept on the server
  useEffect(() => { // open the poster made earlier for this year, if there is one
    setSaved(false);
    if (!picOpen) return;
    let gone = false;
    fetch(`/api/stats/year-picture/${year}`, { credentials: "same-origin" })
      .then(async (r) => { if (!r.ok || gone) return; const blob = await r.blob(); if (!gone) { setAi({ blob, url: URL.createObjectURL(blob) }); setSaved(true); setMadeAt(Number(r.headers.get("x-made-at")) * 1000 || null); } })
      .catch(() => {});
    return () => { gone = true; };
  }, [year, picOpen]);
  const removeSaved = async () => {
    try { await api(`/api/stats/year-picture/${year}`, { method: "DELETE" }); setAi(null); setSaved(false); setPicMsg({ ok: true, text: "Removed the saved picture." }); }
    catch { setPicMsg({ ok: false, text: "Couldn’t remove it. Please try again." }); }
  };
  const m = useMemo(() => {
    const days = q.data?.days ?? [];
    const sum = (f: (d: Day) => number) => days.reduce((a, d) => a + f(d), 0);
    const byMonth = Array.from({ length: 12 }, () => 0);
    for (const d of days) byMonth[Number(d.day.slice(5, 7)) - 1]! += d.seconds;
    const active = days.filter((d) => d.seconds >= MIN_ACTIVE);
    const best = bestStreak(days);
    const maxMonth = Math.max(...byMonth);
    const bestDay = [...days].sort((a, b) => b.seconds - a.seconds)[0];
    return { seconds: sum((d) => d.seconds), pages: sum((d) => d.pages), words: sum((d) => d.words), activeDays: active.length, byMonth, maxMonth, busiest: maxMonth > 0 ? MONTHS[byMonth.indexOf(maxMonth)]! : null, streak: best, bestDay };
  }, [q.data]);
  const shown = q.data && q.data.year === year ? q.data : null; // while another year loads we keep the old numbers on screen, dimmed
  const emptyNow = !!shown && m.seconds === 0 && shown.finished.length === 0;
  const oq = useQuery({ queryKey: ["year", other], queryFn: () => api<Data>(`/api/stats/year?year=${other}`), enabled: emptyNow });
  const otherHas = !!oq.data && (oq.data.finished.length > 0 || oq.data.days.some((x) => x.seconds > 0));

  const d = q.data;
  const years = useMemo(() => [...new Set([now, year, ...(d?.years ?? [now - 1])])].sort((a, b) => b - a), [d, year, now]);
  const vs = (cur: number, before: number | undefined, show: (n: number) => string) =>
    d && d.year === year && year - 1 >= 2000 && before ? `${cur > before ? "up from" : cur < before ? "down from" : "same as"} ${show(before)} in ${year - 1}` : undefined;
  const empty = !!d && m.seconds === 0 && d.finished.length === 0;
  const stale = !!d && d.year !== year; // the other year is still loading
  const tile = (label: string, value: string, note?: string) => <div className="card p-4"><div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div><div className="mt-1 font-serif text-2xl font-bold tabular-nums">{value}</div>{note && <div className="mt-0.5 text-xs text-muted">{note}</div>}</div>;

  // The picture is drawn when the panel is open, and again when you change what it shows.
  useEffect(() => {
    if (!picOpen || !d || stale || empty) return;
    let url = "", gone = false;
    setPic(null);
    poster(year, { finished: d.finished.length, seconds: m.seconds, pages: m.pages, streak: m.streak, top: showTop ? d.books[0]?.title ?? null : null, busiest: m.busiest, name: libraryName })
      .then((blob) => { if (gone) return; if (!blob) { setPicMsg({ ok: false, text: "Couldn’t make the picture. Please try again." }); return; } url = URL.createObjectURL(blob); setPic({ url, blob }); })
      .catch(() => { if (!gone) setPicMsg({ ok: false, text: "Couldn’t make the picture. Please try again." }); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [picOpen, d, stale, empty, year, m, showTop, libraryName]);
  const cur = ai ?? pic; // what is on show: the AI poster once made, else the plain picture
  const mime = cur?.blob.type === "image/jpeg" ? "image/jpeg" : "image/png";
  const fileName = `my-${year}-in-reading.${mime === "image/jpeg" ? "jpg" : "png"}`;
  const canShare = typeof navigator !== "undefined" && !!navigator.canShare && typeof File !== "undefined" && navigator.canShare({ files: [new File([], fileName, { type: mime })] });
  const makeAi = async () => {
    if (!d || aiBusy) return;
    setAiBusy(true); setPicMsg({ ok: true, text: "" });
    try {
      const res = await fetch("/api/stats/year-picture", {
        method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin",
        body: JSON.stringify({ year, finished: d.finished.length, minutes: Math.round(m.seconds / 60), pages: m.pages, streak: m.streak, busiest: m.busiest ? MONTHS.indexOf(m.busiest) : null, topBookId: showTop ? d.books[0]?.id ?? null : null, style: aiStyle }),
      });
      if (!res.ok) throw new ApiError(res.status, ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn’t make the AI picture. Please try again.");
      const blob = await res.blob();
      setAi({ blob, url: URL.createObjectURL(blob) }); setSaved(true); setMadeAt(Date.now());
      setPicMsg({ ok: true, text: "Made with AI and saved here, so you can come back to it. Check the words before you share: it can slip on spelling or numbers." });
    } catch (e) { setPicMsg({ ok: false, text: e instanceof Error ? e.message : "Couldn’t make the AI picture. Please try again." }); }
    finally { setAiBusy(false); void aiStatus.refetch(); }
  };
  const download = () => {
    if (!cur) return;
    const a = document.createElement("a"); a.href = cur.url; a.download = fileName;
    (document.body as any).append(a); a.click(); a.remove();
    setPicMsg({ ok: true, text: "Saved to your downloads." });
  };
  const share = async () => {
    if (!cur) return;
    try { await navigator.share({ files: [new File([cur.blob], fileName, { type: mime })], title: `My ${year} in reading` }); setPicMsg({ ok: true, text: "Shared." }); }
    catch (e: any) { if (e?.name !== "AbortError") setPicMsg({ ok: false, text: "Couldn’t share. Try saving it instead." }); }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Your {year} in reading</h1>
          <p className="mt-1 text-sm text-muted">Only you can see this. <Link to="/stats" className="text-link hover:underline">Back to reading stats</Link></p>
        </div>
        <div className={`ml-auto ${years.length > 3 ? "" : "inline-flex overflow-hidden rounded-md border border-line text-sm"}`} role={years.length > 3 ? undefined : "group"} aria-label={years.length > 3 ? undefined : "Year"}>
          {years.length > 3 ? (
            <select className="input !w-auto" aria-label="Year" value={year} onChange={(e) => { setYear(Number(e.target.value)); setHover(null); }}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
          ) : years.map((y, i) => <button key={y} aria-pressed={year === y} onClick={() => { setYear(y); setHover(null); }} className={`tap px-3.5 py-2 ${i ? "border-l border-line" : ""} ${year === y ? "bg-sunken font-semibold" : "hover:bg-sunken"}`}>{y}</button>)}
        </div>
      </div>

      <p role="status" className="sr-only">{d && !stale && !empty ? `${year}: ${d.finished.length} book${d.finished.length === 1 ? "" : "s"} finished, ${hours(m.seconds)} read.` : stale ? `Loading ${year}…` : ""}</p>
      {((!d && q.isLoading) || (stale && empty)) && <RowsSkeleton cover={false} />}
      {!d && q.isError && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load your year. Check your connection. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>}
      {d && q.isError && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Couldn’t load {year}. <button className="ml-2 underline" onClick={() => void q.refetch()}>Try again</button></p>}
      {d && empty && !stale && (
        <div className="card px-6 py-12 text-center text-muted">
          <p>Nothing recorded for {year}. Reading you do from now on shows up here.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {otherHas && <button className="btn" onClick={() => setYear(other)}>See {other} instead</button>}
            <Link to="/books" className={otherHas ? "btn-ghost" : "btn"}>Choose a book</Link>
          </div>
        </div>
      )}
      {d && !empty && (
        <div className={`space-y-6 ${stale ? "opacity-50" : ""}`} aria-busy={stale}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {tile("Books finished", String(d.finished.length), vs(d.finished.length, d.prev.finished, String))}
            {tile("Time read", hours(m.seconds), [`${m.activeDays} reading day${m.activeDays === 1 ? "" : "s"}`, vs(m.seconds, d.prev.seconds, hours)].filter(Boolean).join(" · "))}
            {tile("Pages turned", m.pages.toLocaleString(), vs(m.pages, d.prev.pages, (n) => n.toLocaleString()))}
            {tile("Longest streak", `${m.streak} day${m.streak === 1 ? "" : "s"}`, `in ${year}`)}
            {m.words > 0 && tile("Words read", m.words >= 10000 ? `${Math.round(m.words / 1000).toLocaleString()}k` : m.words.toLocaleString())}
            {m.activeDays > 0 && tile("Average reading day", hours(m.seconds / m.activeDays), "on days you read")}
          </div>

          <section className="card p-4">
            <h2 className="font-serif text-lg font-bold">Month by month</h2>
            <div className="relative mt-4 flex h-36 items-end gap-2 border-b border-line" role="group" tabIndex={0}
              aria-label={`Time read each month of ${year}. Busiest: ${m.busiest ?? "none"}. Use the left and right arrow keys to hear each month.`}
              onFocus={(e) => { if (e.target === e.currentTarget && hover === null) setHover(m.busiest ? MONTHS.indexOf(m.busiest) : 0); }}
              onBlur={(e) => { if (e.target === e.currentTarget) setHover(null); }}
              onKeyDown={(e) => {
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
                e.preventDefault();
                const at = hover ?? 0;
                setHover(e.key === "Home" ? 0 : e.key === "End" ? 11 : Math.max(0, Math.min(11, at + (e.key === "ArrowRight" ? 1 : -1))));
              }}>
              <span aria-hidden className="pointer-events-none absolute left-0 top-0 z-10 rounded bg-surface/85 px-1 text-xs tabular-nums text-muted">{hours(m.maxMonth)}</span>
              {m.byMonth.map((s, i) => (
                <div key={i} className="relative flex h-full min-w-0 flex-1 items-end" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => setHover(hover === i ? null : i)}>
                  <div className={`w-full rounded-t-[3px] ${hover === i ? "bg-accent-hover" : "bg-accent"}`} style={{ height: `${s ? Math.max(3, (s / m.maxMonth) * 100) : 0}%` }} />
                  {hover === i && (
                    <div className="pointer-events-none absolute bottom-full z-10 mb-1 -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-surface px-2 py-1 text-xs shadow-lg" style={{ left: i < 2 ? "40%" : i > 9 ? "-30%" : "50%" }}>
                      {MONTHS[i]}: <strong>{s ? hours(s) : "none"}</strong>
                    </div>
                  )}
                </div>
              ))}
            </div>
            {hover !== null && <p role="status" className="sr-only">{MONTHS[hover]}: {m.byMonth[hover] ? hours(m.byMonth[hover]!) : "no reading"}</p>}
            <ul className="sr-only">{m.byMonth.map((s, i) => <li key={i}>{MONTHS[i]}: {s ? hours(s) : "no reading"}</li>)}</ul>
            <div aria-hidden className="mt-1 flex gap-2 text-xs text-muted">{MONTHS.map((n) => <span key={n} className="min-w-0 flex-1 text-center">{n}</span>)}</div>
            {m.busiest && <p className="mt-3 text-sm text-muted">Busiest month: <strong className="text-ink">{m.busiest}</strong>{m.bestDay ? <> · best day {new Date(`${m.bestDay.day}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long" })} ({hours(m.bestDay.seconds)})</> : null}</p>}
          </section>

          {d.books.length > 0 && (
            <section>
              <h2 className="border-b border-line pb-2 font-serif text-lg font-bold">Most read</h2>
              <ol className="card mt-3 divide-y divide-line overflow-hidden">
                {d.books.slice(0, allBooks ? 10 : 3).map((b, i) => (
                  <li key={b.id} className="flex items-center gap-3 px-4 py-3">
                    <span className="w-5 text-sm tabular-nums text-muted">{i + 1}</span>
                    <Cover book={b} className="w-9 shrink-0" />
                    <div className="min-w-0 flex-1"><Link to={`/book/${b.id}`} dir="auto" className="line-clamp-1 font-medium text-link hover:underline">{b.title}</Link><div dir="auto" className="line-clamp-1 text-xs text-muted">{b.authors.join(", ") || "Unknown author"}</div></div>
                    <span className="shrink-0 text-sm tabular-nums text-muted">{hours(b.seconds)}</span>
                  </li>
                ))}
              </ol>
              {d.books.length > 3 && <button className="btn-ghost mt-3 w-full" aria-expanded={allBooks} onClick={() => setAllBooks(!allBooks)}>{allBooks ? "Show fewer" : `Show all ${d.books.length}`}</button>}
            </section>
          )}

          {d.finished.length > 0 && (
            <section>
              <h2 className="border-b border-line pb-2 font-serif text-lg font-bold">Finished in {year}</h2>
              <ul className="card mt-3 divide-y divide-line overflow-hidden">
                {d.finished.map((b) => (
                  <li key={b.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <Cover book={b} className="w-7 shrink-0" />
                    <Link to={`/book/${b.id}`} dir="auto" className="min-w-0 flex-1 truncate text-link hover:underline">{b.title}</Link>
                    <span className="shrink-0 text-xs text-muted">{new Date(b.at * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!picOpen ? (
            <button className="btn" disabled={stale} onClick={() => { setPicOpen(true); setPicMsg({ ok: true, text: "" }); }}>Make a picture to share</button>
          ) : (
            <section className="card space-y-3 p-4" aria-label="Your year as a picture">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-serif text-lg font-bold">Your picture</h2>
                <button className="btn-ghost !py-1.5" onClick={() => { setPicOpen(false); setPic(null); }}>Close</button>
              </div>
              <div className="mx-auto w-full max-w-xs">
                {cur ? <img src={cur.url} alt={`Your ${year} in reading: ${d.finished.length} book${d.finished.length === 1 ? "" : "s"} finished, ${hours(m.seconds)} read.`} className="w-full rounded-md border border-line" />
                  : <div className="aspect-[1080/1350] w-full animate-pulse rounded-md bg-sunken" aria-hidden />}
              </div>
              {ai && saved && madeAt && <p className="text-center text-xs text-muted">Last generated {new Date(madeAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</p>}
              {d.books[0] && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[var(--c-accent)]" checked={showTop} onChange={(e) => setShowTop(e.target.checked)} />Show my most-read book on it</label>}
              <div className="flex flex-wrap gap-2">
                {canShare && <button className="btn" disabled={!cur} onClick={() => void share()}>Share</button>}
                <button className={canShare ? "btn-ghost" : "btn"} disabled={!cur} onClick={download}>Save picture</button>
              </div>
              {aiStatus.data?.enabled && (
                <div className="space-y-1 border-t border-line pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <select className="input !w-auto" aria-label="Style of the AI picture" value={aiStyle} disabled={aiBusy} onChange={(e) => setAiStyle(e.target.value)}>{AI_STYLES.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
                    <button className="btn-ghost" disabled={aiBusy || stale || aiStatus.data.left < 1} onClick={() => void makeAi()}>{aiBusy ? "Drawing… this can take a minute" : ai ? "Try another with AI" : "Make it with AI"}</button>
                    {ai && <button className="btn-ghost" disabled={aiBusy} onClick={() => setAi(null)}>Show the simple picture</button>}
                    {saved && <button className="btn-ghost" disabled={aiBusy} onClick={() => void removeSaved()}>Remove saved picture</button>}
                  </div>
                  <p className="text-xs text-muted">{aiStatus.data.left < 1 ? `You’ve used today’s ${aiStatus.data.perDay} AI pictures, or the library’s AI limit for today is used up. The simple picture still works.` : `Drawn by Google’s Gemini from your year’s numbers${showTop && d.books[0] ? " and the name of your most-read book" : ""}. ${aiStatus.data.left} ${aiStatus.data.left === 1 ? "try" : "tries"} left today.`}</p>
                </div>
              )}
              <p role="status" className={picMsg.text && picMsg.ok ? "text-sm text-muted" : "sr-only"}>{picMsg.ok ? picMsg.text : ""}</p>
              {!picMsg.ok && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{picMsg.text}</p>}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
