-- GROUP BY language over the ready books (the library's language filter) scanned the table and built a
-- temporary sort; a covering index lets it read the index alone, already in order.
CREATE INDEX IF NOT EXISTS idx_books_status_language ON books(status, language);
