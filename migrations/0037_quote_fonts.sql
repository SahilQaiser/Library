-- Fonts an admin has uploaded (TrueType files, kept in the bucket) for the quote pictures. v counts changes, so a replaced file is fetched again.
CREATE TABLE quote_fonts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  regular_key TEXT,
  bold_key TEXT,
  v INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
