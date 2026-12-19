-- Remember which descriptions were drafted by AI, so readers are told. Cleared when the text is replaced by something else.
ALTER TABLE books ADD COLUMN description_ai INTEGER NOT NULL DEFAULT 0;
ALTER TABLE authors ADD COLUMN bio_ai INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bundles ADD COLUMN description_ai INTEGER NOT NULL DEFAULT 0;
