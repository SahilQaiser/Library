-- Open uploads (experimental, admin switch in app_flags 'uploads.global') come with a storage limit per person.
-- quota_bytes NULL = the default (100 MB); an admin can raise or lower it per person. Admins are not limited.
ALTER TABLE users ADD COLUMN quota_bytes INTEGER;
-- A member asking for more space. 'open' until an admin sets a new limit (granted) or declines.
CREATE TABLE quota_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','granted','declined')),
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE INDEX idx_quota_requests_open ON quota_requests(status, created_at);
CREATE INDEX idx_quota_requests_user ON quota_requests(user_id, status);
