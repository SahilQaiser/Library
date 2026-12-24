import type { AuthUser } from "./env";

export type Visibility = "public" | "premium" | "private";
export const VISIBILITIES: Visibility[] = ["public", "premium", "private"];

/** Admins count as premium everywhere. */
export const isPremium = (u: AuthUser) => u.role === "admin" || u.premium;

/**
 * SQL condition (+ positional args, in order) that is true for books `user` may see.
 * `alias` is the books table name/alias in the surrounding query.
 * Restricted books must never leak through ANY query that returns or counts books.
 */
export function canSeeSql(user: AuthUser, alias = "b"): { sql: string; args: unknown[] } {
  if (user.role === "admin") return { sql: "1 = 1", args: [] };
  // a guest sees the one book they were given, whatever its visibility, and nothing else...
  // ...unless the link lets them browse: then also the published public books (seeing a book is not opening it; see auth/guest.ts)
  if (user.guest) {
    return user.guest.browse
      ? { sql: `(${alias}.id = ? OR (${alias}.approved = 1 AND ${alias}.visibility = 'public'))`, args: [user.guest.bookId] }
      : { sql: `${alias}.id = ?`, args: [user.guest.bookId] };
  }
  return {
    // a book still waiting for an admin's approval is visible only to the person who uploaded it
    sql: `((${alias}.approved = 1 OR ${alias}.uploaded_by = ?) AND (${alias}.visibility = 'public'
        OR (${alias}.visibility = 'premium' AND ? = 1)
        OR EXISTS (SELECT 1 FROM book_access ba WHERE ba.book_id = ${alias}.id AND ba.user_id = ?)))`,
    args: [user.id, user.premium ? 1 : 0, user.id],
  };
}

/** True if the book exists, is published, and this user may see it. */
export async function canSeeBook(db: D1Database, user: AuthUser, bookId: string): Promise<boolean> {
  const acc = canSeeSql(user, "b");
  const row = await db
    .prepare(`SELECT 1 FROM books b WHERE b.id = ? AND b.status = 'ready' AND ${acc.sql}`)
    .bind(bookId, ...acc.args)
    .first();
  return !!row;
}

/** Same as canSeeSql, for the bundles table. A viewer still only sees the volumes they may see. */
export function canSeeBundleSql(user: AuthUser, alias = "bu"): { sql: string; args: unknown[] } {
  if (user.role === "admin") return { sql: "1 = 1", args: [] };
  if (user.guest) return { sql: "1 = 0", args: [] };
  return {
    sql: `(${alias}.visibility = 'public'
        OR (${alias}.visibility = 'premium' AND ? = 1)
        OR EXISTS (SELECT 1 FROM bundle_access bua WHERE bua.bundle_id = ${alias}.id AND bua.user_id = ?))`,
    args: [user.premium ? 1 : 0, user.id],
  };
}
