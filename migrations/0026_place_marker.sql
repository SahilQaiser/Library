-- "Mark my place": one pin per person per book, dropped by hand on the line where they stopped.
-- `locator` is an EPUB CFI for the word tapped, or "pin:<i|s>:<page>:<x>:<y>" (fractions of the page) for page images.
CREATE TABLE place_markers (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  locator TEXT NOT NULL,
  percent REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, book_id)
);
