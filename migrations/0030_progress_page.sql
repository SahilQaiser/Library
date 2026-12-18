-- Where in the book someone is, in words: the page (of how many) and the chapter, as the reader shows it. Admins see this on a member's Reading panel.
ALTER TABLE progress ADD COLUMN page INTEGER;
ALTER TABLE progress ADD COLUMN page_total INTEGER;
ALTER TABLE progress ADD COLUMN chapter TEXT;
