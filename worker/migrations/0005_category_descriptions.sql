ALTER TABLE wishlist_category_order ADD COLUMN description TEXT NOT NULL DEFAULT '';

UPDATE wishlist_category_order
SET description = 'В этой категории можно смело экспериментировать - буду рад практически всему!
Предпочтительный язык - английский. Но русский и испанский также подойдут.'
WHERE name = '🧩 Головоломки, игры и книги';

CREATE TRIGGER wishlist_category_on_rename
AFTER UPDATE OF name ON wishlist_category_order
WHEN OLD.name <> NEW.name
BEGIN
  UPDATE wishlist_items SET category = NEW.name WHERE category = OLD.name;
END;
