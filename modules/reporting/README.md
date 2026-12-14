# reporting

Owner: `logistics-architect` (scaffold; may be handed to a reporting agent).

Builds a read model from domain events and serves operation reports. The
module never reads another module's tables; it only consumes events and calls
ports.

Owned paths:
- `modules/reporting/*`

## Read model

- `reporting.order_fact` - one row per order, updated by `order.*` and
  `shipment.delivered` events. Stores customer, reference, lifecycle
  timestamps and the delivery route.
- `reporting.revenue_fact` - one row per `charge.created` event.

Event handlers are idempotent: inserts use `on conflict do nothing` and
lifecycle updates keep the first timestamp.

## API

Internal reporting routes require `reporting:read`:

- `GET /api/v1/reporting/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&groupBy=customer|route|day`
- `GET /api/v1/reporting/summary/export` and `GET /api/v1/reporting/summary/export.pdf`
- `GET /api/v1/reporting/operations`
- `GET /api/v1/reporting/operations/export` and `GET /api/v1/reporting/operations/export.pdf`
- `GET /api/v1/reporting/kpi` and `GET /api/v1/reporting/kpi/export.pdf`

Customer-scoped report routes require an authenticated bound customer:

- `GET /api/v1/customer/reports/summary`
- `GET /api/v1/customer/reports/operations`
- `GET /api/v1/customer/reports/kpi`

Dates are inclusive and interpreted in Asia/Shanghai. Revenue is returned in
minor units; rows are split by currency. The full generated route inventory is
in `docs/route-inventory.md`.

## Custom report definitions

Tenants can save report presets ("custom reports") combining a source and a
dimension (`reporting.report_definition`):

- `GET /api/v1/reporting/definitions` (`reporting:read`) lists up to 200 saved
  definitions for the caller tenant, sorted by name.
- `POST /api/v1/reporting/definitions` (`reporting:write`) creates
  `{ name, description?, source, groupBy? }`; `source` is `summary`,
  `operations` or `kpi`. `groupBy` defaults to `customer` for summary and
  `warehouse` for operations/kpi, and is validated per source (`summary`:
  customer/route/day; operations/kpi: warehouse/customer/day). Duplicate names
  return `409`; create/update/delete write audits.
- `PATCH /api/v1/reporting/definitions/:id` and
  `DELETE /api/v1/reporting/definitions/:id` (`reporting:write`) update or
  delete one definition; unknown/cross-tenant/invalid ids return `404`.
- `POST /api/v1/reporting/definitions/:id/run` (`reporting:read`) takes
  `{ from, to, customerId? }` and returns `{ definition, report }` using the
  same row shapes as the corresponding built-in report endpoint; invalid date
  ranges return `400`.

## Read model backfill

The read model only sees events that arrive after it was added. Replay the
outbox into the facts with:

```sh
nix develop -c npm run db:backfill:reporting
```

The replay is idempotent and only reads `platform.outbox` plus ports.
