-- Marks a PDF as a scan with two book pages on each sheet, so readers see it split into single pages by default.
ALTER TABLE books ADD COLUMN two_page INTEGER NOT NULL DEFAULT 0;
