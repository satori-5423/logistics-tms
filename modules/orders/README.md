# Orders module

Sales order intake and lifecycle. Owns `orders.sales_order` and
`orders.sales_order_line` and publishes `order.*` events.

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
