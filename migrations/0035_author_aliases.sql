-- Spellings that were merged into another author. When a book is saved with one of these names, the author's real name is used instead.
CREATE TABLE author_aliases (
  name TEXT PRIMARY KEY COLLATE NOCASE,
  author_id TEXT NOT NULL REFERENCES authors(id) ON DELETE CASCADE
);
CREATE INDEX idx_author_aliases_author ON author_aliases(author_id);
