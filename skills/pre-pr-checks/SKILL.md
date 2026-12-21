---
name: pre-pr-checks
description: Run repository checks before opening a pull request. Use when asked to validate a change, run lint/tests, or perform pre-PR verification. Covers the Cloudflare Worker API (typecheck + vitest) and the React frontend (lint + vitest).
---

# Pre-PR Checks

Run all quality checks before creating a PR.

## Workflow

1. Ensure repository dependencies are present.
2. Run worker typecheck and tests.
3. Run frontend linting and tests.
4. Report pass/fail status per command.

## Commands for wishlist-app

Run from repo root:

```bash
bash skills/pre-pr-checks/scripts/run_pre_pr_checks.sh
```

## Requirements

- Run `npm ci` in `worker/` and `frontend/` first if `node_modules` is missing.
- Stop on first failure and report the failing command.
