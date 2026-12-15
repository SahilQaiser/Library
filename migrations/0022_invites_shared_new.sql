-- "New since your last visit": when each person last saw the new-books row. Existing accounts start from now.
ALTER TABLE users ADD COLUMN library_seen_at INTEGER;
UPDATE users SET library_seen_at = CAST(strftime('%s', 'now') AS INTEGER);

-- One-time invite links: the person opens the link and chooses their own name and password. Only a hash of the link is kept.
CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  note TEXT,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  premium INTEGER NOT NULL DEFAULT 0,
  can_upload INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  used_by TEXT REFERENCES users(id) ON DELETE SET NULL
);

-- A rating and note a person has chosen to share with everyone who can see the book (private by default).
ALTER TABLE ratings ADD COLUMN shared INTEGER NOT NULL DEFAULT 0;
