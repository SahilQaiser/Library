-- Who a recommended book is shown to. A recommended book with no rows here goes to everyone (as before); with rows, only to those people.
CREATE TABLE book_recommend_for (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (book_id, user_id)
);
CREATE INDEX idx_recommend_for_user ON book_recommend_for(user_id);
