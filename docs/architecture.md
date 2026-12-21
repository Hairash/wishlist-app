# Architecture

One Cloudflare Worker serves the whole app from a single origin:

```
browser ──► Cloudflare edge
             ├─ /api/*        → Worker (worker/src) ──► D1 (SQLite)
             │                                    └──► Cloudinary (image uploads)
             └─ everything else → static assets (frontend/dist), SPA fallback to index.html
```

## Layout

- `frontend/`: React app (Vite). Public wishlist at `/`, admin UI at `/admin`.
- `worker/`: API Worker in TypeScript with no framework dependencies.
  - `src/index.ts`: router, origin check, error handling.
  - `src/public.ts`: public list, reserve/undo, comments/undo.
  - `src/admin.ts`: admin session, item CRUD, image upload.
  - `src/cookies.ts`: HMAC-signed admin session cookie and "undo actions" cookie.
  - `src/ratelimit.ts`: per-IP fixed-window limits stored in D1.
  - `src/validators.ts`: markdown, URL and field validation, ported from the Django version.
  - `migrations/`: D1 schema migrations.
  - `test/`: vitest suite running inside the Workers runtime.
- `.github/workflows/`: CI (`ci.yml`) and deploy to Cloudflare (`deploy.yml`).

## Data model (D1)

- `wishlist_items`: title, markdown body, JSON `metadata` (`links`, `images`), visibility flags, `position` (manual order, set with the ↑/↓ buttons in the admin panel).
- `reservations`: at most one per item (`UNIQUE(item_id)`, so reserving is atomic).
- `comments`: many per item.
- `rate_limits`: counters for reserve and comment creation.

Ids use `AUTOINCREMENT`, so they're never reused. The undo cookie stores the ids of reservations and comments that a browser created, and a reused id could otherwise grant undo rights over someone else's entry.

## Auth

- **Admin**: `POST /api/admin/session/` with `ADMIN_PASSWORD` sets a signed `wishlist_session` cookie (HttpOnly, SameSite=Lax, 14 days). The session is stateless, and rotating `SESSION_SECRET` invalidates all sessions.
- **Public undo**: a signed `wishlist_actions` cookie lists the ids this browser created.
- **CSRF**: SameSite=Lax cookies, plus a check that rejects POST/PATCH/DELETE requests whose `Origin` is a foreign site.

History: the Django + DRF backend on Render with Neon Postgres is preserved at tag `v1.0-django`.
