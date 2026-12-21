# Development

Requires Node 22+.

## API (Cloudflare Worker)

```bash
cd worker
npm ci
cp .dev.vars.example .dev.vars        # local secrets: ADMIN_PASSWORD=admin, etc.
npm run db:migrate:local              # creates the local D1 (SQLite) database under .wrangler/
npm run dev                           # http://localhost:8787 — API + last frontend build
npm run typecheck
npm test                              # vitest inside the Workers runtime (local D1, no network)
```

`npm run dev` also serves `../frontend/dist`. Run `npm run build:frontend` first to see the full app on :8787 without Vite.

Useful commands:

- `npx wrangler d1 execute DB --local --command "SELECT * FROM wishlist_items"`: query the local database.
- `npx wrangler d1 migrations create DB <name>`: add a schema migration (`migrations/NNNN_<name>.sql`). It's applied locally with `npm run db:migrate:local` and in production by the deploy workflow.

## Frontend

```bash
cd frontend
npm ci
npm run dev        # http://localhost:5173, proxies /api to the worker on :8787
npm run lint
npm run test
```

### Frontend environment variables

- `VITE_API_BASE_URL`: API base URL. The default `/api` is correct in production, where frontend and API share an origin.
- `VITE_DEV_PROXY_TARGET`: Vite dev proxy target. Defaults to `http://127.0.0.1:8787`.

The Vite origin (`http://localhost:5173`) is listed in `ALLOWED_ORIGINS` in `.dev.vars`. Without it, the worker rejects state-changing requests that come through the proxy.

## Checks before a PR

```bash
bash skills/pre-pr-checks/scripts/run_pre_pr_checks.sh
```
