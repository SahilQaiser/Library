/**
 * Where to go after signing in: only a page of this app. Anything that could resolve to another site
 * (// or /\ prefixes, tabs or newlines the browser would strip, other origins) falls back to the home page.
 */
export function safeNext(n: string | null, origin = typeof location !== "undefined" ? location.origin : "http://localhost"): string {
  if (!n || !n.startsWith("/") || /[\x00-\x20\x7f\\]/.test(n) || n.startsWith("//")) return "/";
  try {
    const u = new URL(n, origin);
    if (u.origin !== origin || u.pathname.startsWith("/login")) return "/";
    return u.pathname + u.search + u.hash;
  } catch { return "/"; }
}
