-- What admins and uploaders changed, for the admin Activity page. The person and the thing are copied in as text,
-- so the history still reads correctly after a user or book is deleted.
CREATE TABLE activity_log (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  target_label TEXT,
  detail TEXT
);
CREATE INDEX idx_activity_at ON activity_log(at DESC);
CREATE INDEX idx_activity_actor ON activity_log(actor_id, at DESC);
