# Testing

## Fast gate

`TMPDIR=/var/tmp/nix-shell nix develop -c npm run check` runs typecheck, module boundaries,
i18n parity, the ASCII check, the secret scan, the route inventory check and the Vitest
suite. It is the gate for every pull request and release. CI additionally enforces frontend
bundle budgets, dependency audit and a migration/seed smoke test.

When adding, renaming or removing an HTTP route, regenerate the inventory with:

```sh
TMPDIR=/var/tmp/nix-shell nix develop -c node scripts/check-routes.mjs --write
```

In maintenance mode, every bug fix must include a regression test (unit or integration as
appropriate), and user-visible fixes should be covered by the focused UX and browser checks
below.

## Module integration test harness

Module integration tests share their Postgres and Fastify plumbing through
`@logistics/module-platform/testing`: `createTestPool`, `applyTestMigrations` (advisory-locked
module migrations), `installTestPrincipal` and `installTestErrorHandler`. Keep module-specific
seed and cleanup helpers local to the module's `test-database.ts` or `test-support.ts`.

## Accessibility tests

Vitest runs axe-core accessibility audits against rendered SSR markup and
jsdom-mounted auth forms. The shared helper lives at `@logistics/ui-kit/testing`
(`auditHtml`, `auditElement`, `mountForA11y`) and disables only layout-dependent
`color-contrast` rules by default. Add `*.a11y.test.tsx` coverage for new
shared components and public/auth pages; the tests run as part of `npm test`
and CI.

## Load tests (k6)

`k6` comes from `flake.nix`. Run a smoke load test against a seeded API:

```sh
TMPDIR=/var/tmp/nix-shell nix develop -c npm run test:load
```

Environment overrides: `BASE_URL` (default `http://127.0.0.1:18082`),
`LOADTEST_USERNAME` / `LOADTEST_PASSWORD` (default demo admin), `VUS` (5) and
`DURATION` (`10s`). The script logs in once in `setup()`, then samples `/health`,
`GET /api/v1/orders`, `GET /api/v1/waybills` and
`GET /api/v1/reporting/summary`; it fails when error rate exceeds 2%, p95
latency exceeds 800 ms, or fewer than 98% of checks pass. Do not point the
default credentials at production; pass dedicated credentials through the
environment.

## Performance budget

API latency/error budgets are enforced by the k6 load test thresholds above.
Frontend compressed bundle budgets are enforced after building the three web
apps (also run in CI):

```sh
nix develop -c npm -w @logistics/admin-web run build
nix develop -c npm -w @logistics/customer-web run build
nix develop -c npm -w @logistics/driver-web run build
nix develop -c npm run check:performance
```

`scripts/check-performance-budget.mjs` checks gzip sizes for the entry
`index-*.js` and total JS/CSS assets:

- `admin-web`: entry <= 700 KiB, total <= 800 KiB
- `customer-web`: entry <= 650 KiB, total <= 750 KiB
- `driver-web`: entry <= 500 KiB, total <= 600 KiB

Raising a budget requires an explicit change to the script and review by the
architect.

## Fault injection

The worker supports opt-in outbox handler faults through the `FAULT_INJECTION`
JSON array environment variable (default disabled):

```sh
FAULT_INJECTION='[{"point":"outbox.handler","match":"order.created","failCount":2}]'
```

Each matching event consumes one failure and hits the normal retry/backoff path
with audit-free worker logging. Invalid configuration is ignored fail-safe and
logged as a warning. Use this only in tests or controlled recovery drills.

## Contract tests

`apps/api/src/contracts.test.ts` boots module discovery and port wiring without a
database to verify every declared module is present with a migrations directory,
every required `Ports` method is exposed by a provider, and event handlers only
listen to declared `EVENT_NAMES`. `contracts/src/events.test.ts` checks every
domain event name has a payload schema and validates representative payloads.

## Visual regression tests

Playwright captures full-page 1440x900 baselines for the three portal login
pages (admin, customer, driver):

```sh
TMPDIR=/var/tmp/nix-shell nix develop -c npm run test:visual
```

Baselines live in `e2e/visual.spec.ts-snapshots/` and compare with a 3% pixel
ratio tolerance, disabled animations and pinned `en` UI language. Update
snapshots only for intentional UI changes:

```sh
TMPDIR=/var/tmp/nix-shell nix develop -c npx playwright test --project=visual --update-snapshots
```

The manual e2e workflow also runs the visual project.

## Browser end-to-end tests

`e2e/` contains Playwright smoke tests for the seeded development stack:

- admin: sign-in, orders, waybills, reporting page, permission-filtered nav;
- customer portal: order detail with POD section, tracking keeps the shell;
- anonymous public tracking.

Run them locally:

```sh
TMPDIR=/var/tmp/nix-shell nix develop -c npm run db:migrate
TMPDIR=/var/tmp/nix-shell nix develop -c npm run db:seed
# start dev:api, dev:admin and dev:customer in another terminal
TMPDIR=/var/tmp/nix-shell nix develop -c npm run test:e2e
```

Playwright and its browsers come from `flake.nix`; do not install them into the
system. The dev shell raises the login rate limits so repeated browser runs do
not throttle each other. CI and production keep the secure defaults.

The `e2e` Forgejo workflow is manual (`workflow_dispatch`). It runs the same
tests in the Playwright container against a seeded Postgres service.

## Other verification commands

| Command | Purpose |
| --- | --- |
| `npm run check` | fast gate used on every PR and release |
| `npm run test:e2e` | seeded Playwright smoke tests (admin, customer, finance, public tracking) |
| `npm run test:visual` | Playwright login-page visual baselines |
| `npm run test:load` | k6 smoke load test against a seeded API |
| `npm run check:performance` | verify gzip bundle budgets after building the three web apps |
| `npm run db:backup-drill` | dump, restore to a temporary database and compare key table counts |
| `npm run check:routes` | verify `docs/route-inventory.md` matches registered routes |

See [maintenance.md](maintenance.md) for the release and post-release checklist.
