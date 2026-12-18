-- An order chosen by the admin. 0 means "not placed": those sort A to Z after the placed ones.
ALTER TABLE categories ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
