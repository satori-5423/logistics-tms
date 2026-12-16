# Orders module

Sales order intake and lifecycle. Owns `orders.sales_order` and
`orders.sales_order_line` and publishes `order.*` events.

## API integration access

Order creation and queries authorize by permissions rather than internal staff
roles. A platform API key with role `integration` receives `orders:read` and
`orders:write`, enough to use the JSON order API from an external ERP or
integration service:

- `POST /api/v1/orders` requires `orders:write`.
- `GET /api/v1/orders` and `GET /api/v1/orders/:id` require `orders:read`.
  Bound customer portal accounts keep their customer-scoped behavior on these
  read routes and on `/api/v1/customer/orders`.

Authenticate every request with the API key token as a bearer token. API keys
are created by a `platform:admin` account:

```sh
curl -X POST "$BASE_URL/api/v1/platform/api-keys" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"erp-order-intake","roles":["integration"]}'
```

Use the `token` returned by that response for order intake:

```sh
curl -X POST "$BASE_URL/api/v1/orders" \
  -H "Authorization: Bearer $INTEGRATION_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: erp-order-2026-000123" \
  -d '{
    "customerId": "<customer-uuid>",
    "warehouseId": "<warehouse-uuid>",
    "lines": [{ "itemId": "<item-uuid>", "quantity": 5 }]
  }'
```

A principal without `orders:write` receives `403 FORBIDDEN` from
`POST /api/v1/orders`.

## Idempotent order creation

`POST /api/v1/orders` accepts an optional `Idempotency-Key` header of up to 200
characters. The key is scoped to the authenticated tenant. Send the same header
and the same body when retrying an intake request:

```sh
curl -X POST "$BASE_URL/api/v1/orders" \
  -H "Authorization: Bearer $INTEGRATION_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: erp-order-2026-000123" \
  -d '{
    "customerId": "<customer-uuid>",
    "warehouseId": "<warehouse-uuid>",
    "lines": [{ "itemId": "<item-uuid>", "quantity": 5 }]
  }'
```

- First request with a key creates the order and stores the key, the order id
  and a hash of the validated request body in `orders.idempotency`. It responds
  with `201` and the created order.
- Repeating the same key with the same body returns `201` and the existing
  order. It does not insert another order or publish another `order.created`
  event.
- Reusing the key with a different body returns `409 CONFLICT` with
  `{ "error": { "code": "CONFLICT", "message": "idempotency key was already used with a different request" } }`
  and does not create an order.
- An `Idempotency-Key` longer than 200 characters returns `400 VALIDATION_FAILED`
  with the message `Idempotency-Key must be at most 200 characters`.
- An invalid request body returns `400 VALIDATION_FAILED` with validation
  details, and does not create an order or consume the idempotency key.
- Requests without the header keep the previous behavior and always create a
  new order.

Read back an order with:

```sh
curl "$BASE_URL/api/v1/orders/$ORDER_ID" \
  -H "Authorization: Bearer $INTEGRATION_TOKEN"
```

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

## Split and merge

Both operations only accept `CREATED` orders and keep the existing order lines
as the source of truth. No master data lookups are needed because line item
names are already snapshotted.

### Split

`POST /api/v1/orders/:id/split` moves selected quantities to a new `CREATED`
order:

```json
{ "lines": [{ "lineId": "<uuid>", "quantity": 2 }] }
```

Each line id must belong to the source order, line ids must be unique, and the
requested quantity must not exceed the current line quantity. The source order
keeps the remaining quantities; a fully moved line is removed. At least one
line must remain on the source order. The response is
`{ "sourceOrder": ..., "newOrder": ... }`.

### Merge

`POST /api/v1/orders/merge` combines at least two `CREATED` orders:

```json
{ "orderIds": ["<uuid>", "<uuid>"] }
```

All source orders must belong to the same customer and warehouse. The new
`CREATED` order aggregates lines with the same item, batch and expiry date.
Its requested date is the earliest non-null source date, and its remark is
copied only when all source remarks are identical. Source orders become
`CANCELLED`. The response is
`{ "order": ..., "cancelledOrderIds": [...] }`.

Split writes an `order.split` audit entry and publishes `order.created` for the
new order. Merge writes an `order.merge` audit entry, publishes `order.created`
for the new order and `order.cancelled` for every source order.

## Search

`GET /api/v1/orders` accepts an optional `q` query parameter of up to 100
characters. An empty string is treated as no search. Matching is
case-insensitive and stays inside the authenticated tenant.

`q` matches the order reference, or the code/name of the order's customer
through the mdm port. It composes with the existing `status`, `customerId` and
pagination parameters. Results keep the existing `created_at desc` ordering.

## Priority and batch allocation

Orders carry a priority from `0` to `100` (default `0`). It is returned on every
order response.

- `PATCH /api/v1/orders/:id/priority` with `{ "priority": 80 }` can only change
  a `CREATED` order. It writes an order revision and returns the updated order.
- `POST /api/v1/orders/allocate-batch` takes an optional `{ "limit": 50 }` and
  walks `CREATED` orders ordered by priority descending, requested date
  ascending (nulls last), creation time ascending and id ascending.
  Each order goes through the same stock availability and allocation path as
  `POST /api/v1/orders/:id/allocate`. Insufficient stock skips that order and
  leaves earlier successful allocations in place.
- `POST /api/v1/orders/:id/ship` creates (or reuses) the waybill for an
  allocated order and advances the order lifecycle. It loads the distinct
  `itemId`s from the order lines through `mdm.getItem` and passes
  `dangerousGoods: true` to `transport.createWaybill` when any item is marked
  dangerous; ordinary orders and items missing from master data are treated as
  `dangerousGoods: false`.

The batch response is `{ "allocated": [...orders], "skipped": [{ "id",
"reference", "reason" }] }`.

## Cross-dock direct ship

`POST /api/v1/orders/:id/cross-dock` requires `orders:write` and ships a
`CREATED` order directly from received stock without putting it away. The
strict request body is:

```json
{
  "lines": [
    { "itemId": "<item-uuid>", "quantity": 2, "batch": "B1", "expiryDate": "2026-06-30" }
  ]
}
```

`lines` has 1 to 500 entries with a positive integer `quantity`, optional
trimmed `batch` (max 64 characters) and optional `expiryDate` (`YYYY-MM-DD`).
Unknown body fields are rejected with `400 VALIDATION_FAILED`. Arrival lines
with the same `itemId` and normalized `batch` (empty when omitted) are merged by
summing quantities; conflicting `expiryDate` values on merged lines are
rejected. Duplicate submission after a successful cross-dock returns
`409 CONFLICT`.

All validation happens before any stock or shipment side effect:

- Unknown, cross-tenant or malformed order ids return `404 NOT_FOUND`; the
  order must be `CREATED`, otherwise `409 CONFLICT`.
- Every arrival `itemId` must exist in mdm, otherwise `404 NOT_FOUND` with
  `item not found: <itemId>`.
- Arrival lines and order lines are each summed by `itemId` plus `batch` and
  must match exactly (both required and provided quantities). A mismatch
  returns `422 UNPROCESSABLE` with `{ "required": [...], "provided": [...] }`
  details and writes no stock, shipment, waybill, event, audit or revision.
- Warehouse, customer and carrier lookups keep the same error semantics as
  `POST /api/v1/orders/:id/ship`; dangerous goods is derived from the order
  items through `mdm.getItem`.

After validation succeeds, the route calls ports in this order:

1. `stock.receiveStock` for each merged arrival line at the order warehouse;
2. `stock.allocate` for the order lines;
3. `outbound.createShipment`;
4. `transport.createWaybill` (including the dangerous goods flag);
5. `outbound.markDispatched`;
6. `stock.commit`;
7. update the order to `SHIPPED` with the waybill number, publish
   `order.shipped`, write an order revision and return the hydrated order.

On a failure after allocation starts, the route best-effort calls
`stock.release` for the order and rethrows the original error. A successful
cross-dock writes an `order.cross_dock` audit entry with `{ orderId, waybillNo }`.
Because received stock is allocated and committed in the same request, the
warehouse net on-hand change is zero.

```sh
curl -X POST "$BASE_URL/api/v1/orders/$ORDER_ID/cross-dock" \
  -H "Authorization: Bearer $STAFF_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"lines":[{"itemId":"<item-uuid>","quantity":2,"batch":"B1"}]}'
```

## Multi-warehouse sourcing

Staff with `orders:read`, and bound customer accounts, can ask which active
warehouses can fill a set of lines:

- `POST /api/v1/orders/source`
- `POST /api/v1/customer/orders/source`

Both take `{ "lines": [{ "itemId", "quantity", "batch?", "expiryDate?" }] }`
with 1 to 500 lines. Lines with the same `itemId` and `batch` are summed before
the stock check, so duplicate rows cannot each claim the full available stock.

The staff endpoint `POST /api/v1/orders/source` requires `orders:read` and
returns the full stock check:
`{ "items": [{ "warehouse", "available", "shortages" }] }`, where `warehouse`
is the active warehouse record and `shortages` is the stock port result.

The customer endpoint `POST /api/v1/customer/orders/source` requires a bound
customer account and hides tenant-wide stock levels. Each suggestion returns
only `{ "warehouse", "available" }`: the warehouse public record and whether
that warehouse can fully cover the requested lines. Raw per-warehouse stock
quantities and exact shortage details are not included.

Items are sorted with fully available warehouses first, then by the total
shortage quantity ascending, then by warehouse name. Customer suggestions use
the same internal ranking but do not expose the shortage quantities. Inactive
warehouses are excluded. If the mdm port does not expose `listWarehouses`, the
endpoint returns `422 UNPROCESSABLE`.

## Backorders

`orders.backorder` persists shortage tasks generated from an order's lines and
the stock availability port. Each backorder exposes `id`, `orderId`, `itemId`,
`itemName`, `requested`, `available`, `shortfall`, `status`, `createdAt` and
`updatedAt`, where `status` is `OPEN`, `CANCELLED` or `FULFILLED`. The schema
requires `requested > 0`, `available >= 0` and `shortfall > 0`. A partial unique
index allows only one `OPEN` row per `(tenant_id, order_id, item_id)` while
keeping `CANCELLED` and `FULFILLED` history.

- `POST /api/v1/orders/:id/backorder` requires `orders:write`. Unknown,
  cross-tenant or malformed order ids return `404 NOT_FOUND`. The order must be
  in `CREATED` status, otherwise the endpoint returns `409 CONFLICT`. Order
  lines are aggregated by `itemId` (summing quantities across duplicate lines)
  and checked with `stock.checkAvailability` against the order warehouse. If
  there is no shortage, it returns `409 CONFLICT` with `no backorder shortage`.
  Otherwise, in one transaction, the order's `OPEN` rows are refreshed to match
  the current shortages: an existing `OPEN` row for the same item updates
  `requested`, `available` and `shortfall` while keeping its `id`, new shortage
  items insert new rows, and stale `OPEN` rows are removed. `itemName` comes
  from the order line snapshot, falling back to the `itemId`. The response is
  `200 { "items": [...] }` sorted by `itemName` then `id`. It writes an
  `order.backorder.create` audit entry with `{ orderId, itemCount,
  shortfallTotal }`.
- `GET /api/v1/orders/:id/backorders` follows the order visibility rules of
  `GET /api/v1/orders/:id` (staff need `orders:read`; bound customers only see
  their own orders). It accepts an optional `status` query filter (`OPEN`,
  `CANCELLED` or `FULFILLED`) and returns `{ "items": [...] }` sorted by
  `itemName` then `id`. Unknown, cross-tenant or invisible orders return
  `404 NOT_FOUND`; invalid status values return `400 VALIDATION_FAILED`.
- `POST /api/v1/orders/:id/backorders/:backorderId/cancel` requires
  `orders:write`. Malformed, unknown or cross-tenant order/backorder ids return
  `404 NOT_FOUND`. Only `OPEN` backorders can be cancelled; cancelling a
  `CANCELLED` or `FULFILLED` backorder returns `409 CONFLICT`. A successful
  cancel sets the status to `CANCELLED`, updates `updated_at`, writes an
  `order.backorder.cancel` audit entry and returns the updated backorder.

### Automatic fulfilment

The `stock.received` event handler in the orders module fulfils waiting
backorders when inbound stock arrives. It selects up to 100 orders in the event
tenant where the order warehouse matches `payload.warehouseId`, the order is
still `CREATED`, and the order has an `OPEN` backorder for `payload.itemId`.
Candidates are ordered by `priority desc`, `requested_date asc nulls last`,
`created_at asc` and `id asc`.

Each candidate goes through the normal order allocation path
(`allocateCreatedOrder`). If stock is still insufficient (`UNPROCESSABLE`), that
order stays `CREATED` with its `OPEN` backorders and the handler continues to
the next candidate; each successful allocation consumes stock, so later orders
see the remaining quantity. When allocation succeeds, every `OPEN` backorder
for that order is updated to `FULFILLED` with a new `updated_at`; existing
`CANCELLED` rows are unchanged. Unexpected allocation errors propagate so the
worker can retry the event.

## Customer self-service

Customer portal accounts (`roles` containing `customer` and a bound
`customerId`) can create and read their own orders:

- `POST /api/v1/customer/orders` accepts the same order fields as
  `POST /api/v1/orders` except `customerId`; the server always forces the
  caller's customer, and any client-supplied `customerId` is ignored.
- `GET /api/v1/customer/orders` lists only the caller's orders with the same
  pagination, status and search parameters as the staff order list.
- `GET /api/v1/customer/orders/:id` returns one of the caller's orders and
  returns `404` for another customer's order.

### Drafts and approval

- `POST /api/v1/customer/orders/drafts` creates a `DRAFT` order. The body has
  `warehouseId`, optional `requestedDate`/`remark` and `lines`; the server
  validates the customer, warehouse and items, but does not check stock or
  publish `order.created`.
- `PATCH /api/v1/customer/orders/:id/draft` edits the caller's `DRAFT` order.
  It can replace the warehouse, requested date, remark and the whole line set.
  Any supplied lines replace the existing lines. No events are published.
- `POST /api/v1/customer/orders/:id/submit` has three outcomes:
  - no usable credit limit (`getCustomerCredit` missing, null or `limit <= 0`),
    a missing outstanding port, or no same-currency outstanding rows moves the
    order to `PENDING_APPROVAL`, preserving the original approval behavior;
  - a positive limit with a same-currency outstanding balance below it moves
    the order to `CREATED`, publishes `order.created` and writes a revision;
  - a same-currency outstanding balance at or above the limit moves the order
    to `PENDING_APPROVAL` and writes an `order.submit` audit entry with
    `credit_limit_exceeded` and the limit, outstanding amount and currency.

  Submitting an already pending or non-draft order returns `409 CONFLICT`.

Staff with `orders:write` can decide pending orders:

- `POST /api/v1/orders/:id/approve` moves `PENDING_APPROVAL` to `CREATED`,
  publishes `order.created` with the current line count and writes an order
  revision.
- `POST /api/v1/orders/:id/reject` takes an optional `reason`, moves the order
  back to `DRAFT`, stores the reason in `approval_note` and publishes no event.

`DRAFT` and `PENDING_APPROVAL` orders cannot be allocated or shipped. Unbound
customer accounts and non-customer roles receive `403 FORBIDDEN`.

## Revisions

Every successful order status or line change writes a row to
`orders.order_revision`: allocate, ship, delivery, cancel, the source order of
a split, and every source order of a merge. Revisions are numbered per order
starting at 1 and store a JSON snapshot of the changed order header and its
lines, the actor user id and the creation time. Delivery-driven revisions have
no actor user id.

`GET /api/v1/orders/:id/revisions` returns revisions newest first. Both that
list and `GET /api/v1/orders/:id/revisions/:revision` use the same access rules
as `GET /api/v1/orders/:id`, including customer scoping for portal users.

The snapshot is the order DTO shape without customer/warehouse display names:
`id`, `reference`, `customerId`, `warehouseId`, `status`, `priority`,
`requestedDate`, `remark`, `approvalNote`, `waybillNo`, `lineCount`, `lines`,
`createdAt` and `updatedAt`.

`GET /api/v1/orders/:id/timeline` returns the order history in chronological
order using the same access rules as `GET /api/v1/orders/:id` (including
customer scoping):

- the first item is always the creation node:
  `{ type: "CREATED", revision: null, createdAt, actorUserId: null, status: "CREATED", lineCount, waybillNo: null }`;
- each revision follows as
  `{ type: "REVISION", revision, createdAt, actorUserId, status, lineCount, waybillNo }`.

An order without revisions still returns the creation node. Unknown or
other-tenant orders return `404 NOT_FOUND`.

## Order templates

Order templates store a reusable `CreateOrderInput` payload, a cadence and the
next run date. The background scheduler is intentionally out of scope.

- `GET /api/v1/order-templates` lists tenant templates.
- `POST /api/v1/order-templates` creates one. The payload is validated with the
  same `CreateOrderInputSchema` as `POST /api/v1/orders`.
- `PATCH /api/v1/order-templates/:id` updates name, cadence, next run date,
  payload or active flag.
- `DELETE /api/v1/order-templates/:id` removes a template.
- `GET /api/v1/order-templates/due?asOf=YYYY-MM-DD` returns active templates
  with `next_run_on <= asOf`; `asOf` defaults to today.
- `POST /api/v1/order-templates/:id/instantiate` creates an order through the
  existing order creation path and advances `next_run_on` by one cadence
  (`DAILY`, `WEEKLY` or `MONTHLY`, clamping month ends).

Template names are unique per tenant. Creating, updating, deleting and
instantiating write audit entries with action `order_template.*`. If order
creation fails, `next_run_on` is not advanced. Inactive templates cannot be
instantiated.

## Attachments

Orders can link files uploaded through the existing `POST /api/v1/files`
endpoint. This module stores only the returned `fileId`; file bytes remain in
the platform file service.

- `GET /api/v1/orders/:id/attachments` returns `{ items }`.
- `POST /api/v1/orders/:id/attachments` takes `{ fileId, kind? }`. `kind` is
  `CONTRACT`, `PACKING_LIST` or `OTHER` (default `OTHER`). The order and file
  must both belong to the caller's tenant, and the same file can be attached to
  an order only once.
- `DELETE /api/v1/orders/:id/attachments/:attachmentId` removes the link but
  does not delete the underlying file.

All three routes use `orders:read` / `orders:write`. Create and delete write
`order_attachment.create` / `order_attachment.delete` audit entries. Download
the file through `GET /api/v1/files/:id`.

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

Optional columns: `reference`, `batch`, `expiryDate` (YYYY-MM-DD),
`requestedDate` (YYYY-MM-DD) and `remark`. An explicit `reference` must be
unique within the CSV and within the tenant; otherwise the row is invalid.
Unknown columns are ignored, duplicate known columns are rejected.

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

### Validation report

`POST /api/v1/orders/import?dryRun=true` or
`POST /api/v1/orders/import/validate` runs the same parsing, schema, mdm and
duplicate-reference checks without writing orders, events or audits. It returns:

```json
{
  "total": 3,
  "valid": 2,
  "invalid": 1,
  "rows": [
    { "line": 2, "status": "VALID", "errors": [], "reference": "NEW-1" },
    { "line": 3, "status": "INVALID", "errors": ["lines.0.quantity: Required"] },
    { "line": 4, "status": "VALID", "errors": [], "reference": "NEW-2" }
  ]
}
```

`line` is the physical CSV line. Error strings are stable English messages;
schema rows include the field path. Real imports use the same validation pass
before inserting rows.

Request-level problems return `400 VALIDATION_FAILED`: oversized CSV, too many
rows, missing or duplicate header columns, malformed quoting, or an empty file.
