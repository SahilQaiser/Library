-- Short messages to one person: for now, what an admin decided about an upload they made. Seen once, then cleared from Home.
CREATE TABLE notices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  created_at INTEGER NOT NULL,
  seen_at INTEGER
);
CREATE INDEX idx_notices_unseen ON notices(user_id, seen_at, created_at DESC);
