CREATE TABLE bookmarks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  locator TEXT NOT NULL,
  percent REAL NOT NULL DEFAULT 0,
  label TEXT,
  excerpt TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, book_id, locator)
);
CREATE INDEX idx_bookmarks_user_book ON bookmarks(user_id, book_id, percent);
