-- Bumped whenever a book's cover is replaced or removed, so browsers fetch the new image
-- instead of keeping the old one (cover URLs are cached for a year).
ALTER TABLE books ADD COLUMN cover_v INTEGER NOT NULL DEFAULT 0;
