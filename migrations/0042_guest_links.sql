-- Guest sharing (experimental, admin switch in app_flags 'guests.enabled'): a link lets someone read ONE book without an account.
-- Opening the link makes a throw-away guest "user" (marked disabled so it never shows up as a member, and given an unusable
-- password) with a session that can only reach that one book. Ending or revoking deletes the guest and everything it saved.
ALTER TABLE users ADD COLUMN guest_link_id TEXT;
CREATE INDEX idx_users_guest ON users(guest_link_id) WHERE guest_link_id IS NOT NULL;
CREATE TABLE guest_links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  note TEXT,
  max_sessions INTEGER NOT NULL DEFAULT 3,
  opens INTEGER NOT NULL DEFAULT 0,
  last_opened_at INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX idx_guest_links_book ON guest_links(book_id);
