-- Premium tier + per-book visibility.
ALTER TABLE users ADD COLUMN premium INTEGER NOT NULL DEFAULT 0;

-- 'public'  = every member
-- 'premium' = premium members (and admins)
-- 'private' = admins plus the specific users listed in book_access
ALTER TABLE books ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','premium','private'));

CREATE TABLE book_access (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (book_id, user_id)
);
CREATE INDEX idx_book_access_user ON book_access(user_id);

-- A shared list can be limited to premium members.
ALTER TABLE shelves ADD COLUMN premium_only INTEGER NOT NULL DEFAULT 0;
