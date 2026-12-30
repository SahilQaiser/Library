import { lazy, Suspense } from "react";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./lib/auth";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import ChangePassword from "./pages/ChangePassword";
import Author from "./pages/Author";
import Authors from "./pages/Authors";
import Library from "./pages/Library";
import Home from "./pages/Home";
import BookDetail from "./pages/BookDetail";
import Bundle from "./pages/Bundle";
import Upload from "./pages/Upload";
import Users from "./pages/Users";
import Members from "./pages/Members";
import Storage from "./pages/Storage";
import Duplicates from "./pages/Duplicates";
import Toolkit from "./pages/Toolkit";
import PdfMaker from "./pages/PdfMaker";
import BookMaker from "./pages/BookMaker";
import ChapterBook from "./pages/ChapterBook";
import BookFixer from "./pages/BookFixer";
import Notes from "./pages/Notes";
import Health from "./pages/Health";
import Join from "./pages/Join";
import GuestOpen from "./pages/GuestOpen";
import { GuestBrowse, GuestBook } from "./pages/GuestBrowse";
import Popular from "./pages/Popular";
import Year from "./pages/Year";
import Approvals from "./pages/Approvals";
import Requests from "./pages/Requests";
import HowTo from "./pages/HowTo";
import Offline from "./pages/Offline";
import Settings from "./pages/Settings";
import Sessions from "./pages/Sessions";
import Stats from "./pages/Stats";
import Achievements from "./pages/Achievements";
import AppLock from "./components/AppLock";
import Me from "./pages/Me";
import Categories from "./pages/Categories";
import Activity from "./pages/Activity";

const Reader = lazy(() => import("./pages/Reader")); // keeps foliate-js out of the main bundle

function ServerProblem({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-4 p-8 text-center">
      <p className="font-serif text-xl font-bold">We can’t reach the library right now</p>
      <p className="max-w-sm text-sm text-muted">Check your connection. Your sign-in is fine; this is a temporary problem.</p>
      <button className="btn" onClick={onRetry}>Try again</button>
    </div>
  );
}

function Protected({ admin = false, uploader = false }: { admin?: boolean; uploader?: boolean }) {
  const { user, loading, failed, retry } = useAuth();
  const here = useLocation();
  if (loading) return <div className="p-8 text-muted">Loading…</div>;
  if (failed) return <ServerProblem onRetry={retry} />;
  // a guest has the one shared book and nothing else: every other address leads back to it.
  // (If the link allows browsing, the guest's own catalogue pages are fine too; they can look at books but not open them.)
  if (user?.guest) {
    const g = user.guest, p = here.pathname;
    return p === `/read/${g.bookId}` || (g.browse && (p === "/browse" || /^\/browse\/[^/]+$/.test(p))) ? <Outlet /> : <Navigate to={`/read/${g.bookId}`} replace />;
  }
  if (!user) return <Navigate to={here.pathname === "/" ? "/login" : `/login?next=${encodeURIComponent(here.pathname + here.search)}`} replace />; // remember where they were headed (a shared link)
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  if (admin && user.role !== "admin") return <Navigate to="/" replace />;
  if (uploader && !user.canUpload) return <Navigate to="/" replace />;
  return <Outlet />;
}

export default function App() {
  return (
    <Suspense fallback={<div className="p-8 text-muted">Loading…</div>}>
      <AppLock />
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/join/:token" element={<Join />} />
        <Route path="/g/:token" element={<GuestOpen />} />
        <Route path="/change-password" element={<ChangePassword />} />
        <Route element={<Protected />}>
          <Route path="/read/:id" element={<Reader />} />
          <Route path="/browse" element={<GuestBrowse />} />
          <Route path="/browse/:id" element={<GuestBook />} />
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="/books" element={<Library />} />
            <Route path="/home" element={<Navigate to="/" replace />} />
            <Route path="/book/:id" element={<BookDetail />} />
            <Route path="/bundle/:ref" element={<Bundle />} />
            <Route path="/authors" element={<Authors />} />
            <Route path="/author/:id" element={<Author />} />
            <Route path="/me" element={<Me />} />
            <Route path="/offline" element={<Offline />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/sessions" element={<Sessions />} />
            <Route path="/stats" element={<Stats />} />
            <Route path="/achievements" element={<Achievements />} />
            <Route path="/notes" element={<Notes />} />
            <Route path="/year" element={<Year />} />
            <Route path="/requests" element={<Requests />} />
            <Route path="/help" element={<HowTo />} />
            <Route path="/help/:id" element={<HowTo />} />
            <Route element={<Protected uploader />}>
              <Route path="/upload" element={<Upload />} />
            </Route>
            <Route element={<Protected admin />}>
              <Route path="/admin/upload" element={<Navigate to="/upload" replace />} />
              <Route path="/admin/users" element={<Users />} />
              <Route path="/admin/members" element={<Members />} />
              <Route path="/admin/storage" element={<Storage />} />
              <Route path="/admin/health" element={<Health />} />
              <Route path="/admin/popular" element={<Popular />} />
              <Route path="/admin/approvals" element={<Approvals />} />
              <Route path="/admin/duplicates" element={<Duplicates />} />
              <Route path="/admin/categories" element={<Categories />} />
              <Route path="/admin/activity" element={<Activity />} />
              <Route path="/admin/toolkit" element={<Toolkit />} />
              <Route path="/admin/toolkit/pdf" element={<PdfMaker />} />
              <Route path="/admin/toolkit/book" element={<BookMaker />} />
              <Route path="/admin/toolkit/chapters" element={<ChapterBook />} />
              <Route path="/admin/toolkit/fix" element={<BookFixer />} />
            </Route>
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
