# API

Base path: `/api/`

## Public endpoints

- `GET /api/wishlist-items/` — list publicly visible wishlist items in the admin-defined manual order.
- `POST /api/wishlist-items/{id}/reserve/` — reserve an item (optional `reserved_by_name`).
  - Returns `409` if item is already reserved.
  - Rate-limited per IP (`RESERVE_RATE_LIMIT`, default `10/hour`).
- `DELETE /api/wishlist-items/{id}/reserve/` — undo a reservation (only from the browser that made it).
- `GET /api/wishlist-items/{id}/comments/` — list comments for an item.
- `POST /api/wishlist-items/{id}/comments/` — create a comment (`text` required, `author_name` optional).
  - Rate-limited per IP (`COMMENT_RATE_LIMIT`, default `20/hour`). Listing is not rate-limited.
- `DELETE /api/wishlist-items/{id}/comments/{comment_id}/` — undo a comment (only from the browser that wrote it).

## Admin auth/session endpoints

- `GET /api/admin/session/` — return `{ "is_authenticated": boolean }` for the current session.
- `POST /api/admin/session/` — authenticate admin session using payload `{ "password": "..." }`.
- `DELETE /api/admin/session/` — clear admin session.

## Admin item endpoints

Authentication: the signed `wishlist_session` cookie set by `POST /api/admin/session/`.

- `GET /api/admin/wishlist-items/` — list all items for admin management.
- `POST /api/admin/wishlist-items/` — create item.
- `PUT /api/admin/wishlist-items/order/` — save the manual display order: `{ "ids": [3, 1, 2] }` with every item id exactly once. Returns the reordered admin list. New items are placed on top.
- `PATCH /api/admin/wishlist-items/{id}/` — update item fields.
- `DELETE /api/admin/wishlist-items/{id}/` — delete the item and its reservation and comments. Requires `X-Confirm-Delete: true`. For a reserved item, the first attempt returns `409` with a warning. After confirmation, retry with both `X-Confirm-Delete: true` and `X-Confirm-Reserved-Delete: true`.
- `POST /api/admin/wishlist-items/{id}/images/` — multipart upload of `images` (max 5 per item) to Cloudinary. With `persist_metadata=false` (+ `existing_image_count`), returns `{ "urls": [...] }` without saving.

Admin item responses exclude reservation and comment data. Public item responses include `description_changed_after_reservation` for descriptions updated during the current visible reservation.

## Validation and sanitization rules

- `content_markdown` and comment `text` reject raw HTML tags.
- Markdown/link content rejects dangerous protocols such as `javascript:` and `data:`.
- `metadata.links` and `metadata.images` must be arrays of valid `http(s)` URLs (`images`: max 5).
- Unsafe requests (POST/PATCH/DELETE) with a foreign `Origin` header are rejected with `403`.

## Error response format

Most API errors are returned as:

```json
{
  "error": {
    "status_code": 400,
    "errors": {
      "field": ["message"]
    }
  }
}
```

## Wishlist item fields

- `title` (string)
- `content_markdown` (string): markdown content for item description.
- `metadata` (object): arbitrary item metadata (e.g. links, image URLs, tags).
- `is_visible_public` (bool): public visibility flag.
- `category` (string): optional category label. An empty string leaves the item uncategorized.
- `reservations_visible_public` (bool): reservation state visibility flag.
- `comments_enabled` (bool): controls if public comments can be created.
