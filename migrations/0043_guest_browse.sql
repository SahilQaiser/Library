-- Guest links can let the guest browse the library (covers, titles, details of public books) without being able to open any
-- book but the shared one. Off by default; the person making the link ticks it.
ALTER TABLE guest_links ADD COLUMN browse INTEGER NOT NULL DEFAULT 0;
