-- books.uploaded_by had no index, so every "WHERE uploaded_by = ?" read the whole books table.
-- The admin Users page (refreshed every 60s) does that twice per user (upload count + bytes used),
-- and the quota checks, uploader filter and canSeeSql's "uploaded_by = ?" test hit it too.
CREATE INDEX IF NOT EXISTS idx_books_uploaded_by ON books(uploaded_by, status);
