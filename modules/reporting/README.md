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

`GET /api/v1/reporting/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&groupBy=customer|route|day`

Requires `reporting:read`. Dates are inclusive and interpreted in
Asia/Shanghai. Revenue is returned in minor units; rows are split by currency.

## Read model backfill

The read model only sees events that arrive after it was added. Replay the
outbox into the facts with:

```sh
nix develop -c npm run db:backfill:reporting
```

The replay is idempotent and only reads `platform.outbox` plus ports.
