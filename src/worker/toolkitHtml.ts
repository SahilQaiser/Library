// Makes the page Gemini wrote safe to show in the admin's preview and print: no scripts, no handlers, nothing fetched from outside.
// (The preview is also sandboxed without scripts, and the page carries its own content-security policy: three layers.)

export const PAGE_SIZES = { A4: "A4", A5: "A5", Letter: "letter", Trade: "6in 9in" } as const;
export type PageSize = keyof typeof PAGE_SIZES;

const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:";

/** Returns a complete, safe HTML document, or null when the reply isn't a finished page (empty, cut off, or just chat). */
export function cleanHtml(raw: string, size: PageSize = "A4"): string | null {
  let h = String(raw ?? "").trim();
  const fence = h.match(/```(?:html)?\s*\n([\s\S]*?)\n?```\s*$/i);
  if (fence) h = fence[1]!.trim();
  const start = h.search(/<!doctype\s+html|<html[\s>]/i);
  if (start < 0 || !/<body[\s>]/i.test(h) || !/<\/html\s*>/i.test(h)) return null;
  h = h.slice(start);
  h = h.replace(/<(script|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, "");
  h = h.replace(/<\/?(script|noscript|template|iframe|object|embed|frame|frameset|applet|form|input|button|base|link|meta)\b[^>]*>/gi, "");
  h = h.replace(/\s(?:on[a-z]+|formaction|srcdoc)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  h = h.replace(/\s(?:href|src|xlink:href|action)\s*=\s*(?:"\s*(?:javascript|vbscript|data:text)[^"]*"|'\s*(?:javascript|vbscript|data:text)[^']*')/gi, "");
  h = h.replace(/@import[^;]*;?/gi, "");
  h = h.replace(/expression\s*\(/gi, "(");
  const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}">`;
  const tail = `<style>@page{size:${PAGE_SIZES[size]}}</style>`;
  h = /<head[\s>][^>]*>/i.test(h) ? h.replace(/<head([\s>][^>]*)?>/i, (m) => `${m}${head}`) : h.replace(/<html([\s>][^>]*)?>/i, (m) => `${m}<head>${head}</head>`);
  h = /<\/head\s*>/i.test(h) ? h.replace(/<\/head\s*>/i, `${tail}</head>`) : h;
  return /^<!doctype/i.test(h) ? h : `<!DOCTYPE html>${h}`;
}
