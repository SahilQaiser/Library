-- Admins can sort the answers members send: new, planned, done or archived, with a private note.
ALTER TABLE member_feedback ADD COLUMN status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','planned','done','archived'));
ALTER TABLE member_feedback ADD COLUMN admin_note TEXT;
