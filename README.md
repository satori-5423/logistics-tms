# Logistics TMS

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

A modular logistics management system: order intake, warehouse operations, transport, tracking, billing, an internal
operations console and a customer portal.

This project is developed by AI agents under human architectural review.

## Stack

| Layer | Choice |
| --- | --- |
| Runtime | Node.js 24 (declared in `flake.nix`) |
| Backend | TypeScript, Fastify 5, zod, Postgres 18 |
| Frontend | React 19, MUI 7 (Material Design), TanStack Router/Query, Vite |
| i18n | react-i18next, English / Simplified Chinese / Japanese |
| Tests | Vitest (unit), Playwright planned for end-to-end |
| CI | Forgejo Actions (`forgejo-runner`) |

## Layout

```
contracts/          shared DTOs, events, ports, permissions
modules/
  platform/         tenancy, users, auth, audit, outbox, sequences
  mdm/              customers, warehouses, carriers, items
  orders/           sales orders and status machine
  inbound/          stock, receiving, allocation
  outbound/         shipments
  transport/        waybills and carrier assignment
  tracking/         tracking events, public tracking
  billing/          freight charges (demo flat rate)
apps/
  api/              composition root, HTTP layer
  worker/           outbox dispatcher
  admin-web/        internal operations console (MUI)
  customer-web/     customer portal and public tracking (MUI)
packages/
  api-client/       typed HTTP client for the API
  ui-kit/           MUI theme, layout and shared components
  i18n/             i18n core and shared locale bundles
docs/               architecture, ADRs, module specs
scripts/            migrations, seed, boundary/i18n/ascii checks
```

## Docker demo

The fastest way to see the demo accounts and the seeded walking skeleton:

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

`npm run check` runs typecheck, module boundary check, i18n parity and unit tests.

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

1. create an order in the admin console,
2. allocate stock (inbound module),
3. ship it (creates a shipment and a waybill),
4. append tracking events until `DELIVERED`,
5. the outbox worker marks the order delivered and billing creates a freight charge,
6. the waybill can be tracked publicly at `/track/<waybillNo>` without signing in.

## Documentation

- [Architecture](docs/architecture.md)
- [Releases](docs/releases.md)
- [ADRs](docs/adr/)
- [Module specifications](docs/modules/)

