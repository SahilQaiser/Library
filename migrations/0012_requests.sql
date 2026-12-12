-- "Can't find your favourite book?": members ask for a book, admins mark it added or declined.
CREATE TABLE book_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  author TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','added','declined')),
  admin_note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_requests_user ON book_requests(user_id, created_at DESC);
CREATE INDEX idx_requests_status ON book_requests(status, created_at DESC);
