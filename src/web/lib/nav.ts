// Links shared by the desktop menus and the phone "Me" page, so they can't drift apart.
export interface NavLinkDef { to: string; label: string; d: string; blurb?: string }

export const READING_LINKS: NavLinkDef[] = [
  { to: "/stats", label: "Reading stats", blurb: "Streaks, time, pages and your goal", d: "M4 20V10M10 20V4M16 20v-8M22 20H2" },
  { to: "/year", label: "Your year in reading", blurb: "A look back, with a picture to save", d: "M3 5h18v16H3zM3 10h18M8 3v4M16 3v4" },
  { to: "/achievements", label: "Achievements", blurb: "Badges for what you have read", d: "M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0zM17 5h3v2a3 3 0 01-3 3M7 5H4v2a3 3 0 003 3" },
  { to: "/notes", label: "Notes & highlights", blurb: "Everything you marked, across all books", d: "M4 4h16v12H8l-4 4zM8 9h8M8 12h5" },
  { to: "/offline", label: "Saved for offline", blurb: "Books on this device", d: "M12 3v12m0 0l-4-4m4 4l4-4M4 21h16" },
];

export const ADMIN_LINKS: (NavLinkDef & { badge?: "approvals" })[] = [
  { to: "/upload", label: "Upload books", d: "M12 21V9m0 0l-4 4m4-4l4 4M4 3h16" },
  { to: "/admin/users", label: "Manage users", d: "M17 21v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M10 11a4 4 0 100-8 4 4 0 000 8zM21 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8" },
  { to: "/admin/members", label: "Members", d: "M3 3v18h18M7 14l3-3 3 2 4-5M17 8h.01" },
  { to: "/admin/categories", label: "Categories", d: "M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L2 12V2h10l8.6 8.6a2 2 0 010 2.8zM7 7h.01" },
  { to: "/admin/activity", label: "Activity", d: "M22 12h-4l-3 9L9 3l-3 9H2" },
  { to: "/admin/duplicates", label: "Duplicates", d: "M8 4H6a2 2 0 00-2 2v12a2 2 0 002 2h8a2 2 0 002-2v-2M10 8h8a2 2 0 012 2v8a2 2 0 01-2 2h-8a2 2 0 01-2-2v-8a2 2 0 012-2z" },
  { to: "/admin/popular", label: "What people read", d: "M3 3v18h18M7 15l4-4 3 3 5-6" },
  { to: "/admin/approvals", label: "Approvals", badge: "approvals", d: "M9 12l2 2 4-4M21 12a9 9 0 11-18 0 9 9 0 0118 0z" },
  { to: "/admin/health", label: "Library health", d: "M20.8 4.6a5.5 5.5 0 00-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 00-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 000-7.8z" },
  { to: "/admin/toolkit", label: "Toolkit", blurb: "Fix and create books, with AI", d: "M14.7 6.3a4 4 0 005.4 5.4L21 12.6a2 2 0 010 2.8l-5.6 5.6a2 2 0 01-2.8 0L3 11.4V3h8.4l3.3 3.3zM7.5 7.5h.01" },
  { to: "/admin/storage", label: "Storage", d: "M3 5c0-1.1 4-2 9-2s9 .9 9 2-4 2-9 2-9-.9-9-2zm0 0v14c0 1.1 4 2 9 2s9-.9 9-2V5M3 12c0 1.1 4 2 9 2s9-.9 9-2" },
];
