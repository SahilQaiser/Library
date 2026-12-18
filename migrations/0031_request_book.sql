-- When an admin marks a request as added, they can say which book it became, so the person who asked gets a link.
ALTER TABLE book_requests ADD COLUMN book_id TEXT REFERENCES books(id) ON DELETE SET NULL;
