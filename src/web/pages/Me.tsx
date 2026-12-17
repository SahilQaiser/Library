import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { useOnline } from "../lib/offline";
import { currentStreak, useStats } from "../lib/useStats";
import { ADMIN_LINKS, READING_LINKS } from "../lib/nav";
import AccountItems from "../components/AccountItems";
import { Ic, item } from "../components/NavIcon";

/** "Me": your reading in one place, plus (on a phone) the account and admin links that sit in menus on a computer. */
export default function Me() {
  const { user } = useAuth();
  const online = useOnline();
  const stats = useStats();
  const approvals = useQuery({ queryKey: ["approvals-count"], queryFn: () => api<{ count: number }>("/api/admin/approvals/count"), enabled: user?.role === "admin" && online, refetchInterval: 120_000 });
  const toApprove = approvals.data?.count ?? 0;
  const waiting = useQuery({ queryKey: ["requests-open"], queryFn: () => api<{ count: number }>("/api/requests/open-count"), enabled: user?.role === "admin" && online, refetchInterval: 120_000 }).data?.count ?? 0;
  const s = stats.data ? currentStreak(stats.data.days) : null;
  const h = "mb-2 px-1 text-xs font-bold uppercase tracking-wider text-muted";
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div>
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">{user?.name || "Me"}</h1>
        <p className="text-sm text-muted">{user?.email}</p>
      </div>

      <section aria-labelledby="me-reading">
        <h2 id="me-reading" className={h}>My reading</h2>
        {stats.data && (
          <div className="mb-3 grid grid-cols-3 gap-2 text-center">
            <div className="card px-2 py-3"><div className="text-xl font-bold tabular-nums">{s?.streak ?? 0}</div><div className="text-xs text-muted">day streak</div></div>
            <div className="card px-2 py-3"><div className="text-xl font-bold tabular-nums">{stats.data.finished.thisYear}</div><div className="text-xs text-muted">finished this year</div></div>
            <div className="card px-2 py-3"><div className="text-xl font-bold tabular-nums">{stats.data.finished.total}</div><div className="text-xs text-muted">finished in all</div></div>
          </div>
        )}
        <div className="card divide-y divide-line overflow-hidden">
          {READING_LINKS.map((l) => (
            <Link key={l.to} to={l.to} className={`${item} flex items-center justify-between !py-3`}>
              <span className="flex items-center"><Ic d={l.d} /><span><span className="block font-medium">{l.label}</span><span className="block text-xs text-muted">{l.blurb}</span></span></span>
              <span aria-hidden className="text-muted">›</span>
            </Link>
          ))}
        </div>
      </section>

      {user?.role === "admin" && (
        <section aria-labelledby="me-admin" className="sm:hidden">
          <h2 id="me-admin" className={h}>Admin</h2>
          <div className="card divide-y divide-line overflow-hidden">
            {ADMIN_LINKS.map((l) => (
              <Link key={l.to} to={l.to} className={item}><Ic d={l.d} />{l.label}{l.badge === "approvals" && toApprove > 0 ? ` (${toApprove})` : ""}</Link>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="me-account" className="sm:hidden">
        <h2 id="me-account" className={h}>Account</h2>
        <div className="card divide-y divide-line overflow-hidden">
          <Link to="/requests" className={item}><Ic d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />Request a book{waiting > 0 ? ` (${waiting})` : ""}</Link>
          {user?.canUpload && user.role !== "admin" && <Link to="/upload" className={item}><Ic d="M12 21V9m0 0l-4 4m4-4l4 4M4 3h16" />Upload books</Link>}
          <AccountItems />
        </div>
      </section>
    </div>
  );
}
