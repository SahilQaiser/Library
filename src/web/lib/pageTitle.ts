import { useEffect } from "react";
import { useLibraryName } from "./libraryName";

// The browser tab, history list and screen-reader page announcements all use document.title.
// A page can name itself (usePageTitle, e.g. a book's title); otherwise the route supplies a name.
let page = "", route = "", lib = "Library";
const apply = () => { const t = page || route; document.title = t ? `${t} · ${lib}` : lib; };

const ROUTES: [RegExp, string][] = [
  [/^\/$/, ""], [/^\/books/, "Books"], [/^\/book\//, "Book"], [/^\/bundle\//, "Series"], [/^\/authors/, "Authors"], [/^\/author\//, "Author"], [/^\/read\//, "Reading"],
  [/^\/me$/, "Me"], [/^\/stats/, "Reading stats"], [/^\/year/, "Your year in reading"], [/^\/achievements/, "Achievements"],
  [/^\/notes/, "Notes & highlights"], [/^\/offline/, "Saved for offline"], [/^\/settings/, "Settings"], [/^\/sessions/, "Devices & sign-ins"],
  [/^\/requests/, "Book requests"], [/^\/upload/, "Upload books"], [/^\/change-password/, "Change password"],
  [/^\/admin\/users/, "Manage users"], [/^\/admin\/members/, "Members"], [/^\/admin\/storage/, "Storage"], [/^\/admin\/health/, "Library health"], [/^\/admin\/popular/, "What people read"],
  [/^\/admin\/approvals/, "Approvals"], [/^\/admin\/duplicates/, "Duplicates"], [/^\/admin\/categories/, "Categories"], [/^\/admin\/activity/, "Activity"],
];

/** Name the current page (clears itself when the page goes away). */
export function usePageTitle(title?: string | null) {
  useEffect(() => {
    if (!title) return;
    page = title; apply();
    return () => { if (page === title) { page = ""; apply(); } };
  }, [title]);
}

/** Layout calls this: gives every page a sensible title by its address, and puts the person's own library name after it. */
export function useRouteTitle(pathname: string) {
  const name = useLibraryName();
  useEffect(() => {
    lib = name || "Library";
    route = ROUTES.find(([re]) => re.test(pathname))?.[1] ?? "";
    apply();
  }, [pathname, name]);
}
