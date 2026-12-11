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

## Read model backfill

The read model only sees events that arrive after it was added. Replay the
outbox into the facts with:

```sh
nix develop -c npm run db:backfill:reporting
```

The replay is idempotent and only reads `platform.outbox` plus ports.
