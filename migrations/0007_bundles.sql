-- Bundles: a titled, ordered group of books ("volumes"), with its own visibility.
CREATE TABLE bundles (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  sort_title TEXT NOT NULL,
  description TEXT,
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','premium','private')),
  created_by TEXT REFERENCES users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE bundle_books (
  bundle_id TEXT NOT NULL REFERENCES bundles(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  label TEXT,
  PRIMARY KEY (bundle_id, book_id)
);
CREATE INDEX idx_bundle_books_book ON bundle_books(book_id);

-- who may see a 'private' bundle (in addition to admins)
CREATE TABLE bundle_access (
  bundle_id TEXT NOT NULL REFERENCES bundles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (bundle_id, user_id)
);
CREATE INDEX idx_bundle_access_user ON bundle_access(user_id);
