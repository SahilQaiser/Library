-- Reading journal: a person's private, dated diary entries about a book. `percent` is how far in they were when they wrote it.
CREATE TABLE journal_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  percent REAL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_journal_book ON journal_entries(user_id, book_id, created_at);
