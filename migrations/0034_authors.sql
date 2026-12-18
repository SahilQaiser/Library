-- One page per author. The name is the identity (matched without regard to upper/lower case, as it is written on the books);
-- books keep their author names as before, and an author's page lists the books that carry that name.
CREATE TABLE authors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  bio TEXT,
  born TEXT,
  died TEXT,
  website TEXT,
  photo_key TEXT,
  photo_v INTEGER NOT NULL DEFAULT 0,
  source TEXT,
  source_url TEXT,
  updated_at INTEGER,
  created_at INTEGER NOT NULL
);
-- a page for every author already in the library
INSERT OR IGNORE INTO authors (id, name, created_at)
SELECT lower(hex(randomblob(16))), trim(j.value), CAST(strftime('%s','now') AS INTEGER)
  FROM books b, json_each(b.authors) j
 WHERE json_valid(b.authors) AND trim(j.value) != '';
