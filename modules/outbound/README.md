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
- `outbound.pick_wave` - a warehouse picking batch with `OPEN`, `PICKING`,
  `COMPLETED` or `CANCELLED` status and its transition timestamps.
- `outbound.pick_wave_shipment` - membership of shipments in a wave. The pair
  `(wave_id, shipment_id)` is unique and rows are kept for history after a wave
  completes or is cancelled.

Deleting a shipment cascades to its lines and wave membership; deleting a wave
cascades to its membership rows.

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
| `GET /api/v1/shipments/:id/handover` | `warehouse:read` | Driver handover manifest as JSON. |
| `GET /api/v1/shipments/:id/handover.csv` | `warehouse:read` | The same manifest as UTF-8 CSV (`text/csv`). |
| `GET /api/v1/pick-waves` | `warehouse:read` | Latest 200 waves; optional `status` and `warehouseId` filters. |
| `POST /api/v1/pick-waves` | `warehouse:write` | Create an `OPEN` wave from `{ warehouseId, shipmentIds }`. |
| `GET /api/v1/pick-waves/:id` | `warehouse:read` | Wave with its shipments and aggregated pick list. |
| `POST /api/v1/pick-waves/:id/start` | `warehouse:write` | `OPEN -> PICKING`. |
| `POST /api/v1/pick-waves/:id/complete` | `warehouse:write` | `PICKING -> COMPLETED`. |
| `PATCH /api/v1/pick-waves/:id/cancel` | `warehouse:write` | `OPEN` or `PICKING -> CANCELLED`. |
| `POST /api/v1/outbound/packing-plan` | `warehouse:read` | Deterministic same-SKU carton recommendation (pure calculation). |
| `POST /api/v1/outbound/cross-dock-plan` | `warehouse:read` | Deterministic cross-dock matching of inbound arrivals to outbound demand. |

Request bodies are validated with the contract schemas
`SetShipmentLinesInputSchema` and `ConfirmShipmentLinesInputSchema`. Domain
errors use the shared `AppError` codes: `NOT_FOUND` for an unknown shipment or
line, `CONFLICT` for an illegal status transition, `UNPROCESSABLE` when picked
or packed quantities exceed the previous step.

## Handover manifest

`GET /api/v1/shipments/:id/handover` builds a read-only manifest from the
shipment lines plus the `orders` and `mdm` ports:

```json
{
  "shipmentId": "<uuid>",
  "orderId": "<uuid>",
  "waybillNo": null,
  "status": "PICKED",
  "createdAt": "2026-12-09T00:00:00.000Z",
  "recipient": {
    "id": "<uuid>",
    "name": "ACME Retail",
    "contactName": "Li Wei",
    "contactPhone": "+86 138",
    "city": "Shanghai"
  },
  "warehouse": {
    "id": "<uuid>",
    "code": "WH-1",
    "name": "Shanghai DC",
    "city": "Shanghai",
    "address": "123 Dock Road"
  },
  "lines": [
    {
      "lineId": "<uuid>",
      "itemId": "<uuid>",
      "itemName": "Widget",
      "quantity": 5,
      "pickedQuantity": 5,
      "packedQuantity": 5
    }
  ],
  "totals": { "lineCount": 1, "quantity": 5, "pickedQuantity": 5, "packedQuantity": 5 }
}
```

`ctx.ports.orders.getOrderCustomer` resolves the customer id for the shipment
order and `ctx.ports.mdm` provides the customer and warehouse details. When
master data is missing the manifest still returns `200` with `null` fields;
only an unknown shipment is `404`.

`GET /api/v1/shipments/:id/handover.csv` writes the same data as one row per
line (shipment and recipient fields repeat on every row), with the columns
`shipmentId, orderId, waybillNo, status, customerName, contactName,
contactPhone, city, warehouseName, itemName, quantity, pickedQuantity,
packedQuantity`. Values containing a comma, quote, CR or newline are quoted
per RFC 4180, rows end with CRLF and the body starts with a UTF-8 BOM so
spreadsheets detect the encoding. Values that start with `=`, `+`, `-` or `@`
(ignoring leading whitespace) are prefixed with an apostrophe so a customer or
item name cannot be executed as a spreadsheet formula. A shipment without lines still gets one row
so the file is never header-only. The response sets
`Content-Disposition: attachment; filename="handover-<shipmentId>.csv"`.

This is a handover manifest only; carrier label printing and PDF output are
out of scope.

## Pick waves

A pick wave groups shipments of one warehouse into a single picking batch.

Creation (`POST /api/v1/pick-waves`) validates that every shipment exists in the
caller tenant, belongs to the requested warehouse, is still `CREATED`, and is
not already part of an `OPEN` or `PICKING` wave. Shipment rows are locked
`for update` in id order before the occupancy check, so two concurrent requests
cannot put the same shipment into two active waves. A failed check returns
`404` for a missing or cross-tenant shipment and `409` for a wrong warehouse,
wrong status or active occupation.

State machine:

```
OPEN --start--> PICKING --complete--> COMPLETED
  \               /
   +---cancel-----+--> CANCELLED
```

`COMPLETED` and `CANCELLED` waves keep their membership rows for history but no
longer occupy the shipments, so the same shipment can join a new wave. Illegal
transitions return `409`. Every mutation writes an audit record
(`pick_wave.create`, `pick_wave.start`, `pick_wave.complete`,
`pick_wave.cancel`).

The detail response contains `shipments` (one row per shipment with line and
quantity totals) and `items`, the pick list aggregated by `item_id` across all
shipments:

```json
{
  "id": "<uuid>",
  "warehouseId": "<uuid>",
  "status": "OPEN",
  "shipmentCount": 2,
  "createdAt": "2026-12-12T00:00:00.000Z",
  "startedAt": null,
  "completedAt": null,
  "cancelledAt": null,
  "shipments": [
    { "id": "<uuid>", "orderId": "<uuid>", "waybillNo": null, "status": "CREATED",
      "lineCount": 2, "quantity": 3, "pickedQuantity": 2, "packedQuantity": 1 }
  ],
  "items": [
    { "itemId": "<uuid>", "itemName": "Widget", "quantity": 5,
      "pickedQuantity": 3, "packedQuantity": 1 }
  ]
}
```

## Packing plan

`POST /api/v1/outbound/packing-plan` is a pure calculation: it reads no tables,
writes nothing and returns the same plan for the same request. It does not
change `contracts/`; request and response schemas live in
`src/packing-plan.ts`.

Request:

```json
{
  "cartons": [
    { "code": "SMALL", "innerLengthCm": 10, "innerWidthCm": 10,
      "innerHeightCm": 10, "maxWeightKg": 5 }
  ],
  "items": [
    { "sku": "SKU-A", "quantity": 10, "lengthCm": 2, "widthCm": 2,
      "heightCm": 2, "weightKg": 1 }
  ]
}
```

- `cartons` has 1..50 entries with unique `code`; `items` has 1..200 entries
  with unique `sku`. Codes and SKUs are trimmed. Dimensions, weights and
  quantities must be positive; `quantity` is an integer.
- Each SKU is packed alone (no mixed-SKU cartons). For every carton all six
  axis-aligned item orientations are tried; the best one yields
  `floor(cartonL / itemL) * floor(cartonW / itemW) * floor(cartonH / itemH)`
  units, and weight caps it at `floor(maxWeightKg / weightKg)`.
- The feasible carton (`unitsPerCarton >= 1`) with the smallest inner volume
  wins; equal volumes are broken by `code` in ascending lexicographic order.
- A SKU that fits no carton is listed in `unpackable`. The reason is `"weight"`
  when no carton can carry a single item's weight (checked first), otherwise
  `"size"`.

Response:

```json
{
  "assignments": [
    {
      "sku": "SKU-A",
      "cartonCode": "SMALL",
      "unitsPerCarton": 5,
      "cartons": [5, 5],
      "cartonCount": 2
    }
  ],
  "unpackable": [{ "sku": "SKU-B", "reason": "weight" }]
}
```

`cartons` lists the units in each carton (full cartons first, remainder last),
and `cartonCount` is its length, i.e. `ceil(quantity / unitsPerCarton)`.
`assignments` and `unpackable` are both sorted by `sku`. Mixed-SKU packing and
3D bin-packing optimisation are out of scope.

## Cross-dock planning

`POST /api/v1/outbound/cross-dock-plan` matches inbound arrival lines against
outbound demand without storing anything or writing audit records. Request and
response schemas live in `src/cross-dock-plan.ts`; both objects are strict and
unknown fields are rejected.

Request:

```json
{
  "inbound": [
    { "itemId": "<uuid>", "quantity": 5, "batch": "B1" }
  ],
  "outbound": [
    { "orderId": "<uuid>", "itemId": "<uuid>", "quantity": 7 }
  ]
}
```

- `inbound` and `outbound` each have 1..500 lines. `itemId`/`orderId` are
  UUIDs, `quantity` is an integer from 1 to 1000000, and optional `batch` is
  trimmed with a maximum of 64 characters.
- Outbound lines are processed greedily in input order. Each line consumes
  inbound lines of the same `itemId` in inbound input order. A non-empty
  outbound `batch` only matches inbound lines with the same batch; an empty or
  missing batch may span batches. One outbound line can be split across several
  inbound lines.
- Missing batches are represented as an empty string in all output arrays.
- `matches` follows outbound input order; splits within one outbound line stay
  in inbound input order and carry the matched inbound batch.
- `shortfalls` only lists lines with an unmet quantity greater than zero.
- `remainingInbound` aggregates leftover quantities by `itemId` and `batch`,
  drops zero quantities and is sorted by `itemId` then `batch` ascending.
- `summary` sums matched, shortfall and remaining quantities.

```json
{
  "matches": [
    { "orderId": "<uuid>", "itemId": "<uuid>", "batch": "B1", "quantity": 5 }
  ],
  "shortfalls": [
    { "orderId": "<uuid>", "itemId": "<uuid>", "batch": "", "quantity": 2 }
  ],
  "remainingInbound": [],
  "summary": { "matchedQuantity": 5, "shortfallQuantity": 2, "remainingQuantity": 0 }
}
```

Receiving stock and persisting cross-dock plans are later phases.

## Events

Consumes `shipment.delivered` and marks the matching shipment delivered. The
handler is idempotent.

## Tests

- `src/routes.test.ts` - HTTP contract with an in-memory fake port: validation,
  permissions, `404` handling and parameter forwarding.
- `src/shipment-service.integration.test.ts` - service lifecycle against
  Postgres, including rejected over-picking.
- `src/handover.test.ts` - manifest mapping, missing master data, CSV escaping
  and the empty-lines row (no database).
- `src/packing-plan.test.ts` - packing input validation, six-orientation
  rotation, weight caps, smallest-volume and tie-break selection, decimal
  rounding, unpackable reasons and SKU ordering (no database).
- `src/packing-plan.routes.test.ts` - `POST /api/v1/outbound/packing-plan`
  response, determinism, `400` validation, `401` and `403` (no database).
- `src/cross-dock-plan.test.ts` - cross-dock schema validation, exact and
  cross-batch matches, batch filtering, multi-line splits, shortfalls, remaining
  aggregation/ordering and determinism (no database).
- `src/cross-dock-plan.routes.test.ts` - `POST /api/v1/outbound/cross-dock-plan`
  response, determinism, strict `400` validation, `401` and `403` (no database).
- `src/routes.integration.test.ts` - full HTTP lifecycle against Postgres:
  lines, partial/full pick, partial/full pack, dispatch guard, post-dispatch
  line lock, handover JSON/CSV and `404` responses.
- `src/pick-wave.routes.integration.test.ts` - wave creation, aggregated pick
  list, active-occupation conflict, cancel/reuse, validation, state machine and
  permission checks against Postgres.
- Integration tests share `src/test-database.ts`: advisory-locked module
  migrations, tenant-scoped cleanup, a standard context and the Fastify app
  factory. They use a random tenant per file and are skipped when Postgres is
  unreachable.

## Non-goals

Wave planning, packing lists, returns and carrier selection belong to later
work. The packing plan endpoint only recommends same-SKU carton counts; it does
not mix SKUs, persist plans or produce labels. Cross-dock planning only
computes matches and does not receive stock or persist plans yet. Cross-module needs are reported as issues instead of touching another
module's tables.
