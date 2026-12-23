-- A shared copy of a few small, heavy answers (categories, languages, authors), so every running copy of the worker
-- reuses one calculation instead of each making its own. An answer is only used while its books version is current.
CREATE TABLE IF NOT EXISTS answer_cache (
  key TEXT PRIMARY KEY,
  v TEXT NOT NULL,
  at INTEGER NOT NULL,
  body TEXT NOT NULL
);
