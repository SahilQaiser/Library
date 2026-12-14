-- A name the user gives a signed-in device ("My Android"). Belongs to that sign-in; a fresh sign-in starts unnamed.
ALTER TABLE sessions ADD COLUMN name TEXT;
