-- Replacing a book's file with a better version. file_v goes up each time, so devices that saved the book for offline
-- know their copy is old. A replacement waits here while its file uploads; the book keeps its old file until it is committed.
ALTER TABLE books ADD COLUMN file_v INTEGER NOT NULL DEFAULT 0;
CREATE TABLE book_replacements (
  book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  sha256 TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('epub','mobi','azw3','pdf')),
  size_bytes INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  created_by TEXT,
  updated_at INTEGER NOT NULL
);
