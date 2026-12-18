-- Answers members choose to send to the one optional question on Home. Only admins can read them.
CREATE TABLE member_feedback (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_member_feedback_recent ON member_feedback(created_at DESC);
