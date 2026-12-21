# wishlist-app

A wishlist app: a React frontend plus a Cloudflare Worker API backed by D1, deployed as a single Worker on Cloudflare's free plan.

## Repository structure
- `frontend/`: React web app (Vite)
- `worker/`: Cloudflare Worker API (TypeScript) with D1 migrations and tests
- `docs/`: architecture, API, development and deployment notes

## Quick start
```bash
cd worker && npm ci && cp .dev.vars.example .dev.vars && npm run db:migrate:local && npm run dev
# in another terminal
cd frontend && npm ci && npm run dev     # http://localhost:5173 (admin password: admin)
```

See `docs/development.md` for details.

## CI / deployment
GitHub Actions runs typecheck, lint and tests on pushes and pull requests. When CI passes on `main`, the app is deployed to Cloudflare (migrations + `wrangler deploy`). See `docs/deployment.md`.

The previous Django/Render/Neon version is tagged `v1.0-django`.
