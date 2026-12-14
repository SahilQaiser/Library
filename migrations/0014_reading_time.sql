-- Active reading time, per person, per day (their own local date) and per book. Powers the reading stats page.
CREATE TABLE reading_time (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  seconds INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, book_id)
);
CREATE INDEX idx_reading_time_book ON reading_time(book_id);
