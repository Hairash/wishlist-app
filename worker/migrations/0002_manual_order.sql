-- Manual ordering: lower position = shown first. Backfill with the previous order (newest first).
ALTER TABLE wishlist_items ADD COLUMN position INTEGER NOT NULL DEFAULT 0;

UPDATE wishlist_items
SET position = (
  SELECT COUNT(*) FROM wishlist_items AS other
  WHERE other.created_at > wishlist_items.created_at
     OR (other.created_at = wishlist_items.created_at AND other.id > wishlist_items.id)
);

CREATE INDEX wishlist_items_position_idx ON wishlist_items (position);
