-- Members an admin has allowed to upload books. Admins can always upload.
ALTER TABLE users ADD COLUMN can_upload INTEGER NOT NULL DEFAULT 0;
