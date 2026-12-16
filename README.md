# Logistics TMS

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

A modular logistics management system (TMS + WMS): order intake, warehouse operations,
transport, tracking, billing, reporting, an internal operations console, a customer portal
and a driver PWA.

The core internal product is feature-complete and in maintenance mode (latest tag
`v1.16.0`). The remaining open issues are external/third-party integrations that are
deferred until provider choices and credentials are available; see
[Maintenance](docs/maintenance.md) and [Releases](docs/releases.md).

This project is developed by AI agents under human architectural review.

## Screenshots

<table>
  <tr>
    <td width="38%"><img src="docs/screenshots/admin-dashboard.png" alt="Operations console dashboard" width="100%" /></td>
    <td width="38%"><img src="docs/screenshots/customer-orders.png" alt="Customer portal order list" width="100%" /></td>
    <td width="24%" align="center"><img src="docs/screenshots/driver-task-detail.png" alt="Driver PWA waybill detail" width="100%" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Operations console</sub></td>
    <td align="center"><sub>Customer portal</sub></td>
    <td align="center"><sub>Driver PWA</sub></td>
  </tr>
</table>

## Stack

| Layer | Choice |
| --- | --- |
| Runtime | Node.js 24 (declared in `flake.nix`) |
| Backend | TypeScript, Fastify 5, zod, Postgres 18 |
| Frontend | React 19, MUI 7 (Material Design), TanStack Router/Query, Vite |
| i18n | react-i18next, English / Simplified Chinese / Japanese |
| Tests | Vitest (unit, integration, axe accessibility), Playwright (browser e2e and visual regression), k6 load tests |
| CI | Forgejo Actions: `npm run check`, boundary/secret/route checks, frontend build budgets, migration and seed smoke test |

## Layout

```
contracts/          shared DTOs, events, ports, permissions
modules/
  platform/         tenancy, users, auth, audit, outbox, sequences, files, notifications
  mdm/              customers, warehouses, carriers, items, driver and item master data
  orders/           sales orders, lifecycle, cross-dock direct ship, templates and import
  inbound/          stock, receiving, allocation, holds, returns, serials and kits
  outbound/         shipments, pick/pack, dispatch and handover
  transport/        waybills, carrier assignment and delivery windows
  tracking/         tracking events, POD, exceptions, claims and public tracking
  billing/          freight charges, rate cards, statements, invoices and receivables
  reporting/        event-driven read model, reports, exports and saved definitions
apps/
  api/              composition root, HTTP layer
  worker/           outbox dispatcher
  admin-web/        internal operations console (MUI)
  customer-web/     customer portal and public tracking (MUI)
  driver-web/       driver PWA (MUI)
packages/
  api-client/       typed HTTP client for the API
  ui-kit/           MUI theme, layout and shared components
  i18n/             i18n core and shared locale bundles
e2e/                Playwright end-to-end and visual tests
docs/               architecture, ADRs, module specs, operations and testing guides
scripts/            migrations, seed, boundary/i18n/ascii/secret/route/budget checks, drills
```

## Docker demo

The fastest way to see the demo accounts and the seeded data:

```sh
docker compose up --build
```

- admin console: http://localhost:18080
- customer portal: http://localhost:18081
- driver PWA: http://localhost:18083
- API: http://localhost:18082
- `docker compose down -v` removes the database and uploads volumes

The `migrate` service applies all `modules/*/db/migrations/*.sql` files and then
loads the demo dataset from [`db/demo.sql`](db/demo.sql). The same dataset is
used by `npm run db:seed`.

The browser smoke tests (`npm run test:e2e`) assume the freshly seeded stack,
because they look for the seeded order and waybill numbers on the first page.
Run them against a clean database:

```sh
docker compose down -v
docker compose up -d --build
nix develop -c npm run test:e2e
```

## Quick start

```sh
nix develop            # toolchain declared in flake.nix
npm install
npm run db:migrate     # applies modules/*/db/migrations/*.sql
npm run db:seed        # demo tenant, users, master data and stock

npm run dev:api        # http://127.0.0.1:18082
npm run dev:worker     # outbox consumer
npm run dev:admin      # http://127.0.0.1:18080
npm run dev:customer   # http://127.0.0.1:18081
npm run dev:driver     # http://127.0.0.1:18083
```

`npm run check` runs typecheck, module boundary check, i18n parity, ASCII check, secret scan,
route inventory check and the Vitest suite. CI also enforces frontend bundle budgets and a
migration/seed smoke test. See [Testing](docs/testing.md) for e2e, visual, load, accessibility
and backup drill commands.

## Demo accounts

| Account | Password | Role |
| --- | --- | --- |
| `admin` | `Admin#2026` | admin |
| `staff` | `Staff#2026` | staff |
| `warehouse` | `Warehouse#2026` | warehouse |
| `finance` | `Finance#2026` | finance |
| `customer` | `Customer#2026` | customer (bound to Aurora Retail) |
| `driver` | `Driver#2026` | driver (assigned to `WB-2026-000001`) |

The customer portal also allows self registration. A new account starts in `pending` state and cannot see business
data until staff binds it to a customer record.

## Walking skeleton

The seed data supports the full flow:

1. create an order in the admin console (or via the orders API),
2. allocate stock (inbound module),
3. ship it (creates a shipment and a waybill), or use cross-dock direct ship to receive and
   ship matching inbound stock in one call,
4. append tracking events until `DELIVERED` (admin, driver PWA or carrier integration),
5. the outbox worker marks the order delivered; billing creates a freight charge and
   reporting updates its facts,
6. the waybill can be tracked publicly at `/track/<waybillNo>` without signing in.

## Maintenance

- Keep `main` green: `TMPDIR=/var/tmp/nix-shell nix develop -c npm run check`.
- Fixes use a feature branch and pull request; the architect squash-merges. Root READMEs
  and `docs/` are architect-owned.
- Third-party integrations remain blocked/deferred; no internal backlog is pending.
- Automation is limited to housekeeping (CI container cleanup, nix temp cleanup, GitHub
  mirror). The development dispatcher and idle pump are removed for maintenance mode.

## Documentation

- [Architecture](docs/architecture.md)
- [Maintenance guide](docs/maintenance.md)
- [Releases](docs/releases.md)
- [Development workflow](docs/workflow.md)
- [Testing](docs/testing.md)
- [On-call runbook](docs/ops/on-call.md)
- [Pagination conventions](docs/pagination.md)
- [HTTP route inventory](docs/route-inventory.md)
- [ADRs](docs/adr/)
- [Module specifications](docs/modules/)
