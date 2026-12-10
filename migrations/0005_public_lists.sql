ALTER TABLE shelves ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_shelves_public ON shelves(is_public, user_id);
