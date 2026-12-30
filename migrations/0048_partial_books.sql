-- Admin toolkit "Fix a partial book": books we only have part of, kept chapter by chapter so a missing piece can be added
-- (typed, pasted or read from screenshots) one chapter at a time. One row per chapter keeps every request small.
CREATE TABLE IF NOT EXISTS partial_books (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  intro TEXT NOT NULL DEFAULT '',          -- whatever came before the first chapter in the imported file, written back on export
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS partial_chapters (
  book_id TEXT NOT NULL REFERENCES partial_books(id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  body TEXT NOT NULL,                      -- the chapter as Markdown, without its "## Chapter n" line
  prev_body TEXT,                          -- the version before the last save, for one step of undo
  status TEXT NOT NULL DEFAULT 'full',     -- full | cut-off | preview-only | note
  words INTEGER NOT NULL DEFAULT 0,
  pov TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (book_id, n)
);
