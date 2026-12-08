# Outbound module

Shipment records and dispatch state. The module owns the `outbound` Postgres
schema and provides `OutboundPort` (`contracts/src/ports.ts`).

## Data

- `outbound.shipment` - one shipment per order and tenant (`unique (tenant_id,
  order_id)`), with `waybill_no` and the lifecycle status.
- `outbound.shipment_line` - the picked/packed lines of a shipment. A line
  snapshots `item_name` and keeps `quantity`, `picked_quantity` and
  `packed_quantity`. `order_line_id` is an id-only reference to the orders
  module; there is no cross-schema foreign key.

Deleting a shipment cascades to its lines.

## Lifecycle

```
CREATED --(all lines picked)--> PICKED --(all lines packed + dispatch)--> DISPATCHED --> DELIVERED
   \--------------------------(no lines, dispatch)----------------------/
```

- A shipment created without lines keeps the legacy path: it can be dispatched
  directly from `CREATED`, which is what the orders module uses today.
- Once lines exist, picking is confirmed per line. Picking less than ordered
  keeps the shipment in `CREATED`; picking every line moves it to `PICKED`.
  Picked quantities are absolute values, so retries are idempotent.
- Packing requires `PICKED`. Packed quantities cannot exceed the picked
  quantity. Packing is recorded per line and does not change the shipment
  status; dispatch requires every line to be fully packed.
- `DELIVERED` is set by the `shipment.delivered` event handler.
- Lines can only be replaced while the shipment is `CREATED`. Line replacement,
  picking, packing and dispatch lock the shipment row `for update`, so
  concurrent transitions cannot interleave.

## Contracts

`OutboundPort`:

| Method | Purpose |
| --- | --- |
| `createShipment(input)` | Create (or re-create) a shipment; `lines` is optional. |
| `getShipment(tenantId, id)` | Shipment with lines, or `null`. |
| `listLines(tenantId, id)` | Lines of one shipment. |
| `setShipmentLines(tenantId, id, lines)` | Replace all lines while `CREATED`. |
| `confirmPick(tenantId, id, lines)` | Set picked quantities; may move to `PICKED`. |
| `confirmPack(tenantId, id, lines)` | Set packed quantities while `PICKED`. |
| `markDispatched(tenantId, id)` | Enforce pick/pack completeness, then dispatch. |
| `markDelivered(tenantId, id)` | Mark delivered. |
| `list(tenantId)` | Latest 200 shipments. |

## HTTP API

| Method and path | Permission | Description |
| --- | --- | --- |
| `GET /api/v1/shipments` | `warehouse:read` | Latest 200 shipments. |
| `GET /api/v1/shipments/:id` | `warehouse:read` | Shipment with lines; `404` when unknown. |
| `GET /api/v1/shipments/:id/lines` | `warehouse:read` | `{ items: ShipmentLine[] }`; `404` when unknown. |
| `PUT /api/v1/shipments/:id/lines` | `warehouse:write` | Replace lines, then return the detail. |
| `POST /api/v1/shipments/:id/pick` | `warehouse:write` | Confirm picked quantities. |
| `POST /api/v1/shipments/:id/pack` | `warehouse:write` | Confirm packed quantities. |
| `POST /api/v1/shipments/:id/dispatch` | `warehouse:write` | Dispatch when lines are picked and packed. |

Request bodies are validated with the contract schemas
`SetShipmentLinesInputSchema` and `ConfirmShipmentLinesInputSchema`. Domain
errors use the shared `AppError` codes: `NOT_FOUND` for an unknown shipment or
line, `CONFLICT` for an illegal status transition, `UNPROCESSABLE` when picked
or packed quantities exceed the previous step.

## Events

Consumes `shipment.delivered` and marks the matching shipment delivered. The
handler is idempotent.

## Tests

- `src/routes.test.ts` - HTTP contract with an in-memory fake port: validation,
  permissions, `404` handling and parameter forwarding.
- `src/shipment-service.integration.test.ts` - service lifecycle against
  Postgres, including rejected over-picking.
- `src/routes.integration.test.ts` - full HTTP lifecycle against Postgres:
  lines, partial/full pick, partial/full pack, dispatch guard and post-dispatch
  line lock. The integration tests apply the module migrations, use a random
  tenant and clean up afterwards; they are skipped when `DATABASE_URL` is unset.

## Non-goals

Wave planning, packing lists, returns and carrier selection belong to later
work. Cross-module needs are reported as issues instead of touching another
module's tables.
