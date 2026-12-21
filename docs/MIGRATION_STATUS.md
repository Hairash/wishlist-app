# Migration to Cloudflare Workers: status and next steps

Last updated: 2026-12-21. Branch: `main`.

## Why
The old stack sent the frontend (Cloudflare Pages) to a Django API on Render's free tier, which sleeps when idle, with Neon Postgres behind it. First visits often waited 30–90 s, and admin login used third-party cookies that Safari blocks. The new stack is a single Cloudflare Worker that serves the React build plus a TypeScript API on D1. It has no cold start, runs on one origin, and costs $0 on the free plan. The old version is tagged `v1.0-django`.

## Done
- [x] Tagged the old version as `v1.0-django`.
- [x] Rewrote the API as a Cloudflare Worker (`worker/`), keeping the same endpoints and error format. Tests are ported (29 Worker tests, 8 frontend tests).
- [x] Fixed bugs from the old version:
  - Listing comments was rate-limited (20/hour per IP) even though the page loads comments for every item.
  - API error messages never reached the UI.
  - Admin login didn't work in Safari (third-party cookie).
  - `DEBUG=True` was on in production.
- [x] Added manual item ordering: ↑/↓ buttons in `/admin`, migration `0002_manual_order.sql`, and `PUT /api/admin/wishlist-items/order/`.
- [x] Created the Cloudflare D1 database `wishlist-app` (its id is in `worker/wrangler.jsonc`) and applied migrations 0001 and 0002 remotely.
- [x] Set Worker secrets in Cloudflare: `ADMIN_PASSWORD`, `SESSION_SECRET`, `CLOUDINARY_URL`. They're stored only in Cloudflare, never in git.
- [x] Copied the data from Neon to D1 (4 items, 3 reservations, 4 comments) and checked that it matches the old API field by field.
- [x] Deployed the app at https://wishlist-app.maslevian.workers.dev

## Remaining
1. **Cloudflare API token for GitHub Actions.** In progress, done through the browser.
   - Cloudflare → My Profile → API Tokens → Create Token → Start from scratch → **Account policy**.
   - Account: your account only. Permissions: **Workers Scripts: Edit** and **D1: Edit**, nothing else.
   - Save it as the GitHub repository secret `CLOUDFLARE_API_TOKEN`.
   - Make sure the secret `CLOUDFLARE_ACCOUNT_ID` exists. Its value is the account ID shown on the Cloudflare dashboard (Workers & Pages → right sidebar).
2. **Delete obsolete GitHub secrets:** `RENDER_DEPLOY_HOOK_URL`, `CLOUDFLARE_PROJECT_NAME`, `VITE_API_BASE_URL`.
3. **Manual checks on the live site:** admin login, editing an item, uploading an image (Cloudinary hasn't been tested against the real account yet), reserve + undo, comment + undo, and ↑/↓ ordering.
4. **Push `main`** (after step 1). CI runs, then `deploy.yml` applies D1 migrations and runs `wrangler deploy` using the token from step 1. Check that the Deploy run in GitHub Actions is green.
5. **Switch users over:** share the new URL. Optionally add a custom domain under Workers & Pages → wishlist-app → Settings → Domains & Routes.
6. **Shut down the old stack** once the new one is confirmed:
   - Render: delete the web service `wishlist-app` (`wishlist-app-x25n.onrender.com`).
   - Cloudflare Pages: delete the project `wishlist-app` (`wishlist-app-74r.pages.dev`), or keep it briefly with a redirect.
   - Neon: delete the project `wishlist-app-db`, after an optional `pg_dump` backup.
   - If anything was reserved or commented on the old site after 2026-12-19, re-add it manually in the new one first.
7. Optional cleanup: remove the leftover local `backend/` folder (only ignored files remain: `.venv`, `db.sqlite3`) and the root `.env`, which only the Django version used.

## Continuing on another device
```bash
git clone https://github.com/Hairash/wishlist-app.git && cd wishlist-app
cd worker && npm ci && cp .dev.vars.example .dev.vars && npm run db:migrate:local
npx wrangler login     # only needed to touch production (deploy, D1, secrets) from this machine
```
- Local development: see `docs/development.md`. Deployment and production commands: see `docs/deployment.md`.
- Production secrets can't be read back from Cloudflare. To change one, overwrite it with `npx wrangler secret put <NAME>`.
- Query production data: `npx wrangler d1 execute wishlist-app --remote --command "SELECT id, title, position FROM wishlist_items ORDER BY position"`
