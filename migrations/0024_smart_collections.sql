-- Smart collections: a person's saved library filters (category, language, rating, reading state) that always show the books that match now.
CREATE TABLE smart_collections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  filters TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_smart_collections_user ON smart_collections(user_id, created_at);
