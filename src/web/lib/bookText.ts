// Descriptions often arrive as HTML: keep the paragraph and line breaks, drop everything else
export const stripHtml = (h: string) => {
  const spaced = h.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, "\n\n");
  const text = new DOMParser().parseFromString(spaced, "text/html").body.textContent ?? "";
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
};

/** "ur" or "ur-PK" as a name ("Urdu"); a value that already is a name, or a code we can't name, is shown as it is. */
export const languageName = (code: string | null) => {
  if (!code) return null;
  if (!/^[a-z]{2,3}([-_][a-z0-9]+)?$/i.test(code.trim())) return code;
  try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code.trim().replace("_", "-")) ?? code; } catch { return code; }
};
