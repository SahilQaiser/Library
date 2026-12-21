-- Word and prefix search over title, authors and series, so a search reads the matching books
-- instead of every row (LIKE '%term%' can't use an index). rowid matches books.rowid.
CREATE VIRTUAL TABLE books_fts USING fts5(title, authors, series, tokenize = 'unicode61 remove_diacritics 2');

INSERT INTO books_fts (rowid, title, authors, series) SELECT rowid, title, authors, COALESCE(series, '') FROM books;

CREATE TRIGGER books_fts_ai AFTER INSERT ON books BEGIN
  INSERT INTO books_fts (rowid, title, authors, series) VALUES (new.rowid, new.title, new.authors, COALESCE(new.series, ''));
END;
CREATE TRIGGER books_fts_ad AFTER DELETE ON books BEGIN
  DELETE FROM books_fts WHERE rowid = old.rowid;
END;
CREATE TRIGGER books_fts_au AFTER UPDATE OF title, authors, series ON books BEGIN
  DELETE FROM books_fts WHERE rowid = old.rowid;
  INSERT INTO books_fts (rowid, title, authors, series) VALUES (new.rowid, new.title, new.authors, COALESCE(new.series, ''));
END;
