-- Experimental research features, switched on by an admin and meant to be turned off again.
-- A flag per person for saving what they search for inside books, one master switch, and the saved searches.
ALTER TABLE users ADD COLUMN research_search INTEGER NOT NULL DEFAULT 0;
CREATE TABLE app_flags (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE search_log (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL,
  book_title TEXT NOT NULL,
  query TEXT NOT NULL,
  hits INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX idx_search_log_user ON search_log(user_id, at DESC);
CREATE INDEX idx_search_log_at ON search_log(at DESC);
