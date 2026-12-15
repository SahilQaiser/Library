-- Display choices that follow a person from device to device (theme, reader settings, list view, …).
-- One row per setting; the newest change wins. Never holds anything secret: the PIN lock stays on each device.
CREATE TABLE user_prefs (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
);
