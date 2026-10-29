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
| `GET /api/v1/shipments/:id/handover` | `warehouse:read` | Driver handover manifest as JSON. |
| `GET /api/v1/shipments/:id/handover.csv` | `warehouse:read` | The same manifest as UTF-8 CSV (`text/csv`). |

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
- `src/routes.integration.test.ts` - full HTTP lifecycle against Postgres:
  lines, partial/full pick, partial/full pack, dispatch guard, post-dispatch
  line lock, handover JSON/CSV and `404` responses. The integration tests apply
  the module migrations, use a random tenant and clean up afterwards; they are
  skipped when `DATABASE_URL` is unset.

## Non-goals

Wave planning, packing lists, returns and carrier selection belong to later
work. Cross-module needs are reported as issues instead of touching another
module's tables.
