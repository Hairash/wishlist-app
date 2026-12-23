ALTER TABLE wishlist_items ADD COLUMN category TEXT NOT NULL DEFAULT '';

-- Reservation IDs are never reused. A later reservation starts without a warning.
ALTER TABLE wishlist_items ADD COLUMN description_changed_for_reservation_id INTEGER;
