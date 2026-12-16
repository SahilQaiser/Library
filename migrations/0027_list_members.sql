-- People a list is shared with by name. They can open it and add / remove books; only the owner manages it.
CREATE TABLE shelf_members (
  shelf_id TEXT NOT NULL REFERENCES shelves(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (shelf_id, user_id)
);
CREATE INDEX idx_shelf_members_user ON shelf_members(user_id);
