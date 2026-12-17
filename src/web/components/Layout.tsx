import { useEffect, useRef, useState, type Dispatch, type MouseEvent, type ReactNode, type SetStateAction } from "react";
import { askPrompt, showAlert } from "../lib/dialog";
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useTheme, type AppTheme } from "../lib/theme";
import { useLibraryName, setLibraryName, MAX_LIBRARY_NAME } from "../lib/libraryName";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { lockEnabled, lockNow, removeLock } from "../lib/appLock";
import { useOnline } from "../lib/offline";
import SecurityAlerts from "./SecurityAlerts";
import InstallPrompt from "./InstallPrompt";
import CommandPalette from "./CommandPalette";
import { useInstall } from "../lib/install";
import { useFocusTrap } from "../lib/useFocusTrap";

function Menu({ label, children, align = "right", control, hideOnPhone = false }: { label: ReactNode; hideOnPhone?: boolean; children: (close: () => void) => ReactNode; align?: "left" | "right"; control?: [boolean, Dispatch<SetStateAction<boolean>>] }) {
  const [own, setOwn] = useState(false);
  const [open, setOpen] = control ?? [own, setOwn]; // the phone tab bar can open the account menu too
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
      <button className={`${hideOnPhone ? "hidden sm:flex" : "flex"} items-center gap-1 rounded-md px-2.5 py-1.5 text-sm hover:bg-sunken`} onClick={() => setOpen((v) => !v)} aria-expanded={open}>{label}</button>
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
function Ic({ d }: { d: string }) {
  return <svg className="mr-3 inline-block h-5 w-5 align-[-4px] sm:h-4 sm:w-4 sm:align-[-3px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
}
const THEME_OPTIONS: { id: AppTheme; label: string; d: string }[] = [
  { id: "light", label: "Light mode", d: "M12 8a4 4 0 100 8 4 4 0 000-8zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" },
  { id: "dark", label: "Dark mode", d: "M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" },
  { id: "read", label: "Read mode (warm sepia)", d: "M2 5h6a4 4 0 014 4v11a3 3 0 00-3-3H2zM22 5h-6a4 4 0 00-4 4v11a3 3 0 013-3h7z" },
];
const item = "block w-full px-5 py-3.5 text-left text-base hover:bg-sunken active:bg-sunken sm:px-4 sm:py-2 sm:text-sm";
const heading = "px-5 pb-1 pt-3 text-[11px] font-bold uppercase tracking-wider text-muted sm:hidden";

export default function Layout() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const [theme, setTheme] = useTheme();
  const libraryName = useLibraryName();
  const online = useOnline();
  const install = useInstall();
  const openReqs = useQuery({ queryKey: ["requests-open"], queryFn: () => api<{ count: number }>("/api/requests/open-count"), enabled: user?.role === "admin" && online, refetchInterval: 120_000 });
  const waiting = openReqs.data?.count ?? 0;
  const versionQ = useQuery({ queryKey: ["version"], queryFn: () => api<{ id: string | null; at: string | null }>("/api/version"), enabled: online, staleTime: 5 * 60_000 });
  const approvalsQ = useQuery({ queryKey: ["approvals-count"], queryFn: () => api<{ count: number }>("/api/admin/approvals/count"), enabled: user?.role === "admin" && online, refetchInterval: 120_000 });
  const toApprove = approvalsQ.data?.count ?? 0;
  // opened with no network: land on the saved books rather than a library that can't load
  useEffect(() => { if (!navigator.onLine && pathname === "/") nav("/offline", { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [palette, setPalette] = useState(false);
  const [me, setMe] = useState(false); // the account menu (also opened from the phone tab bar)
  useEffect(() => { // Ctrl/⌘ + K opens the quick search from anywhere
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((v) => !v); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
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
      {palette && <CommandPalette onClose={() => setPalette(false)} />}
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
            <input className="input !rounded-full !py-2 !pl-9 text-sm sm:!py-1.5 sm:!pl-8 sm:!pr-14" type="search" placeholder="Search title, author, series" value={q} onChange={(e) => search(e.target.value)} aria-label="Search books" />
            <button type="button" className="absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-line px-1.5 py-0.5 text-[11px] text-muted hover:bg-sunken sm:block" onClick={() => setPalette(true)} title="Quick search across books, lists, highlights, journal and pages" aria-label="Open quick search"><kbd className="font-sans">{isMac ? "⌘" : "Ctrl"} K</kbd></button>
          </div>
          <div className="ml-auto flex items-center gap-1">
            {user?.role === "admin" && (
              <div className="hidden sm:block"><Menu label={<>Admin{toApprove > 0 && <span className="ml-1.5 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-white" title="Uploads waiting for approval">{toApprove}</span>} <span className="text-[10px]">▾</span></>}>
                {(close) => (
                  <>
                    <Link to="/upload" className={item} onClick={close}><Ic d="M12 21V9m0 0l-4 4m4-4l4 4M4 3h16" />Upload books</Link>
                    <Link to="/admin/users" className={item} onClick={close}><Ic d="M17 21v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M10 11a4 4 0 100-8 4 4 0 000 8zM21 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8" />Manage users</Link>
                    <Link to="/admin/categories" className={item} onClick={close}><Ic d="M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L2 12V2h10l8.6 8.6a2 2 0 010 2.8zM7 7h.01" />Categories</Link>
                    <Link to="/admin/activity" className={item} onClick={close}><Ic d="M22 12h-4l-3 9L9 3l-3 9H2" />Activity</Link>
                    <Link to="/admin/duplicates" className={item} onClick={close}><Ic d="M8 4H6a2 2 0 00-2 2v12a2 2 0 002 2h8a2 2 0 002-2v-2M10 8h8a2 2 0 012 2v8a2 2 0 01-2 2h-8a2 2 0 01-2-2v-8a2 2 0 012-2z" />Duplicates</Link>
<Link to="/admin/popular" className={item} onClick={close}><Ic d="M3 3v18h18M7 15l4-4 3 3 5-6" />What people read</Link>
                  <Link to="/admin/approvals" className={item} onClick={close}><Ic d="M9 12l2 2 4-4M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />Approvals{toApprove > 0 ? ` (${toApprove})` : ""}</Link>
                  <Link to="/admin/health" className={item} onClick={close}><Ic d="M20.8 4.6a5.5 5.5 0 00-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 00-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 000-7.8z" />Library health</Link>
                  <Link to="/admin/storage" className={item} onClick={close}><Ic d="M3 5c0-1.1 4-2 9-2s9 .9 9 2-4 2-9 2-9-.9-9-2zm0 0v14c0 1.1 4 2 9 2s9-.9 9-2V5M3 12c0 1.1 4 2 9 2s9-.9 9-2" />Storage</Link>
                  </>
                )}
              </Menu></div>
            )}
            <div className="flex overflow-hidden rounded-full border border-line bg-surface" role="group" aria-label="Colour theme">
              {THEME_OPTIONS.map((o) => (
                <button key={o.id} type="button" aria-pressed={theme === o.id} aria-label={o.label} title={o.label} onClick={() => setTheme(o.id)}
                  className={`grid h-8 w-8 place-items-center ${theme === o.id ? "bg-sunken text-ink" : "text-muted hover:text-ink"}`}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={o.d} /></svg>
                </button>
              ))}
            </div>
            <Menu control={[me, setMe]} hideOnPhone label={
              <>
                <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-sunken text-xs font-semibold uppercase">{(user?.name || user?.email || "?")[0]}{toApprove > 0 && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-accent ring-2 ring-[var(--c-page,white)] sm:hidden" aria-label={`${toApprove} uploads waiting for approval`} />}</span>
                <span className="hidden max-w-32 truncate md:inline">{user?.name || user?.email}</span>
              </>
            }>
              {(close) => (
                <>
                  <div className="border-b border-line px-5 py-2 text-sm text-muted sm:px-4 sm:text-xs">{user?.name && <div className="font-semibold text-ink sm:hidden">{user.name}</div>}{user?.email}</div>
                  <div className={heading}>My reading</div>
                  <Link to="/stats" className={item} onClick={close}><Ic d="M4 20V10M10 20V4M16 20v-8M22 20H2" />Reading stats</Link>
                  <Link to="/achievements" className={item} onClick={close}><Ic d="M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0zM17 5h3v2a3 3 0 01-3 3M7 5H4v2a3 3 0 003 3" />Achievements</Link>
                  <Link to="/notes" className={item} onClick={close}><Ic d="M4 4h16v12H8l-4 4zM8 9h8M8 12h5" />Notes &amp; highlights</Link>
                  <button className={item} onClick={async () => { close(); const n = await askPrompt(`Name your library (up to ${MAX_LIBRARY_NAME} characters). It shows next to the logo, only for you. Leave empty to go back to “Library”.`, libraryName); if (n !== null) setLibraryName(n); }}><Ic d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />{libraryName ? "Rename your library" : "Name your library"}</button>
                  <Link to="/offline" className={item} onClick={top("/offline", close)}><Ic d="M12 3v12m0 0l-4-4m4 4l4-4M4 21h16" />Saved for offline</Link>
                  <Link to="/requests" className={`${item} sm:hidden`} onClick={top("/requests", close)}><Ic d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />Request a book{waiting > 0 ? ` (${waiting})` : ""}</Link>
                  {user?.canUpload && user.role !== "admin" && <Link to="/upload" className={item} onClick={close}><Ic d="M12 21V9m0 0l-4 4m4-4l4 4M4 3h16" />Upload books</Link>}
                  {user?.role === "admin" && (
                    <>
                      <div className={heading}>Admin</div>
                      <Link to="/upload" className={`${item} sm:hidden`} onClick={close}><Ic d="M12 21V9m0 0l-4 4m4-4l4 4M4 3h16" />Upload books</Link>
                      <Link to="/admin/users" className={`${item} sm:hidden`} onClick={close}><Ic d="M17 21v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M10 11a4 4 0 100-8 4 4 0 000 8zM21 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8" />Manage users</Link>
                      <Link to="/admin/categories" className={`${item} sm:hidden`} onClick={close}><Ic d="M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L2 12V2h10l8.6 8.6a2 2 0 010 2.8zM7 7h.01" />Categories</Link>
                      <Link to="/admin/activity" className={`${item} sm:hidden`} onClick={close}><Ic d="M22 12h-4l-3 9L9 3l-3 9H2" />Activity</Link>
                      <Link to="/admin/duplicates" className={`${item} sm:hidden`} onClick={close}><Ic d="M8 4H6a2 2 0 00-2 2v12a2 2 0 002 2h8a2 2 0 002-2v-2M10 8h8a2 2 0 012 2v8a2 2 0 01-2 2h-8a2 2 0 01-2-2v-8a2 2 0 012-2z" />Duplicates</Link>
<Link to="/admin/popular" className={`${item} sm:hidden`} onClick={close}><Ic d="M3 3v18h18M7 15l4-4 3 3 5-6" />What people read</Link>
                  <Link to="/admin/approvals" className={`${item} sm:hidden`} onClick={close}><Ic d="M9 12l2 2 4-4M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />Approvals{toApprove > 0 ? ` (${toApprove})` : ""}</Link>
                  <Link to="/admin/health" className={`${item} sm:hidden`} onClick={close}><Ic d="M20.8 4.6a5.5 5.5 0 00-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 00-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 000-7.8z" />Library health</Link>
                  <Link to="/admin/storage" className={`${item} sm:hidden`} onClick={close}><Ic d="M3 5c0-1.1 4-2 9-2s9 .9 9 2-4 2-9 2-9-.9-9-2zm0 0v14c0 1.1 4 2 9 2s9-.9 9-2V5M3 12c0 1.1 4 2 9 2s9-.9 9-2" />Storage</Link>
                    </>
                  )}
                  <div className={heading}>Account</div>
                  {user && lockEnabled(user.id) && <button className={item} onClick={() => { close(); lockNow(); }}><Ic d="M5 11h14v10H5zM8 11V7a4 4 0 018 0v4" />Lock now</button>}
                  <Link to="/settings" className={item} onClick={close}><Ic d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4" />Settings (PIN lock)</Link>
                  <Link to="/sessions" className={item} onClick={close}><Ic d="M2 5h20v12H2zM8 21h8M12 17v4" />Devices &amp; sign-ins</Link>
                  {install.available && <button className={item} onClick={() => { close(); if (install.canPrompt) void install.install(); else void showAlert("In Safari, tap the Share button, then “Add to Home Screen”."); }}><Ic d="M12 3v12m0 0l-4-4m4 4l4-4M4 21h16" />Install app</button>}
                  <Link to="/change-password" className={item} onClick={close}><Ic d="M21 2l-2 2m-7.6 7.6a5.5 5.5 0 11-7.8 7.8 5.5 5.5 0 017.8-7.8zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3" />Change password</Link>
                  <button className={`${item} border-t border-line text-red-700 dark:text-red-400`} onClick={async () => { close(); if (user) removeLock(user.id); await logout(); nav("/login"); }}><Ic d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" />Sign out</button>
                </>
              )}
            </Menu>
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
        <Link to="/requests" className="mt-2 inline-flex rounded-full border border-line bg-surface px-4 py-1.5 text-sm font-medium text-link hover:bg-sunken">Request a book{waiting > 0 && <span className="ml-1.5 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-white" title="Requests waiting for you">{waiting}</span>}</Link>
        <p className="mt-4 text-[11px] text-muted" title={`Version ${__APP_VERSION__}${__APP_COMMIT__ ? `, commit ${__APP_COMMIT__}` : ""}${versionQ.data?.id ? `, deploy ${versionQ.data.id}` : ""}${versionQ.data?.at ? `, deployed ${new Date(versionQ.data.at).toLocaleString()}` : ""}`}>
          {__APP_VERSION__ === "dev" ? "dev build" : `v${__APP_VERSION__}`}{__APP_COMMIT__ && <> · {__APP_COMMIT__}</>}{versionQ.data?.id && <> · deploy {versionQ.data.id.slice(0, 8)}</>}
        </p>
      </footer>
      {/* phones: a tab bar for the four places you go most */}
      <nav className="fixed inset-x-0 bottom-0 z-[35] flex border-t border-line bg-page/95 backdrop-blur sm:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom)" }} aria-label="Main">
        {([
          { label: "Home", on: pathname === "/" && !me, d: "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10", go: top("/") , to: "/" },
          { label: "Books", on: (pathname === "/books" || pathname.startsWith("/book/") || pathname.startsWith("/bundle/")) && !me, d: "M4 19.5A2.5 2.5 0 016.5 17H20V3H6.5A2.5 2.5 0 004 5.5zM4 19.5V21h16", go: top("/books"), to: "/books" },
        ] as const).map((t) => (
          <Link key={t.label} to={t.to} onClick={t.go} aria-current={t.on ? "page" : undefined} className={`flex flex-1 flex-col items-center gap-0.5 pb-1.5 pt-2 text-[11px] ${t.on ? "font-semibold text-accent" : "text-muted"}`}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={t.d} /></svg>{t.label}
          </Link>
        ))}
        <button className="flex flex-1 flex-col items-center gap-0.5 pb-1.5 pt-2 text-[11px] text-muted" onClick={() => { setMe(false); setPalette(true); }} aria-label="Search books, lists, highlights, journal and pages">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>Search
        </button>
        <button className={`relative flex flex-1 flex-col items-center gap-0.5 pb-1.5 pt-2 text-[11px] ${me ? "font-semibold text-accent" : "text-muted"}`} onClick={() => setMe(!me)} aria-expanded={me} aria-label="Account and reading menu">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z" /></svg>Me
          {toApprove > 0 && <span className="absolute right-[28%] top-1.5 h-2.5 w-2.5 rounded-full bg-accent ring-2 ring-[var(--c-page,white)]" aria-label={`${toApprove} uploads waiting for approval`} />}
        </button>
      </nav>
    </div>
  );
}
