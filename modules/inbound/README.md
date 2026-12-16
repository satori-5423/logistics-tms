# Inbound module

Stock on hand, allocation to orders, and release. This module provides `StockPort`
(`contracts/src/ports.ts`) and owns the `inbound` Postgres schema.
`StockService` also implements the optional `hasCustomerReferences(tenantId,
customerId)` check, returning whether `inbound.dock_appointment` or
`inbound.return_receipt` references that customer in the caller tenant.

## Domain events

Every path that increases stock publishes `stock.received` through the injected
`EventBus` in the same transaction/database handle as the stock write:

- direct stock receipt (`StockPort.receiveStock`, `POST /api/v1/stock/receive`
  and `POST /api/v1/inbound/receive-by-sku`);
- ASN receiving (`POST /api/v1/inbound/asns/:id/receive`, one event per line);
- return disposition to `GOOD` stock (`POST /api/v1/inbound/returns/:id/dispose`,
  `SCRAP`/`REPAIR` publish nothing);
- transfer receive (`POST /api/v1/inbound/transfers/:id/receive`; dispatch only
  consumes source stock and publishes nothing);
- kit assembly output and kit disassembly components
  (`POST /api/v1/inbound/kits/:id/assemble` and `/disassemble`).

Payload shape (`EventPayloads["stock.received"]`):

`{ warehouseId, itemId, quantity, batch?, expiryDate? }`

`quantity` is the positive received quantity. `batch` is included only when a
non-empty batch was received, and `expiryDate` only when an expiry date was
supplied. The event name is `stock.received`, and `tenantId` is the receiving
tenant. The `events` argument is optional in module services so existing unit
tests and fake contexts without an event bus keep working and simply publish
nothing.

## Receiving by SKU

`POST /api/v1/inbound/receive-by-sku` (`warehouse:write`) accepts
`{ warehouseId, sku, quantity, batch?, expiryDate? }` for scanner-driven
receiving:

1. The warehouse is resolved for the caller's tenant; an unknown warehouse is
   `404`.
2. `sku` is trimmed and resolved through `MdmPort.getItemBySku`. An unknown SKU
   for that tenant is `404`, so a SKU from another tenant is never visible.
3. `quantity` must be a positive integer, otherwise `400`.
4. The item id is passed to the same `StockPort.receiveStock` path used by
   `POST /api/v1/stock/receive`, so batching, expiry and the stock upsert are not
   duplicated here.

## Allocation policy

`allocate` serves each order line from lots in `inbound.stock`:

1. If the line names a `batch`, only that batch is considered. A line without a
   batch may use any batch of the item.
2. Lots are ordered by the configured strategy:
   - `FEFO` (default): earliest expiry first, lots without an expiry date last.
   - `FIFO`: earliest receipt (`created_at`) first.
   - `LIFO`: latest receipt first.
3. Ties are broken by lot id, so the order is fully deterministic.
4. Only `qty_on_hand - qty_allocated - active holds` is allocatable; frozen
   quantity is skipped (see stock holds below).

The strategy is stored in `inbound.allocation_policy`. A row with a
`warehouse_id` overrides the tenant default (a row with `warehouse_id = null`);
without either row the strategy is `FEFO`. The configuration routes are:

- `GET /api/v1/inbound/allocation-policy?warehouseId=` (`warehouse:read`) -
  returns the effective policy and its source (`WAREHOUSE`, `TENANT` or
  `DEFAULT`).
- `PUT /api/v1/inbound/allocation-policy` (`warehouse:write`) - body
  `{ warehouseId?, strategy }`; omit or null `warehouseId` to set the tenant
  default. The warehouse must exist for the caller's tenant.

The pure selection logic lives in `src/allocation-policy.ts`
(`compareLotsForStrategy`, `planAllocation`) and is unit tested without a
database.

## Concurrency

Allocation runs in a single transaction. `allocate` first releases the order's
existing allocations and then locks every candidate lot with
`select ... order by id for update`. Every transaction locks candidate lots in
the same id order, so concurrent allocations for the same item cannot oversell
and do not deadlock on each other. The database additionally enforces
`qty_allocated <= qty_on_hand` (`db/migrations/0002_allocation_guard.sql`).
`release` also updates stock rows in stock id order.

If the locked lots cannot cover a line, the transaction rolls back and the port
throws `UNPROCESSABLE` with the missing quantity; no partial allocation survives.

## Allocation expiry

`inbound.allocation` rows carry `expires_at`. New allocations receive
`now() + ALLOCATION_TTL_MINUTES` (default `30`, override with the
`ALLOCATION_TTL_MINUTES` environment variable). There is no background worker.

`POST /api/v1/inbound/allocations/release-expired` (`warehouse:write`) releases
every allocation of the tenant whose `expires_at <= now()`. It locks the rows,
decrements the matching `qty_allocated`, deletes the allocations and returns
`{ lines, quantity }` in one transaction. Calling it again returns
`{ lines: 0, quantity: 0 }`, so an external scheduler can call it repeatedly.

## Stock holds

`inbound.stock_hold` freezes part of a lot's available quantity (quality
inspection, dispute, and so on) without removing it from stock. The routes are:

- `GET /api/v1/inbound/stock-holds?warehouseId=&status=` (`warehouse:read`)
- `POST /api/v1/inbound/stock/:stockId/holds` (`warehouse:write`) - body
  `{ quantity, reason }`
- `POST /api/v1/inbound/stock-holds/:id/release` (`warehouse:write`)

Availability everywhere is `qty_on_hand - qty_allocated - sum(active holds)`.
That formula drives the stock list's `qtyAvailable`, availability checks and
allocation, replenishment suggestions and the stock aging report. A hold cannot
exceed the lot's current available quantity (`422` otherwise). The stock row is
locked while a hold is created, so concurrent holds and allocations cannot
over-freeze or allocate frozen quantity. Releasing a hold is idempotent and
restores availability. All queries are tenant scoped.

## Stock adjustments

`inbound.stock_adjustment` records manual corrections with a request and a
decision. The routes are:

- `GET /api/v1/inbound/stock-adjustments?status=&warehouseId=` (`warehouse:read`)
- `POST /api/v1/inbound/stock-adjustments` (`warehouse:write`) - body
  `{ stockId, delta, reason }`, creates a `PENDING` adjustment with the caller
  as `requestedBy`
- `POST /api/v1/inbound/stock-adjustments/:id/approve` (`warehouse:write`)
- `POST /api/v1/inbound/stock-adjustments/:id/reject` (`warehouse:write`)

Only `PENDING` adjustments can be decided; a second decision returns `409`.
Approval applies `delta` to `qty_on_hand` and marks the adjustment `APPROVED` in
the same transaction. A negative delta is rejected with `422` when it would make
availability negative, i.e. when it would leave `qty_allocated + active holds`
uncovered. Rejection only marks the adjustment `REJECTED`; stock is unchanged.
The deciding user is stored in `decidedBy` and all writes emit an audit record.

## Returns

`inbound.return_receipt` and `inbound.return_line` record customer returns. The
routes are:

- `GET /api/v1/inbound/returns?status=&warehouseId=` (`warehouse:read`)
- `POST /api/v1/inbound/returns` (`warehouse:write`) - body
  `{ returnNo, warehouseId, customerId?, originalOrderNo?, lines: [{ itemId, quantity, batch?, expiryDate? }] }`
- `GET /api/v1/inbound/returns/:id` (`warehouse:read`)
- `POST /api/v1/inbound/returns/:id/dispose` (`warehouse:write`) - body
  `{ lines: [{ lineId, disposition }] }`

A receipt starts in `RECEIVED`; `returnNo` is unique per tenant. The warehouse,
customer and every item are validated through `MdmPort`. Disposing requires
exactly one disposition (`GOOD`, `SCRAP` or `REPAIR`) for every line and only
works while the receipt is `RECEIVED`; it then moves to `DISPOSED`. `GOOD` lines
are written back to stock through `StockPort.receiveStock` with their batch and
expiry, while `SCRAP` and `REPAIR` only record the disposition. All queries are
tenant scoped and creation/disposal write an audit record.

Stock writes use the same transaction client as the receipt and line updates
(shared `receiveStockIn` helper), so a failed disposal rolls back both the
`GOOD` restocks and the `DISPOSED` status.

## Kits (assembly and disassembly)

`inbound.kit` defines one kit per tenant and kit item; `inbound.kit_component`
lists the component item and its quantity (`> 0`). The routes are:

- `GET /api/v1/inbound/kits` (`warehouse:read`)
- `POST /api/v1/inbound/kits` (`warehouse:write`) - body
  `{ kitItemId, components: [{ itemId, quantity }] }`
- `PATCH /api/v1/inbound/kits/:id` (`warehouse:write`) - replaces the component
  list
- `POST /api/v1/inbound/kits/:id/assemble` (`warehouse:write`) - body
  `{ warehouseId, quantity }`
- `POST /api/v1/inbound/kits/:id/disassemble` (`warehouse:write`) - same body

Assembly runs in one transaction: the kit row is locked, every component is
consumed across lots following the configured allocation strategy while
respecting allocations and active holds, then the kit item is received into
stock. Disassembly consumes the kit item and receives each component back. If
any component (or the kit item) is short, the whole operation returns `422` and
no stock changes. Repeated assemble/disassemble calls are ordinary operations,
not idempotent retries.

Components are returned to the empty-batch lot during disassembly because the
original component batches cannot be reconstructed.

## Item zones and putaway suggestions

`inbound.item_zone_rule` stores one recommended zone per item. The routes are:

- `GET /api/v1/inbound/item-zones?itemId=` (`warehouse:read`)
- `PUT /api/v1/inbound/item-zones` (`warehouse:write`) - body
  `{ itemId, zone }` (upsert)
- `DELETE /api/v1/inbound/item-zones?itemId=` (`warehouse:write`)
- `GET /api/v1/inbound/putaway/suggestions?warehouseId=&itemId=&quantity=`
  (`warehouse:read`)

Suggestions only include active locations in the warehouse whose remaining
capacity can hold `quantity` (locations without a capacity are unlimited).
They are ordered by: item zone match, finite capacity before unlimited, larger
remaining capacity, then code. `currentUnits` is the sum of `qty_on_hand` for
stock assigned to the location, and `remainingCapacity` is `capacity -
currentUnits` (null for unlimited). `score` is `1,000,000` for a zone match plus
the remaining capacity capped at `999,000` (unlimited contributes 0), so it
mirrors the ordering. Without an item rule all locations have `zoneMatch: false`.

## Warehouse capacity

`GET /api/v1/inbound/warehouse-capacity?warehouseId=&zone=` (`warehouse:read`)
reports location capacity vs on-hand stock:

- items: one row per location (`locationId`, warehouse, code, name, zone,
  active, capacity, usedUnits, remaining, utilization). `usedUnits` is
  `SUM(stock.qty_on_hand)` for that location (joined once, no duplication);
  `remaining` is null when capacity is null, otherwise `capacity - usedUnits`
  and can be negative. `utilization` is `usedUnits / capacity` rounded to 4
  decimals, and null when capacity is null or zero.
- totals: sum of non-null capacity, used units, `capacity - used`, utilization
  over the known capacity, and `unassignedUnits` (stock in the selected
  warehouses with `location_id = null`). The zone filter applies to locations
  only, so unassigned stock is not zone-filtered.
- `warehouseId` is optional and validated through `MdmPort` (unknown = 404);
  `zone` is an optional exact trimmed match. Items are ordered by warehouse and
  code; an empty scope returns empty items and zero totals.

## Stock cost and valuation

`inbound.stock_cost` stores one unit cost per stock row in minor currency units
(`unit_cost >= 0`, maximum `2147483647`; three-letter uppercase
`currency`). The row is keyed by `stock_id` and removed with the stock cascade.

- `PUT /api/v1/inbound/stock/:stockId/cost` (`warehouse:write`) - body
  `{ unitCost, currency }`. `currency` is trimmed and uppercased before the
  uppercase three-letter check. Unknown, malformed or foreign-tenant stock ids
  return `404`. The cost is upserted per stock row, audited as
  `stock_cost.set` with `{ stockId, unitCost, currency }`, and returned as
  `{ stockId, warehouseId, itemId, unitCost, currency, updatedAt }`.
- `GET /api/v1/inbound/stock-valuation?warehouseId=&itemId=`
  (`warehouse:read`) - joins `inbound.stock` with its tenant cost row and
  returns `{ items, totals, unvalued }`:
  - each item has `stockId`, `warehouseId`, `itemId`, `batch`, `qtyOnHand`,
    `qtyAllocated`, `unitCost`, `currency` and `value =
    qtyOnHand * unitCost` (null when the stock has no cost), ordered by
    warehouse, item, batch then stock id;
  - `totals` sums valued items per currency, ordered by currency code;
  - `unvalued` counts stock rows without a cost and sums their on-hand
    quantity; zero-quantity valued rows still contribute their currency with
    value `0`;
  - optional `warehouseId` is validated through `MdmPort` (unknown = `404`),
    `itemId` filters directly; an empty scope returns empty arrays and zero
    unvalued counters.

## Warehouse flow and dwell

`GET /api/v1/inbound/warehouse-flow?from=&to=&warehouseId=` (`warehouse:read`,
`from`/`to` required dates) reports:

- `rows`: `inbound.batch_movement` grouped by `warehouse_id` and
  `occurred_at::date` inside the inclusive window. Positive quantities are
  `inboundQuantity`, negative quantities contribute their absolute value to
  `outboundQuantity`, and `netQuantity` is inbound minus outbound. Rows are
  ordered by date then warehouse.
- `dwell`: current `inbound.stock` per warehouse, where `units` is the total
  `qty_on_hand` and `averageDays` is the `qty_on_hand`-weighted average of
  `now()::date - created_at::date` (rounded to 2 decimals).

The warehouse filter applies to both sections; all queries are tenant scoped
and read-only.

## ABC classification

`GET /api/v1/inbound/item-abc?warehouseId=&days=90` (`warehouse:read`) classifies
items by outbound quantity from `inbound.batch_movement`:

- only negative movements (allocation commit, transfer out, kit consumption,
  negative adjustments/cycle counts, etc.) inside the rolling `days` window
  count; positive receipts are ignored;
- items are sorted by quantity descending (item id breaks ties) and the total is
  accumulated: items starting below 80% cumulative are `A`, below 95% are `B`,
  the rest are `C`;
- zero-outbound items are omitted. `share` is the item percentage of the total,
  rounded to 2 decimals. `days` defaults to 90 and must be 1..365; the warehouse
  filter is optional and all queries are tenant scoped.

## Transfers

`inbound.transfer` and `inbound.transfer_line` move stock between warehouses in
one tenant. A transfer starts in `DRAFT`; the routes are:

- `GET/POST /api/v1/inbound/transfers` (`warehouse:read`/`warehouse:write`)
- `GET /api/v1/inbound/transfers/:id` (`warehouse:read`)
- `POST /api/v1/inbound/transfers/:id/dispatch` (`warehouse:write`)
- `POST /api/v1/inbound/transfers/:id/receive` (`warehouse:write`)
- `PATCH /api/v1/inbound/transfers/:id/cancel` (`warehouse:write`)

The create body is
`{ reference, fromWarehouseId, toWarehouseId, lines: [{ itemId, quantity, batch?, expiryDate? }] }`;
`reference` is unique per tenant and source/destination must differ. Dispatch
consumes source stock in one transaction using the warehouse allocation strategy
and the line's batch when set, writing `TRANSFER_OUT` batch movements. Receive
recreates the destination lots from those dispatched batches, applying the line
expiry, and writes `TRANSFER_IN` movements. Only `DRAFT` transfers can be
cancelled; cancelled and received transfers reject further dispatch/receive.
All operations are tenant scoped and audited.

## Locations and putaway

`inbound.location` stores warehouse locations (`code` unique per warehouse,
`name`, `zone`, optional `capacity`, `active`) and `inbound.stock.location_id`
points a stock lot at one location. The routes are:

- `GET /api/v1/inbound/locations?warehouseId=` (`warehouse:read`)
- `POST /api/v1/inbound/locations` (`warehouse:write`) - body
  `{ warehouseId, code, name }`
- `PATCH /api/v1/inbound/locations/:id` (`warehouse:write`) - update
  `code`/`name`/`active`; `active: false` archives the location
- `POST /api/v1/inbound/stock/:stockId/location` (`warehouse:write`) - body
  `{ locationId }` or `{ locationId: null }` to put away or clear
- `GET /api/v1/stock?locationId=` (`warehouse:read`) - location filter in
  addition to `warehouseId`

Assignments validate the stock and location belong to the same tenant and
warehouse, and refuse archived locations (`422`). Location CRUD and assignment
write audit records. Archived locations remain listed but cannot receive stock.
Stock responses include `locationId` (null when unassigned) and support the
`locationId` filter on `GET /api/v1/stock`.

## Cycle counts

`inbound.cycle_count` and `inbound.cycle_count_line` implement warehouse cycle
counting. Creating a count snapshots every matching stock row in the warehouse
(`itemIds` optional) into `DRAFT` with `expected_qty = qty_on_hand`. The routes
are:

- `GET /api/v1/inbound/cycle-counts?warehouseId=&status=` (`warehouse:read`)
- `POST /api/v1/inbound/cycle-counts` (`warehouse:write`) - body
  `{ warehouseId, itemIds? }`
- `GET /api/v1/inbound/cycle-counts/:id` (`warehouse:read`)
- `PATCH /api/v1/inbound/cycle-counts/:id/lines/:lineId` (`warehouse:write`) -
  body `{ countedQuantity }`
- `POST /api/v1/inbound/cycle-counts/:id/submit` (`warehouse:write`)
- `POST /api/v1/inbound/cycle-counts/:id/approve` (`warehouse:write`)
- `POST /api/v1/inbound/cycle-counts/:id/cancel` (`warehouse:write`)

The first counted line moves `DRAFT -> COUNTING`; `submit` requires every line to
be counted and moves `COUNTING -> REVIEW`. `approve` sets `qty_on_hand` to the
counted quantity as an absolute target in one transaction and moves
`REVIEW -> COMPLETED`; the counted quantity must cover allocations and active
holds or the request returns `422`. The line's `difference` remains
`counted - expected` for reporting, while the `CYCLE_COUNT` batch movement
records `counted - current qty_on_hand`, so receipts or allocations after the
snapshot are not applied twice. `cancel` works before completion and is idempotent;
repeating submit/approve or editing after cancel returns `409`.

## Labor shifts and hours

`inbound.labor_shift` records warehouse worker shifts; `ended_at = null` means
the shift is still open. Routes (`warehouse:read`/`warehouse:write`):

- `POST /api/v1/inbound/labor-shifts` - body
  `{ warehouseId, workerName, role?, startedAt, endedAt?, note? }`
- `GET /api/v1/inbound/labor-shifts?warehouseId=&from=&to=` - shifts
  intersecting the optional window, newest first
- `PATCH /api/v1/inbound/labor-shifts/:id` - update `endedAt`/`role`/`note`;
  `endedAt: null` reopens the shift
- `DELETE /api/v1/inbound/labor-shifts/:id`
- `GET /api/v1/inbound/labor-hours?warehouseId=&from=&to=&groupBy=worker|role`

Creation/update validates the warehouse through `MdmPort` and rejects a shift
that overlaps another shift for the same worker in the tenant (open-ended shifts
overlap anything that starts before they end). Overlap checks run under a
per-worker advisory lock. `labor-hours` only includes closed shifts whose
`started_at` falls inside the required `[from, to]` window and returns
`{ key, seconds, hours }`, with `hours` rounded to 2 decimals and sorted by hours
descending then key. Day windows are inclusive and all queries are tenant scoped.

## Scan resolution

`GET /api/v1/inbound/scan?code=&warehouseId=` (`warehouse:read`) resolves a
scanned code against three sources and returns
`{ query, matches: [{ kind, id, code, label, warehouseId? }] }` in the fixed
order `item` -> `location` -> `asn` (at most 5 per kind, 15 total).

- Items use `MdmPort.getItemBySku`. The port is exact, so the trimmed code is
  tried verbatim first and then lower-cased as an explicit fallback. A SKU stored
  only in upper case is not found by a lower-case scan.
- Locations and ASNs are matched case-insensitively (`lower()` on both sides)
  and are filtered by `warehouseId` when supplied. The optional warehouse is
  validated through `MdmPort.getWarehouse` and returns `404` when unknown.
- No match is a `200` with an empty array; the endpoint is read-only and writes
  no audit records. All lookups are tenant scoped.

## Serial numbers

`inbound.serial_number` stores received serials with unique
`(tenant_id, serial_no)` and indexes on `(tenant_id, stock_id, status)` and
`(tenant_id, item_id, serial_no)`. Statuses are `IN_STOCK`, `OUTBOUND`,
`RETURNED` and `VOID`. Every status transition is appended to
`inbound.serial_number_event` (`serial_id` cascades with the serial; indexed by
`(tenant_id, serial_id, occurred_at, id)`); the migration backfills an
`IN_STOCK` event for existing serial rows that have none.

- `POST /api/v1/inbound/serials` (`warehouse:write`) - body
  `{ stockId, serials }`. `stockId` must be a stock row in the caller tenant
  (otherwise `404`). `serials` holds 1..200 entries, each trimmed and 1..120
  chars. Duplicates inside the request or serials already present in the
  tenant return `409` with `error.details.serials` listing the conflicts, and
  the whole batch is rolled back. Registration runs in one transaction under a
  per-tenant advisory lock, inserts one `IN_STOCK` history event per new serial
  (reference `null`), returns `201 { items }` in request order and audits
  `serial.receive` with `{ stockId, count }`.
- `POST /api/v1/inbound/serials/outbound` (`warehouse:write`) - strict body
  `{ stockId, serials, reference? }`. `serials` is 1..200 trimmed entries with
  no duplicates within the request (`400` otherwise); `reference` is trimmed
  and at most 120 chars. All serials must exist in the caller tenant under the
  given stock, otherwise `404` with `error.details.serials`; all must be
  `IN_STOCK`, otherwise `409` with `error.details.serials`. The whole batch is
  validated before any update so failures leave every serial unchanged. On
  success all move to `OUTBOUND` (`updated_at` refreshed), one `OUTBOUND` event
  records the reference, the response is `200 { items }` in request order and
  the audit `serial.outbound` carries `{ stockId, count, reference? }`.
- `POST /api/v1/inbound/serials/return` (`warehouse:write`) - strict body
  `{ serials, reference? }` with the same serial/reference validation. Missing
  or other-tenant serials return `404`; serials not in `OUTBOUND` return `409`
  (`error.details.serials`), with the same all-or-nothing pre-validation. On
  success all move to `RETURNED` with a `RETURNED` event and the audit
  `serial.return` (`{ count, reference? }`). This endpoint does not change
  stock quantities; physical restocking remains the return-receipt/stock-receipt
  flows.
- `GET /api/v1/inbound/serials?serialNo=&stockId=&itemId=&warehouseId=&status=`
  (`warehouse:read`) - tenant-scoped filter (`serialNo` exact after trim,
  `status` is one of the four statuses), ordered by `serial_no` then `id`,
  maximum 200 rows.
- `GET /api/v1/inbound/serials/:serialNo` (`warehouse:read`) - trims the
  parameter and looks up the serial in the caller tenant; `404` when absent.
- `GET /api/v1/inbound/serials/:serialNo/history` (`warehouse:read`) - trims
  the parameter, returns `404` when absent, otherwise
  `{ serial, events: [{ id, status, reference, occurredAt }] }` ordered by
  `occurred_at` then event id.

## Customer stock visibility

`GET /api/v1/customer/stock` (`requireAuth` + bound customer only) lets a
customer account see allocated stock for its own orders without exposing the
rest of the tenant inventory. The tenant comes from the authenticated principal
and the customer id from the bound customer record; staff or platform principals
without a bound customer receive `403`.

The handler asks `OrdersPort.listCustomerOrderIds(tenantId, customerId, 500)`
for the customer's order ids (an empty list or a missing optional port method
returns `{ items: [] }`). It then joins `inbound.allocation` to `inbound.stock`
within the caller tenant and groups allocated quantity by
`(order_id, item_id, warehouse_id, batch)`, dropping groups whose total is not
positive. Response:

`{ items: [{ orderId, itemId, itemName, warehouseId, batch, allocatedQuantity }] }`

`itemName` is resolved in one batch through `MdmPort.itemNames` and is `null`
when missing. Items are ordered by warehouse id, item id, batch then order id.
The query only returns allocations for the customer's orders: unallocated stock,
`qty_on_hand` and other customers' or tenants' allocations are never included.

## Batch traceability

`inbound.batch_movement` records a signed movement for every operation that
changes a batch quantity: generic receiving, ASN receipt, stock adjustment,
return `GOOD` restock, kit assembly/disassembly consumption or production, and
allocation commit (shipping, negative quantity with the order reference), cycle
count approvals (signed difference), and inter-warehouse transfer dispatch or
receive.
`GET /api/v1/inbound/traceability/:batch` (`warehouse:read`) returns, for the
caller's tenant:

- `stock`: the batch's stock rows across warehouses with `qtyOnHand`,
  `qtyAllocated`, `qtyHeld` (active holds) and `qtyAvailable`.
- `movements`: ledger entries in chronological order with kind, item, warehouse,
  signed quantity, reference type/id and timestamp.
- `shipments`: for every `ALLOCATION_COMMIT` movement's order id, the matching
  outbound shipment (`shipmentId`, `waybillNo`, `status`) and its tracking
  events in chronological order (latest 200 per shipment). A missing shipment or
  an unassigned waybill keeps the order id and sets a `reason`.

Shipment and tracking data is read through `OutboundPort.list` and
`TrackingPort.listEvents`; inbound never reads another module's tables. An
unknown batch for the tenant is `404`. The endpoint is read-only. Movements
recorded before this ledger existed are not backfilled; current stock rows are
still returned. Kit outputs use the empty-batch lot, so kit consumption movements
appear under the consumed component batch.

## Stock aging

`GET /api/v1/inbound/stock-aging?warehouseId=&asOf=` (`warehouse:read`) returns
one row per `inbound.stock` lot with `itemId`, `itemName`, `warehouseId`,
`batch`, `expiryDate`, `qtyOnHand`, `qtyAllocated`, `available`, `ageDays`,
`bucket` and `expired`. `available` is
`qty_on_hand - qty_allocated - sum(active holds)`.

- `ageDays` is the number of natural days in `Asia/Shanghai` between the lot's
  `created_at` and `asOf`; negative values are clamped to zero.
- Buckets are `0-30` (age <= 30), `31-60` (31..60), `61-90` (61..90) and `90+`
  (strictly more than 90).
- `expired` is true when `expiry_date` is before the `asOf` calendar day in
  `Asia/Shanghai`. Expired lots are flagged but still counted in their age
  bucket.
- `summary` always contains all four buckets with the summed `qtyOnHand` and
  `available` quantity.
- `asOf` defaults to the current clock; omitting `warehouseId` reports the whole
  tenant.

## Replenishment rules

`inbound.replenishment_rule` holds one active or archived min/max rule per
tenant, warehouse and item (`max_qty > min_qty >= 0`). The routes are:

- `GET /api/v1/inbound/replenishment-rules?warehouseId=&active=` (`warehouse:read`)
- `POST /api/v1/inbound/replenishment-rules` (`warehouse:write`)
- `PATCH /api/v1/inbound/replenishment-rules/:id` (`warehouse:write`)
- `PATCH /api/v1/inbound/replenishment-rules/:id/archive` (`warehouse:write`)
- `GET /api/v1/inbound/replenishment/suggestions?warehouseId=` (`warehouse:read`)

`POST` validates the warehouse and item through `MdmPort` and rejects a second
rule for the same warehouse and item with `409`. `PATCH` can change `minQty`,
`maxQty` and `active`; the merged range is validated again, so a partial update
cannot break `max > min >= 0`. Archiving sets `active = false` and is idempotent.

Suggestions only consider active rules for the requested warehouse. Current
availability is the sum of `qty_on_hand - qty_allocated - active holds` for the
item in that warehouse (zero when there is no stock). Items with availability
below `min_qty` are returned with `suggestedQty = max_qty - availableQty`,
ordered by the largest suggested quantity first.

## ASN and arrival scheduling

`inbound.asn` stores supplier advance ship notices and their expected arrival
window; `inbound.asn_line` stores the expected lines and how much has been
received. The routes are:

- `GET /api/v1/inbound/asns?warehouseId=&status=` (`warehouse:read`)
- `POST /api/v1/inbound/asns` (`warehouse:write`)
- `GET /api/v1/inbound/asns/:id` (`warehouse:read`)
- `POST /api/v1/inbound/asns/:id/receive` (`warehouse:write`)
- `PATCH /api/v1/inbound/asns/:id/cancel` (`warehouse:write`)

An ASN has a tenant-unique `asnNo`, a warehouse, a supplier name, an expected
arrival timestamp and at least one line. `POST` validates the warehouse and every
item through `MdmPort`, and creates the ASN in `EXPECTED`.

`POST /:id/receive` takes `{ lines: [{ lineId, quantity }] }`. Each line must
belong to the ASN and the requested quantity may not exceed its remaining
quantity. For every accepted line the route calls `StockPort.receiveStock` with
the line's item, batch and expiry date, then increments `received_quantity`. The
ASN status becomes `PARTIAL` after a partial receipt and `RECEIVED` once every
line is complete; receiving a cancelled or completed ASN is a conflict. The ASN
and its lines are row-locked while quantities are validated, so concurrent
receipts cannot over-receive a line. Stock writes go through the stock port's own
connection, so the line counters are updated after each successful port call.

`PATCH /:id/cancel` cancels an `EXPECTED` or `PARTIAL` ASN, is idempotent, and
refuses a `RECEIVED` ASN. Every query is tenant scoped: another tenant's ASN is
reported as `404` and never listed.

## Dock appointments

`inbound.dock_appointment` reserves a loading/unloading window on a warehouse
dock. Staff routes are:

- `GET /api/v1/inbound/dock-appointments?warehouseId=&customerId=&from=&to=`
  (`warehouse:read`)
- `POST /api/v1/inbound/dock-appointments` (`warehouse:write`)
- `PATCH /api/v1/inbound/dock-appointments/:id/cancel` (`warehouse:write`)

A slot has a warehouse, dock code, start/end timestamp, optional carrier name,
waybill number, optional `customerId`, and a `BOOKED`/`CANCELLED` status.
`startsAt` must be before `endsAt`. Staff creation may set `customerId` after
resolving it through `MdmPort`; staff `customerId` filters the list. The list
filter matches appointments that intersect `[from, to)`.

Customer accounts use the authenticated customer id automatically:

- `GET /api/v1/customer/appointments?from=&to=&warehouseId=`
- `POST /api/v1/customer/appointments`
- `PATCH /api/v1/customer/appointments/:id/cancel`

The customer list only sees its own appointments and customer creation ignores a
body-supplied customer id. When a `waybillNo` is provided, the waybill is
resolved through `TransportPort.getByWaybillNo` and must belong to that customer;
otherwise the request is `404`. Customer cancellation only works for `BOOKED`
appointments and repeats return `409` (staff cancellation remains idempotent).

Two `BOOKED` appointments on the same tenant, warehouse and dock may not overlap;
touching endpoints are allowed. The overlap check and insert run in one
transaction under a Postgres advisory lock keyed by tenant/warehouse/dock, so
concurrent bookings cannot race. All queries are tenant and customer scoped; a
foreign tenant's or customer's appointment is reported as not found.

These routes are module-local: no DTOs or ports were added to `contracts/`
because no other module consumes dock appointments yet.

## Tests

- `src/allocation-policy.test.ts` - FEFO/FIFO/LIFO ordering and plan splitting (no database).
- `src/allocation-policy-settings.test.ts` - strategy and policy payload validation (no database).
- `src/replenishment.test.ts` - replenishment rule and suggestion query validation (no database).
- `src/stock-aging.test.ts` - aging bucket boundaries and query validation (no database).
- `src/stock-holds.test.ts` - hold payload and query validation (no database).
- `src/stock-adjustments.test.ts` - adjustment payload and query validation (no database).
- `src/returns.test.ts` - return receipt and disposition validation (no database).
- `src/kits.test.ts` - kit definition and operation validation (no database).
- `src/cycle-counts.test.ts` - cycle count payload and status validation (no database).
- `src/locations.test.ts` - location and putaway payload validation (no database).
- `src/putaway.test.ts` - item zone and suggestion query validation (no database).
- `src/item-abc.test.ts` - ABC query validation (no database).
- `src/warehouse-flow.test.ts` - warehouse flow query validation (no database).
- `src/labor.test.ts` - labor shift and hours payload validation (no database).
- `src/scan.test.ts` - scan query validation (no database).
- `src/serials.test.ts` - serial receive/list/outbound/return payload validation (no database).
- `src/stock-cost.test.ts` - stock cost and valuation query validation (no database).
- `src/warehouse-capacity.test.ts` - warehouse capacity query validation (no database).
- `src/transfers.test.ts` - transfer payload and status validation (no database).
- `src/batch-traceability.test.ts` - batch path validation and tracking event ordering/cap (no database).
- `src/dock-appointments.test.ts` - appointment and query validation (no database).
- `src/receive-by-sku.test.ts` - SKU/quantity payload validation (no database).
- `src/asns.test.ts` - ASN create/receive/list payload validation (no database).
- `src/stock-service.integration.test.ts` - batch scoping, FEFO against Postgres,
  release restoring availability, two concurrent allocations competing for the
  same stock and customer reference detection for merge safety.
- `src/allocation-expiry.integration.test.ts` - default TTL, releasing expired
  allocations, leaving live ones, idempotency and tenant isolation.
- `src/allocation-policy-settings.integration.test.ts` - policy read/write,
  warehouse overrides, tenant isolation, permissions and the three strategies
  driving real allocations.
- `src/receive-by-sku.integration.test.ts` - SKU resolution, accumulation,
  unknown SKU, tenant scoping and permission checks.
- `src/stock-aging.integration.test.ts` - Shanghai natural-day ages, bucket
  boundaries, expired flag, warehouse filtering, empty stock and permissions.
- `src/stock-holds.integration.test.ts` - freezing, over-hold rejection,
  concurrent holds, allocation/aging/suggestion availability, release and tenant
  isolation.
- `src/stock-adjustments.integration.test.ts` - create/approve/reject, negative
  availability blocking, repeat decisions, tenant isolation and permissions.
- `src/returns.integration.test.ts` - return creation, GOOD restock, SCRAP/REPAIR
  behaviour, full disposition coverage, repeat disposal, tenant isolation and
  permissions.
- `src/kits.integration.test.ts` - kit CRUD, assembly/disassembly stock effects,
  atomic shortage rollback, tenant isolation and permissions.
- `src/cycle-counts.integration.test.ts` - snapshot creation, counting, submit,
  approve differences, availability blocking, cancel, repeat operations, tenant
  isolation and permissions.
- `src/locations.integration.test.ts` - location CRUD/archive (with zone and
  capacity), stock assignment and clearing, location filtering, cross-warehouse
  rejection, tenant isolation and permissions.
- `src/putaway.integration.test.ts` - item zone CRUD, zone/capacity ranking,
  finite-before-unlimited ordering, capacity filtering, tenant isolation and
  permissions.
- `src/item-abc.integration.test.ts` - ABC thresholds from signed movements,
  warehouse/day filters, positive-movement exclusion, tenant isolation and
  validation.
- `src/warehouse-flow.integration.test.ts` - daily inbound/outbound grouping,
  net quantities, warehouse filter, weighted dwell, tenant isolation and
  validation.
- `src/labor.integration.test.ts` - shift CRUD, overlap conflicts, open shifts,
  window/warehouse filters, worker/role hour aggregation, tenant isolation and
  permissions.
- `src/scan.integration.test.ts` - item/location/ASN ordering, case/trim
  matching, warehouse filters, tenant isolation, empty results and permissions.
- `src/serials.integration.test.ts` - serial receive/list/detail, conflict and
  batch rollback, unknown stock, validation, status filters, tenant isolation,
  audit and permissions.
- `src/serial-lifecycle.integration.test.ts` - receive IN_STOCK history,
  outbound/return transitions, ordering, audit, history trail, atomic rejection
  of missing/foreign/wrong-status batches, stock quantity preservation and
  permissions.
- `src/stock-cost.integration.test.ts` - cost upsert/currency normalization,
  validation, valuation math, multi-currency totals, unvalued bucket, filters,
  tenant isolation, audit, permissions and stock-delete cascade.
- `src/customer-stock.integration.test.ts` - customer-scoped allocations,
  aggregation, missing item names, empty orders, tenant/customer isolation and
  auth guards.
- `src/stock-received-events.integration.test.ts` - `stock.received` payloads
  from direct receipt, ASN receive, GOOD return disposition, transfer receive,
  kit assemble/disassemble and operation without an event bus.
- `src/warehouse-capacity.integration.test.ts` - per-location usage, null/zero
  capacity, over-capacity, totals/unassigned, zone/warehouse filters, tenant
  isolation and permissions.
- `src/transfers.integration.test.ts` - create/list/detail, dispatch and receive
  stock + movement effects, batch scoping, shortage rollback, cancel, tenant
  isolation and permissions.
- `src/batch-traceability.integration.test.ts` - stock rows across warehouses,
  movements from receiving, ASN, adjustments, returns, kits and allocation
  commit, plus shipment/tracking links, tenant and permission checks.
- `src/replenishment.integration.test.ts` - rule creation, listing, partial
  updates, archive, tenant isolation, permissions and min/max suggestions
  against real stock availability.
- `src/asns.integration.test.ts` - create/list/detail, duplicate numbers,
  partial and complete receiving through the stock port, over-receive,
  cancellation transitions, tenant scoping and permissions.
- `src/dock-appointments.integration.test.ts` - create, list, overlap conflicts,
  touching slots, cancelled-slot rebooking, tenant isolation and permissions.
- `src/dock-customer-appointments.integration.test.ts` - customer booking/list/
  cancel, waybill ownership, staff customer filters, conflicts, tenant and
  customer isolation and auth.

The integration tests apply the module migrations, use a random tenant per test,
and clean up afterwards. They are skipped when Postgres is not reachable.
