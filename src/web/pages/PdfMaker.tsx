import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { AiStatus } from "../components/AiLimits";

interface Themes { themes: { id: string; label: string; blurb: string }[]; sizes: string[] }
interface Result { html: string; size: string; theme: string }

const ACCEPT = ".txt,.md,.markdown,.pdf,.png,.jpg,.jpeg,.webp,.heic,.heif,text/plain,application/pdf,image/*";
const PROMPT_KEY = "toolkit.pdf.prompt"; // the last extra instructions, kept on this device
const THEME_KEY = "toolkit.pdf.theme", SIZE_KEY = "toolkit.pdf.size";
const remember = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked: it just isn't remembered */ } };
const recall = (k: string, d: string) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const savedPrompt = () => { try { return localStorage.getItem(PROMPT_KEY) ?? ""; } catch { return ""; } };
const mb = (n: number) => (n / 1048576).toFixed(1);

/** Admin toolkit: a file + a theme in, a finished book out. Gemini lays the book out; the browser saves it as a PDF. */
export default function PdfMaker() {
  const qc = useQueryClient();
  const themes = useQuery({ queryKey: ["toolkit-themes"], queryFn: () => api<Themes>("/api/toolkit/themes"), staleTime: Infinity });
  const status = useQuery({ queryKey: ["ai-cover-status"], queryFn: () => api<AiStatus>("/api/ai-cover/status"), staleTime: 60_000 });
  const [file, setFile] = useState<File | null>(null);
  const [theme, setTheme] = useState(() => recall(THEME_KEY, "classic"));
  const [style, setStyle] = useState("");
  const [size, setSize] = useState(() => recall(SIZE_KEY, "A4"));
  const [keep, setKeep] = useState(true);
  const [prompt, setPrompt] = useState(savedPrompt);
  const changePrompt = (v: string) => { setPrompt(v); try { if (v) localStorage.setItem(PROMPT_KEY, v); else localStorage.removeItem(PROMPT_KEY); } catch { /* storage blocked: it just isn't remembered */ } };
  const frame = useRef<HTMLIFrameElement>(null);

  const run = useMutation({
    mutationFn: () => {
      const f = new FormData();
      f.set("file", file!); f.set("theme", theme); f.set("style", style); f.set("size", size); f.set("keep", keep ? "1" : "0"); f.set("prompt", prompt);
      return api<Result>("/api/toolkit/pdf", { method: "POST", body: f });
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ["ai-cover-status"] }),
  });
  const res = run.data;
  const left = status.data ? Math.max(0, status.data.toolkit.cap - status.data.toolkit.used) : null;

  const savePdf = () => { frame.current?.contentWindow?.focus(); frame.current?.contentWindow?.print(); };
  const saveHtml = () => {
    if (!res) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([res.html], { type: "text/html" }));
    a.download = `${(file?.name ?? "book").replace(/\.[^.]+$/, "")}.html`;
    a.click(); window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  if (status.data && !status.data.enabled) return <div className="mx-auto max-w-3xl"><p className="card p-4 text-sm">Gemini isn’t set up. Add the GEMINI_API_KEY secret to use this tool.</p></div>;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/admin/toolkit" className="text-sm text-link hover:underline">← Toolkit</Link>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Make a PDF with AI</h1>
        {left !== null && <span className="ml-auto text-sm text-muted">{left} of {status.data!.toolkit.cap} runs left today</span>}
      </div>

      <form className="card space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); if (file) run.mutate(); }}>
        <div>
          <label htmlFor="pm-file" className="mb-1 block text-sm font-medium">File</label>
          <input id="pm-file" type="file" accept={ACCEPT} className="input" onChange={(e) => { setFile(e.target.files?.[0] ?? null); run.reset(); }} />
          <p className="mt-1 text-xs text-muted">Text (.txt, .md), a PDF, or a picture of a page (PNG, JPEG, WebP, HEIC). Up to 15 MB.{file ? ` Chosen: ${file.name} (${mb(file.size)} MB).` : ""}</p>
        </div>

        <fieldset>
          <legend className="mb-1 text-sm font-medium">Theme</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(themes.data?.themes ?? []).map((t) => (
              <label key={t.id} className={`cursor-pointer rounded-md border p-3 text-sm ${theme === t.id ? "border-link bg-sunken" : "border-line"}`}>
                <input type="radio" name="theme" className="mr-2" checked={theme === t.id} onChange={() => { setTheme(t.id); remember(THEME_KEY, t.id); }} />
                <span className="font-medium">{t.label}</span>
                <span className="mt-0.5 block text-xs text-muted">{t.blurb}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <label htmlFor="pm-style" className="mb-1 block text-sm font-medium">Your own style (optional)</label>
          <input id="pm-style" className="input" maxLength={400} value={style} onChange={(e) => setStyle(e.target.value)} placeholder="e.g. deep green and gold, old manuscript feel" />
          <p className="mt-1 text-xs text-muted">If you write one, it is used on top of the theme above.</p>
        </div>

        <div className="flex flex-wrap gap-4">
          <div>
            <label htmlFor="pm-size" className="mb-1 block text-sm font-medium">Paper size</label>
            <select id="pm-size" className="input !w-40" value={size} onChange={(e) => { setSize(e.target.value); remember(SIZE_KEY, e.target.value); }}>
              {(themes.data?.sizes ?? ["A4"]).map((s) => <option key={s} value={s}>{s === "Trade" ? "Trade (6 × 9 in)" : s}</option>)}
            </select>
          </div>
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Keep the wording exactly (only fix typos and scan mistakes)</label>
        </div>

        <div>
          <label htmlFor="pm-prompt" className="mb-1 block text-sm font-medium">Extra instructions (optional, remembered on this device)</label>
          <textarea id="pm-prompt" className="input min-h-24" maxLength={2000} value={prompt} onChange={(e) => changePrompt(e.target.value)} placeholder="e.g. put each poem on its own page; add a dedication page; use a larger font" />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button className="btn" disabled={!file || run.isPending || left === 0}>{run.isPending ? "Laying out your book…" : res ? "Make it again" : "Make the PDF"}</button>
          {run.isPending && <span role="status" className="text-sm text-muted">This can take a minute or two for longer files.</span>}
        </div>
        {run.isError && <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-800 dark:text-red-300">{(run.error as Error).message}</p>}
      </form>

      {res && (
        <section className="card space-y-3 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-serif text-lg font-bold">Preview</h2>
            <span className="text-xs text-muted">{res.theme} · {res.size}</span>
            <span className="ml-auto flex flex-wrap gap-2">
              <button className="btn !py-1.5" onClick={savePdf}>Save as PDF</button>
              <button className="btn-ghost !py-1.5 text-sm" onClick={saveHtml}>Download HTML</button>
            </span>
          </div>
          <p className="text-sm text-muted">“Save as PDF” opens your browser’s print window. Choose <b>Save as PDF</b> as the printer, and turn on <b>Background graphics</b> so the colours print. To add it to the library, save the PDF and then <Link to="/upload" className="text-link hover:underline">upload it</Link>.</p>
          <iframe ref={frame} title="Book preview" sandbox="allow-same-origin allow-modals" srcDoc={res.html} className="h-[70vh] w-full rounded-md border border-line bg-white" />
        </section>
      )}
    </div>
  );
}
