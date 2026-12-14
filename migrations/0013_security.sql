-- Where and when each device signed in (country/city only, no IP addresses), and a log of sign-ins and failed attempts
ALTER TABLE sessions ADD COLUMN country TEXT;
ALTER TABLE sessions ADD COLUMN city TEXT;
ALTER TABLE sessions ADD COLUMN alerts_seen_at INTEGER NOT NULL DEFAULT 0;

CREATE TABLE security_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('signin','failed')),
  session_hash TEXT,
  user_agent TEXT,
  country TEXT,
  city TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_security_events_user ON security_events(user_id, created_at);
