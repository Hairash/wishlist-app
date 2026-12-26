CREATE TABLE wishlist_category_order (
  name TEXT PRIMARY KEY NOT NULL,
  position INTEGER NOT NULL
);

-- Start with the category order visitors saw before this migration.
INSERT INTO wishlist_category_order (name, position)
SELECT category, ROW_NUMBER() OVER (ORDER BY category = '', MIN(position), MAX(id) DESC)
FROM wishlist_items
GROUP BY category;

-- Keep empty categories in this table so returning items reuse their original place.
CREATE TRIGGER wishlist_category_on_insert
AFTER INSERT ON wishlist_items
WHEN NOT EXISTS (SELECT 1 FROM wishlist_category_order WHERE name = NEW.category)
BEGIN
  INSERT INTO wishlist_category_order (name, position)
  SELECT NEW.category, COALESCE(MAX(position), 0) + 1 FROM wishlist_category_order;
END;

CREATE TRIGGER wishlist_category_on_update
AFTER UPDATE OF category ON wishlist_items
WHEN NOT EXISTS (SELECT 1 FROM wishlist_category_order WHERE name = NEW.category)
BEGIN
  INSERT INTO wishlist_category_order (name, position)
  SELECT NEW.category, COALESCE(MAX(position), 0) + 1 FROM wishlist_category_order;
END;
