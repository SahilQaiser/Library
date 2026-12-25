-- The AI poster a member made for a year, kept so they can open or share it later without spending another try.
-- One per member per year: a new poster replaces the old one (the file lives in R2 under `key`).
CREATE TABLE IF NOT EXISTS year_pictures (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  key TEXT NOT NULL,
  mime TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, year)
);
