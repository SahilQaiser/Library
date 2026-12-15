-- Your own star rating and short review of a book (private to you).
CREATE TABLE ratings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  stars INTEGER CHECK (stars IS NULL OR (stars BETWEEN 1 AND 5)),
  review TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, book_id)
);
CREATE INDEX idx_ratings_book ON ratings(book_id);

-- Picked by an admin to show on everyone's main page.
ALTER TABLE books ADD COLUMN recommended INTEGER NOT NULL DEFAULT 0;

-- A reading goal for one year: books to finish and/or minutes to read each day.
CREATE TABLE reading_goals (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  books INTEGER,
  daily_minutes INTEGER,
  PRIMARY KEY (user_id, year)
);
