import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { askPrompt, showAlert } from "../lib/dialog";
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useLibraryName } from "../lib/libraryName";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useOnline } from "../lib/offline";
import SecurityAlerts from "./SecurityAlerts";
import InstallPrompt from "./InstallPrompt";
import CommandPalette from "./CommandPalette";
import { OPEN_SEARCH_ALL } from "../lib/searchAll";
import { Ic, item } from "./NavIcon";
import AccountItems from "./AccountItems";
import { ADMIN_LINKS } from "../lib/nav";
import { useFocusTrap } from "../lib/useFocusTrap";

function Menu({ label, children, align = "right" }: { label: ReactNode; children: (close: () => void) => ReactNode; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useFocusTrap(panel, open);
  const arrows = (e: React.KeyboardEvent) => { // Up/Down/Home/End move between the menu items
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("a[href], button")).filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1)].focus();
  };
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);
  return (
    <div className="relative">
      <button className={`flex items-center gap-1 rounded-md px-2.5 py-1.5 text-sm hover:bg-sunken`} onClick={() => setOpen((v) => !v)} aria-expanded={open}>{label}</button>
      {open && (
        <>
          <div className="fixed inset-0 z-[36] bg-black/40 sm:bg-transparent" onClick={() => setOpen(false)} />
          <div ref={panel} onKeyDown={arrows} className={`card fixed inset-x-0 bottom-0 z-40 max-h-[85vh] overflow-y-auto !rounded-b-none py-1 shadow-xl sm:absolute sm:inset-x-auto sm:bottom-auto sm:top-full sm:mt-1 sm:max-h-none sm:min-w-48 sm:overflow-hidden sm:!rounded-b-lg ${align === "right" ? "sm:right-0" : "sm:left-0"}`} style={{ paddingBottom: "max(0.25rem, env(safe-area-inset-bottom))" }}>
            <div className="mx-auto my-2 h-1 w-10 rounded-full bg-line sm:hidden" aria-hidden />
            {children(() => setOpen(false))}
          </div>
        </>
      )}
    </div>
  );
}
export default function Layout() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const libraryName = useLibraryName();
  const online = useOnline();
  const openReqs = useQuery({ queryKey: ["requests-open"], queryFn: () => api<{ count: number }>("/api/requests/open-count"), enabled: user?.role === "admin" && online, refetchInterval: 120_000 });
  const waiting = openReqs.data?.count ?? 0;
  const versionQ = useQuery({ queryKey: ["version"], queryFn: () => api<{ id: string | null; at: string | null }>("/api/version"), enabled: online, staleTime: 5 * 60_000 });
  const approvalsQ = useQuery({ queryKey: ["approvals-count"], queryFn: () => api<{ count: number }>("/api/admin/approvals/count"), enabled: user?.role === "admin" && online, refetchInterval: 120_000 });
  const toApprove = approvalsQ.data?.count ?? 0;
  // opened with no network: land on the saved books rather than a library that can't load
  useEffect(() => { if (!navigator.onLine && pathname === "/") nav("/offline", { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [palette, setPalette] = useState<string | null>(null); // null = closed; a string = open, with that text typed in
  useEffect(() => { const on = (e: Event) => setPalette((e as CustomEvent<string>).detail ?? ""); window.addEventListener(OPEN_SEARCH_ALL, on); return () => window.removeEventListener(OPEN_SEARCH_ALL, on); }, []);
  useEffect(() => { // Ctrl/⌘ + K opens the quick search from anywhere
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((v) => (v === null ? "" : null)); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  const onMe = ["/me", "/stats", "/year", "/achievements", "/notes", "/offline", "/settings", "/sessions", "/requests", "/admin"].some((p) => pathname === p || pathname.startsWith(p + "/"));
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  const q = pathname === "/books" ? params.get("q") ?? "" : "";
  // Like an Android app: a main destination starts a fresh stack, so Back from it leaves instead of walking back through every page visited
  const top = (to: string, then?: () => void) => (e: MouseEvent<HTMLElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault(); then?.();
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx <= 0) { nav(to, { replace: true }); return; }
    window.addEventListener("popstate", () => nav(to, { replace: true }), { once: true });
    window.history.go(-idx);
  };

  const search = (value: string) => {
    const next = new URLSearchParams(pathname === "/books" ? params : undefined);
    if (value) next.set("q", value); else next.delete("q");
    nav({ pathname: "/books", search: next.toString() }, { replace: pathname === "/books" });
  };
  const link = ({ isActive }: { isActive: boolean }) =>
    `rounded-md px-2.5 py-1.5 text-sm ${isActive ? "font-semibold text-ink" : "text-muted hover:text-ink"}`;

  return (
    <div className="flex min-h-dvh flex-col pb-[calc(3.75rem+env(safe-area-inset-bottom))] sm:pb-0">
      {palette !== null && <CommandPalette initial={palette} onClose={() => setPalette(null)} />}
      <header className="sticky top-0 z-40 border-b border-line bg-page">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-5 py-3 sm:gap-4 sm:px-4 sm:py-2.5">
          <Link to="/" onClick={top("/")} className="flex min-w-0 shrink items-center gap-2 font-serif text-xl font-bold tracking-tight sm:shrink-0" title={libraryName || undefined}>
            <img src="/icon.svg" alt="" width={28} height={28} className="h-7 w-7 shrink-0 rounded-md" />
            <span className="max-w-[9.5rem] truncate sm:max-w-56" dir="auto">{libraryName || "Library"}</span>
          </Link>
          <nav className="hidden items-center sm:flex">
            <NavLink to="/books" onClick={top("/books")} className={link}>Books</NavLink>
            {user?.canUpload && <NavLink to="/upload" onClick={top("/upload")} className={link}>Upload</NavLink>}
          </nav>
          <div className="relative hidden min-w-0 flex-1 sm:block sm:max-w-md sm:flex-none sm:basis-96">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted">⌕</span>
            <input className="input !rounded-full !py-2 !pl-9 text-sm sm:!py-1.5 sm:!pl-8 sm:!pr-14" type="search" placeholder="Search books by title, author, series" value={q} onChange={(e) => search(e.target.value)} aria-label="Search books" />
            <button type="button" className="absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-line px-1.5 py-0.5 text-xs text-muted hover:bg-sunken sm:block" onClick={() => setPalette("")} title="Search everything: books, lists, highlights, journal and pages" aria-label="Open quick search"><kbd className="font-sans">{isMac ? "⌘" : "Ctrl"} K</kbd></button>
          </div>
          <div className="ml-auto flex items-center gap-1">
            {user?.role === "admin" && (
              <div className="hidden sm:block"><Menu label={<>Admin{toApprove > 0 && <span className="ml-1.5 rounded-full bg-accent px-1.5 py-0.5 text-xs font-semibold text-on-accent" title="Uploads waiting for approval">{toApprove}</span>} <span className="text-xs">▾</span></>}>
                {(close) => (
                  <>
                    {ADMIN_LINKS.map((l) => <Link key={l.to} to={l.to} className={item} onClick={close}><Ic d={l.d} />{l.label}{l.badge === "approvals" && toApprove > 0 ? ` (${toApprove})` : ""}</Link>)}
                  </>
                )}
              </Menu></div>
            )}
            <div className="hidden sm:block"><Menu label={
              <>
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-sunken text-xs font-semibold uppercase">{(user?.name || user?.email || "?")[0]}</span>
                <span className="hidden max-w-32 truncate md:inline">{user?.name || user?.email}</span>
              </>
            }>
              {(close) => (
                <>
                  <div className="border-b border-line px-4 py-2 text-xs text-muted">{user?.email}</div>
                  <Link to="/me" className={item} onClick={close}><Ic d="M4 19.5A2.5 2.5 0 016.5 17H20V3H6.5A2.5 2.5 0 004 5.5zM4 19.5V21h16" />My reading</Link>
                  {user?.canUpload && user.role !== "admin" && <Link to="/upload" className={item} onClick={close}><Ic d="M12 21V9m0 0l-4 4m4-4l4 4M4 3h16" />Upload books</Link>}
                  <div className="my-1 border-t border-line" />
                  <AccountItems close={close} />
                </>
              )}
            </Menu></div>
          </div>
        </div>
      </header>
      {online && <SecurityAlerts />}
      {online && <InstallPrompt />}
      {!online && (
        <div className="border-b border-amber-300 bg-amber-100 px-4 py-1.5 text-center text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          You’re offline. <Link to="/offline" className="font-medium underline">Read your saved books</Link>
        </div>
      )}
      <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-8 sm:px-4 sm:py-6"><Outlet /></main>
      <footer className="mt-10 border-t border-line bg-sunken/60 px-5 py-6 text-center sm:px-4">
        <p className="text-xs text-muted">Can’t find a book you’re looking for?</p>
        <Link to="/requests" className="mt-2 inline-flex rounded-full border border-line bg-surface px-4 py-1.5 text-sm font-medium text-link hover:bg-sunken">Request a book{waiting > 0 && <span className="ml-1.5 rounded-full bg-accent px-1.5 py-0.5 text-xs font-semibold text-on-accent" title="Requests waiting for you">{waiting}</span>}</Link>
        <p className="mt-4 text-xs text-muted" title={`Version ${__APP_VERSION__}${__APP_COMMIT__ ? `, commit ${__APP_COMMIT__}` : ""}${versionQ.data?.id ? `, deploy ${versionQ.data.id}` : ""}${versionQ.data?.at ? `, deployed ${new Date(versionQ.data.at).toLocaleString()}` : ""}`}>
          {__APP_VERSION__ === "dev" ? "dev build" : `v${__APP_VERSION__}`}{__APP_COMMIT__ && <> · {__APP_COMMIT__}</>}{versionQ.data?.id && <> · deploy {versionQ.data.id.slice(0, 8)}</>}
        </p>
      </footer>
      {/* phones: a tab bar for the four places you go most */}
      <nav className="fixed inset-x-0 bottom-0 z-[35] flex border-t border-line bg-page/95 backdrop-blur sm:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom)" }} aria-label="Main">
        {([
          { label: "Home", on: pathname === "/", d: "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10", go: top("/") , to: "/" },
          { label: "Books", on: (pathname === "/books" || pathname.startsWith("/book/") || pathname.startsWith("/bundle/")), d: "M4 19.5A2.5 2.5 0 016.5 17H20V3H6.5A2.5 2.5 0 004 5.5zM4 19.5V21h16", go: top("/books"), to: "/books" },
        ] as const).map((t) => (
          <Link key={t.label} to={t.to} onClick={t.go} aria-current={t.on ? "page" : undefined} className={`flex flex-1 flex-col items-center gap-0.5 pb-1.5 pt-2 text-xs ${t.on ? "font-semibold text-accent" : "text-muted"}`}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={t.d} /></svg>{t.label}
          </Link>
        ))}
        <button className="flex flex-1 flex-col items-center gap-0.5 pb-1.5 pt-2 text-xs text-muted" onClick={() => setPalette("")} aria-label="Search books, lists, highlights, journal and pages">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>Search
        </button>
        <Link to="/me" onClick={top("/me")} aria-current={onMe ? "page" : undefined} className={`relative flex flex-1 flex-col items-center gap-0.5 pb-1.5 pt-2 text-xs ${onMe ? "font-semibold text-accent" : "text-muted"}`}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z" /></svg>Me
          {toApprove > 0 && <span className="absolute right-[28%] top-1.5 h-2.5 w-2.5 rounded-full bg-accent ring-2 ring-[var(--c-page,white)]" aria-label={`${toApprove} uploads waiting for approval`} />}
        </Link>
      </nav>
    </div>
  );
}
