# Deployment

Everything runs on Cloudflare's free plan as **one Worker**:

- **Static frontend**: `frontend/dist` is uploaded as Worker static assets. Asset requests are free, unlimited, and don't invoke the Worker.
- **API**: `/api/*` runs the Worker in `worker/src` (TypeScript, no framework).
- **Database**: Cloudflare D1 (SQLite), bound as `DB`.
- **Images**: Cloudinary (unchanged), uploaded with signed REST calls from the Worker.

Frontend and API share one origin, so there's no CORS, and the cookies are first-party (`SameSite=Lax`). That's why admin login also works in Safari now. Workers don't sleep, so there's no cold start.

The previous Django + Render + Neon + Cloudflare Pages setup is preserved at git tag `v1.0-django`.

## Free-tier budget

| Resource | Free limit | This app |
|---|---|---|
| Worker requests | 100,000 / day | 1 per page load + 1 per item for comments + actions |
| Worker CPU | 10 ms / request | ~1 ms (waiting on D1/Cloudinary doesn't count) |
| Static asset requests | unlimited | — |
| D1 storage | 5 GB | KBs |
| D1 rows read | 5 M / day | ~(items + comments) per page load |
| D1 rows written | 100 k / day | ~2 per reservation/comment (row + rate-limit counter) |

## 1) One-time setup

Run from `worker/`:

```bash
npm ci
npx wrangler login

# Create the database, then paste the printed database_id into wrangler.jsonc (d1_databases[0].database_id).
npx wrangler d1 create wishlist-app

# Create the tables.
npx wrangler d1 migrations apply DB --remote

# Secrets (prompted for values).
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_SECRET     # e.g. output of: openssl rand -base64 32
npx wrangler secret put CLOUDINARY_URL     # cloudinary://API_KEY:API_SECRET@CLOUD_NAME

# Build the frontend, apply migrations, deploy.
npm run deploy
```

If the account has never used Workers, `wrangler deploy` will ask you to pick a `*.workers.dev` subdomain. The app is then served at `https://wishlist-app.<subdomain>.workers.dev`. To use your own domain, open Workers & Pages → `wishlist-app` → Settings → Domains & Routes → Add → Custom domain. The domain must be on Cloudflare DNS.

`SESSION_SECRET` signs the admin session cookie and the public "undo" cookie. Rotating it logs the admin out everywhere and drops pending undo rights.

## 2) Move existing data from Neon

Copy the Neon connection string from Render (service → Environment → `DATABASE_URL`) or from the Neon console. Then, in `worker/`:

```bash
DATABASE_URL='postgresql://…' npm run export:neon        # writes neon-export.sql (gitignored)
npx wrangler d1 execute wishlist-app --remote --file=neon-export.sql
```

Run it once, against a freshly migrated, empty database. Ids are preserved, and new rows continue after the highest imported id. Image URLs point to Cloudinary and keep working.

## 3) GitHub Actions

- `.github/workflows/ci.yml` runs on PRs and on pushes to `main`. It covers the worker (typecheck + vitest in the Workers runtime) and the frontend (eslint + vitest).
- `.github/workflows/deploy.yml` runs after CI succeeds on `main`, or manually through `workflow_dispatch`. It builds the frontend, applies pending D1 migrations, and runs `wrangler deploy`.

Repository secrets (Settings → Secrets and variables → Actions):

- `CLOUDFLARE_API_TOKEN`: a custom API token with **Account → Workers Scripts → Edit** and **Account → D1 → Edit**, scoped to your account. The "Edit Cloudflare Workers" template plus D1 Edit also works.
- `CLOUDFLARE_ACCOUNT_ID`: your 32-character account ID.

These old secrets are no longer used and can be deleted: `RENDER_DEPLOY_HOOK_URL`, `CLOUDFLARE_PROJECT_NAME`, `VITE_API_BASE_URL`.

Worker secrets (`ADMIN_PASSWORD`, `SESSION_SECRET`, `CLOUDINARY_URL`) live in Cloudflare, not GitHub. `wrangler deploy` keeps them.

## 4) Decommission the old stack

Do this only after the new URL works and the data has been imported:

1. Render: delete the `wishlist-app` web service.
2. Cloudflare Pages: delete the `wishlist-app` Pages project (`wishlist-app-74r.pages.dev`). You can also keep it around for a while with a redirect.
3. Neon: delete the `wishlist-app-db` project. Optionally keep a `pg_dump` first.

## Configuration reference

| Name | Kind | Purpose |
|---|---|---|
| `ADMIN_PASSWORD` | secret | Admin login password |
| `SESSION_SECRET` | secret | HMAC key for the session and undo cookies |
| `CLOUDINARY_URL` | secret | Enables image uploads; without it, uploads return 503 |
| `RESERVE_RATE_LIMIT` | var (`wrangler.jsonc`) | Per-IP reservation rate, e.g. `10/hour` |
| `COMMENT_RATE_LIMIT` | var (`wrangler.jsonc`) | Per-IP comment-creation rate, e.g. `20/hour` |
| `ALLOWED_ORIGINS` | var (dev only, `.dev.vars`) | Extra origins allowed to send POST/PATCH/DELETE (the Vite dev server) |
