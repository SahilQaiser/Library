-- Besides time, count what was actually read: pages turned to, words and sentences on them.
ALTER TABLE reading_time ADD COLUMN pages INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reading_time ADD COLUMN words INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reading_time ADD COLUMN sentences INTEGER NOT NULL DEFAULT 0;
