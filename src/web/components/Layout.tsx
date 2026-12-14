import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useDarkMode } from "../lib/theme";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { lockEnabled, lockNow, removeLock } from "../lib/appLock";
import { useOnline } from "../lib/offline";

function Menu({ label, children, align = "right" }: { label: ReactNode; children: (close: () => void) => ReactNode; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);
  return (
    <div className="relative">
      <button className="flex items-center gap-1 rounded-md px-2.5 py-1.5 text-sm hover:bg-sunken" onClick={() => setOpen((v) => !v)} aria-expanded={open}>{label}</button>
      {open && (
        <>
          <div className="fixed inset-0 z-30 bg-black/40 sm:bg-transparent" onClick={() => setOpen(false)} />
          <div className={`card fixed inset-x-0 bottom-0 z-40 max-h-[85vh] overflow-y-auto !rounded-b-none py-1 shadow-xl sm:absolute sm:inset-x-auto sm:bottom-auto sm:top-full sm:mt-1 sm:max-h-none sm:min-w-48 sm:overflow-hidden sm:!rounded-b-lg ${align === "right" ? "sm:right-0" : "sm:left-0"}`} style={{ paddingBottom: "max(0.25rem, env(safe-area-inset-bottom))" }}>
            <div className="mx-auto my-2 h-1 w-10 rounded-full bg-line sm:hidden" aria-hidden />
            {children(() => setOpen(false))}
          </div>
        </>
      )}
    </div>
  );
}
const item = "block w-full px-5 py-3.5 text-left text-base hover:bg-sunken active:bg-sunken sm:px-4 sm:py-2 sm:text-sm";
const heading = "px-5 pb-1 pt-3 text-[11px] font-bold uppercase tracking-wider text-muted sm:hidden";

export default function Layout() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const [dark, setDark] = useDarkMode();
  const online = useOnline();
  const openReqs = useQuery({ queryKey: ["requests-open"], queryFn: () => api<{ count: number }>("/api/requests/open-count"), enabled: user?.role === "admin" && online, refetchInterval: 120_000 });
  const waiting = openReqs.data?.count ?? 0;
  // opened with no network: land on the saved books rather than a library that can't load
  useEffect(() => { if (!navigator.onLine && pathname === "/") nav("/offline", { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const q = pathname === "/" ? params.get("q") ?? "" : "";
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
    const next = new URLSearchParams(pathname === "/" ? params : undefined);
    if (value) next.set("q", value); else next.delete("q");
    nav({ pathname: "/", search: next.toString() }, { replace: pathname === "/" });
  };
  const link = ({ isActive }: { isActive: boolean }) =>
    `rounded-md px-2.5 py-1.5 text-sm ${isActive ? "font-semibold text-ink" : "text-muted hover:text-ink"}`;

  return (
    <div className="min-h-full">
      <header className="sticky top-0 z-20 border-b border-line bg-page">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-5 py-3 sm:gap-4 sm:px-4 sm:py-2.5">
          <Link to="/" onClick={top("/")} className="flex shrink-0 items-center gap-2 font-serif text-xl font-bold tracking-tight">
            <img src="/icon.svg" alt="" width={28} height={28} className="h-7 w-7 rounded-md" />
            <span className="hidden sm:inline">Library</span>
          </Link>
          <nav className="hidden items-center sm:flex">
            <NavLink to="/" end onClick={top("/")} className={link}>My Books</NavLink>
            <NavLink to="/offline" onClick={top("/offline")} className={link}>Offline</NavLink>
            <NavLink to="/requests" onClick={top("/requests")} className={link}>Request a book{waiting > 0 && <span className="ml-1.5 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-white">{waiting}</span>}</NavLink>
            {user?.canUpload && <NavLink to="/upload" onClick={top("/upload")} className={link}>Upload</NavLink>}
          </nav>
          <div className="relative min-w-0 flex-1 sm:max-w-md sm:flex-none sm:basis-96">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted">⌕</span>
            <input className="input !rounded-full !py-2 !pl-9 text-sm sm:!py-1.5 sm:!pl-8" type="search" placeholder="Search title, author, series" value={q} onChange={(e) => search(e.target.value)} aria-label="Search books" />
          </div>
          <div className="ml-auto flex items-center gap-1">
            {user?.role === "admin" && (
              <div className="hidden sm:block"><Menu label={<>Admin <span className="text-[10px]">▾</span></>}>
                {(close) => (
                  <>
                    <Link to="/upload" className={item} onClick={close}>Upload books</Link>
                    <Link to="/admin/users" className={item} onClick={close}>Manage users</Link>
                    <Link to="/admin/categories" className={item} onClick={close}>Categories</Link>
                    <Link to="/admin/storage" className={item} onClick={close}>Storage</Link>
                  </>
                )}
              </Menu></div>
            )}
            <button className="hidden rounded-md px-2.5 py-1.5 text-sm hover:bg-sunken sm:block" onClick={() => setDark(!dark)} aria-label="Toggle dark mode" title={dark ? "Light mode" : "Dark mode"}>{dark ? "☀" : "☾"}</button>
            <Menu label={
              <>
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-sunken text-xs font-semibold uppercase">{(user?.name || user?.email || "?")[0]}</span>
                <span className="hidden max-w-32 truncate md:inline">{user?.name || user?.email}</span>
              </>
            }>
              {(close) => (
                <>
                  <div className="border-b border-line px-5 py-2 text-sm text-muted sm:px-4 sm:text-xs">{user?.name && <div className="font-semibold text-ink sm:hidden">{user.name}</div>}{user?.email}</div>
                  <div className={heading}>Library</div>
                  <Link to="/offline" className={`${item} sm:hidden`} onClick={top("/offline", close)}>Saved for offline</Link>
                  <Link to="/requests" className={`${item} sm:hidden`} onClick={top("/requests", close)}>Request a book{waiting > 0 ? ` (${waiting})` : ""}</Link>
                  {user?.canUpload && user.role !== "admin" && <Link to="/upload" className={item} onClick={close}>Upload books</Link>}
                  {user?.role === "admin" && (
                    <>
                      <div className={heading}>Admin</div>
                      <Link to="/upload" className={`${item} sm:hidden`} onClick={close}>Upload books</Link>
                      <Link to="/admin/users" className={`${item} sm:hidden`} onClick={close}>Manage users</Link>
                      <Link to="/admin/categories" className={`${item} sm:hidden`} onClick={close}>Categories</Link>
                      <Link to="/admin/storage" className={`${item} sm:hidden`} onClick={close}>Storage</Link>
                    </>
                  )}
                  <div className={heading}>Account</div>
                  <button className={`${item} sm:hidden`} onClick={() => { setDark(!dark); close(); }}>{dark ? "☀ Light mode" : "☾ Dark mode"}</button>
                  {user && lockEnabled(user.id) && <button className={item} onClick={() => { close(); lockNow(); }}>🔒 Lock now</button>}
                  <Link to="/settings" className={item} onClick={close}>Settings (PIN lock)</Link>
                  <Link to="/change-password" className={item} onClick={close}>Change password</Link>
                  <button className={`${item} border-t border-line text-red-700 dark:text-red-400`} onClick={async () => { close(); if (user) removeLock(user.id); await logout(); nav("/login"); }}>Sign out</button>
                </>
              )}
            </Menu>
          </div>
        </div>
      </header>
      {!online && (
        <div className="border-b border-amber-300 bg-amber-100 px-4 py-1.5 text-center text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          You’re offline. <Link to="/offline" className="font-medium underline">Read your saved books</Link>
        </div>
      )}
      <main className="mx-auto max-w-6xl px-5 py-8 sm:px-4 sm:py-6"><Outlet /></main>
      <footer className="mx-auto max-w-6xl px-5 pb-10 pt-2 text-center text-sm text-muted sm:px-4">
        Can’t find your favorite book? <Link to="/requests" className="text-link hover:underline">Request it here</Link>
      </footer>
    </div>
  );
}
