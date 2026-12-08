# Logistics TMS

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

A modular logistics management system: order intake, warehouse operations, transport, tracking, billing, an internal
operations console and a customer portal. The architecture follows a Linux-kernel style workflow: one architect owns
contracts and integration, and each business module is implemented by a dedicated agent that only changes files inside
its own module.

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
contracts/          shared DTOs, events, ports, permissions (architect owned)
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
  i18n/             i18n kernel and shared locale bundles
docs/               architecture, workflow, ADRs, module specs, agent briefings
scripts/            migrations, seed, boundary/i18n/docs checks
```

Each module owns its Postgres schema (`platform`, `mdm`, `orders`, `inbound`, `outbound`, `transport`, `tracking`,
`billing`). Modules never import each other's code and never read each other's tables; they communicate through the
ports and domain events declared in `contracts/`.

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
```

`npm run check` runs typecheck, module boundary check, i18n parity and unit tests.

## Demo accounts

| Account | Password | Role |
| --- | --- | --- |
| `admin` | `Admin#2026` | admin |
| `staff` | `Staff#2026` | staff |
| `warehouse` | `Warehouse#2026` | warehouse |
| `finance` | `Finance#2026` | finance |
| `customer1` | `Customer#2026` | customer (bound to Aurora Retail) |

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
- [Development workflow](docs/workflow.md)
- [Module ownership](docs/ownership.json)
- [ADRs](docs/adr/)
- [Module specifications](docs/modules/)
- [Agent briefings](docs/agents/)

Chinese documentation mirror: `/var/tmp/GitHub/logistics-tms/docs-zh`. Translations live outside the repository;
`npm run docs:mirror` reports missing or stale mirrors. The repository itself stays English.
