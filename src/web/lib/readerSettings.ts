// Reader appearance: themes, fonts, margins, and how they are applied to a foliate view.
// Also `deviceName`, shown when progress from another device is restored.
export type ThemeName = "dark" | "black" | "sepia" | "light";
export const THEMES: Record<ThemeName, { bg: string; fg: string; label: string }> = {
  light: { bg: "#ffffff", fg: "#1f2937", label: "Light" },
  sepia: { bg: "#f4ecd8", fg: "#433422", label: "Sepia" },
  dark: { bg: "#1b2333", fg: "#dbe3ef", label: "Dark" },
  black: { bg: "#000000", fg: "#b8bcc4", label: "Black" },
};
export const FONTS = {
  book: { label: "Book default", css: "" },
  serif: { label: "Serif", css: "Georgia, 'Iowan Old Style', 'Times New Roman', serif" },
  sans: { label: "Sans", css: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" },
} as const;
export const MARGINS = {
  narrow: { label: "Narrow", gap: "3%", max: "1000px" },
  medium: { label: "Medium", gap: "6%", max: "760px" },
  wide: { label: "Wide", gap: "12%", max: "620px" },
} as const;

export interface Settings {
  theme: ThemeName; font: keyof typeof FONTS; size: number; lineHeight: number;
  justify: boolean; margin: keyof typeof MARGINS; flow: "paginated" | "scrolled"; animated: boolean; autoHide: boolean; markPlace: boolean; /* show the "Mark my place" button */ keepAwake: boolean; // keep the screen on while reading
  brightness: number; // 30..100: how bright the page is (below 100 it is dimmed with a dark layer)
  pdfSpread: "auto" | "single"; // PDFs: two-page spreads on wide screens, or always one page
  pdfTrim: boolean; // scans: leave out the dark edges around the paper
  pdfContrast: boolean; // scans: make the print darker and the paper whiter
}
export const DEFAULTS: Settings = {
  theme: "dark", font: "book", size: 100, lineHeight: 1.6, justify: false, margin: "medium", flow: "paginated", animated: true, autoHide: true, markPlace: true, keepAwake: true, brightness: 100, pdfSpread: "auto", pdfTrim: false, pdfContrast: false,
};
export const loadSettings = (): Settings => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem("reader.settings") || "{}") }; }
  catch { return DEFAULTS; }
};

export const contentCss = (s: Settings) => {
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

export function applySettings(view: any, s: Settings) {
  const r = view?.renderer;
  if (!r) return;
  r.setStyles?.(contentCss(s));
  if (view.isFixedLayout) return; // PDFs/comics: pages are images, layout options don't apply
  const m = MARGINS[s.margin];
  r.setAttribute("flow", s.flow);
  r.setAttribute("gap", m.gap);
  r.setAttribute("max-inline-size", m.max);
  if (s.animated && !reducedMotion()) r.setAttribute("animated", ""); else r.removeAttribute("animated");
}

export const deviceName = () => {
  const ua = navigator.userAgent;
  return /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "Browser";
};

/** True when the device asks for less motion: page turns then jump instead of sliding, whatever the setting says. */
export const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
