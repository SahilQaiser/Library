-- Books uploaded by a non-admin wait for an admin's approval: until then only the uploader and admins can see them.
-- Everything already in the library counts as approved.
ALTER TABLE books ADD COLUMN approved INTEGER NOT NULL DEFAULT 1;
CREATE INDEX idx_books_unapproved ON books(approved) WHERE approved = 0;
