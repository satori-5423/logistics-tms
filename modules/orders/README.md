# Orders module

Sales order intake and lifecycle. Owns `orders.sales_order` and
`orders.sales_order_line` and publishes `order.*` events.

## Idempotent order creation

`POST /api/v1/orders` accepts an optional `Idempotency-Key` header of up to 200
characters. The key is scoped to the authenticated tenant.

- First request with a key creates the order and stores the key, the order id
  and a hash of the validated request body in `orders.idempotency`.
- Repeating the same key with the same body returns the existing order and does
  not insert another order or publish another `order.created` event.
- Reusing the key with a different body returns `409 CONFLICT`.
- Requests without the header keep the previous behavior and always create a
  new order.

The request hash is computed from the validated `CreateOrderInput`, so JSON
property order does not matter. The table primary key is `(tenant_id, key)`, so
different tenants may use the same key independently.

## Cancellation

`POST /api/v1/orders/:id/cancel` accepts an optional JSON body:

```json
{ "reason": "Customer changed mind" }
```

`reason` is limited to 500 characters. A successful cancellation keeps the
existing status rules: `ALLOCATED` orders release their stock, while `SHIPPED`
and `DELIVERED` orders return `409 CONFLICT`, and an already `CANCELLED` order
is a no-op.

Each effective cancellation writes an audit entry through `ctx.ports.audit`
with action `order.cancel`, entity `order`, the order id and the reason when
present. The `order.cancelled` event carries the same optional reason.

## CSV import

`POST /api/v1/orders/import` requires the `orders:write` permission and accepts
a JSON body with a `csv` string:

```json
{
  "csv": "customerId,warehouseId,itemId,quantity\n<uuid>,<uuid>,<uuid>,5"
}
```

Each data row becomes one order with one order line. The first non-blank row is
the header. A request may import up to 500 data rows and 2 MiB of CSV text.

Required columns (names are case-insensitive):

| Column | Meaning |
| --- | --- |
| `customerId` | Existing customer UUID |
| `warehouseId` | Existing warehouse UUID |
| `itemId` | Existing item UUID |
| `quantity` | Positive integer |

Optional columns: `batch`, `expiryDate` (YYYY-MM-DD), `requestedDate`
(YYYY-MM-DD) and `remark`. Unknown columns are ignored, duplicate known columns
are rejected.

Rows are validated independently. Every row is turned into the existing
`CreateOrderInput` schema and then goes through the same mdm checks and order
creation path as `POST /api/v1/orders`. Invalid rows or unknown master data do
not block other rows.

The response is `200` even when some rows fail:

```json
{
  "total": 2,
  "imported": 1,
  "failed": 1,
  "rows": [
    { "row": 2, "status": "imported", "orderId": "<uuid>", "reference": "ORD-2026-000001" },
    {
      "row": 3,
      "status": "failed",
      "error": {
        "code": "VALIDATION_FAILED",
        "message": "lines.0.quantity: Required",
        "details": [{ "path": "lines.0.quantity", "message": "Required" }]
      }
    }
  ]
}
```

`row` is the physical line number in the CSV, so it matches the spreadsheet.
Quoted fields, escaped quotes, commas and newlines inside quoted fields, CRLF
and a UTF-8 BOM are supported without an extra CSV dependency.

Request-level problems return `400 VALIDATION_FAILED`: oversized CSV, too many
rows, missing or duplicate header columns, malformed quoting, or an empty file.
