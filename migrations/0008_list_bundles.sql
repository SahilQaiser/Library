-- A list can hold bundles as well as books. `ref` is a bundle id, or 'series:<normalised name>' for an
-- automatic series group (those have no row of their own). Visibility is resolved per viewer at read time.
CREATE TABLE shelf_bundles (
  shelf_id TEXT NOT NULL REFERENCES shelves(id) ON DELETE CASCADE,
  ref TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (shelf_id, ref)
);
CREATE INDEX idx_shelf_bundles_ref ON shelf_bundles(ref);
