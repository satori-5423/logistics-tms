# Inbound module

Stock on hand, allocation to orders, and release. This module provides `StockPort`
(`contracts/src/ports.ts`) and owns the `inbound` Postgres schema.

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
2. Lots are consumed first-expired, first-out (FEFO): earliest `expiry_date`
   first, lots without an expiry date last.
3. Ties are broken by receipt time (`created_at`, oldest first) and then by lot
   id, so the order is fully deterministic.

The policy is implemented as a pure function in `src/allocation-policy.ts`
(`compareLotsForAllocation`, `planAllocation`) and unit tested without a database.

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

## Dock appointments

`inbound.dock_appointment` reserves a loading/unloading window on a warehouse
dock. The module exposes:

- `GET /api/v1/inbound/dock-appointments?warehouseId=&from=&to=` (`warehouse:read`)
- `POST /api/v1/inbound/dock-appointments` (`warehouse:write`)
- `PATCH /api/v1/inbound/dock-appointments/:id/cancel` (`warehouse:write`)

A slot has a warehouse, dock code, start/end timestamp, optional carrier name and
waybill number, and a `BOOKED`/`CANCELLED` status. `startsAt` must be before
`endsAt`. The list filter matches appointments that intersect `[from, to)`.

Two `BOOKED` appointments on the same tenant, warehouse and dock may not overlap;
touching endpoints are allowed. The overlap check and insert run in one
transaction under a Postgres advisory lock keyed by tenant/warehouse/dock, so
concurrent bookings cannot race. Cancelling an appointment frees its slot, and
cancelling twice is idempotent. All queries are tenant scoped; a foreign tenant's
appointment is reported as not found on cancel and never listed.

These routes are module-local: no DTOs or ports were added to `contracts/`
because no other module consumes dock appointments yet.

## Tests

- `src/allocation-policy.test.ts` - FEFO ordering and plan splitting (no database).
- `src/dock-appointments.test.ts` - appointment and query validation (no database).
- `src/receive-by-sku.test.ts` - SKU/quantity payload validation (no database).
- `src/stock-service.integration.test.ts` - batch scoping, FEFO against Postgres,
  release restoring availability, and two concurrent allocations competing for
  the same stock.
- `src/receive-by-sku.integration.test.ts` - SKU resolution, accumulation,
  unknown SKU, tenant scoping and permission checks.
- `src/dock-appointments.integration.test.ts` - create, list, overlap conflicts,
  touching slots, cancelled-slot rebooking, tenant isolation and permissions.

The integration tests apply the module migrations, use a random tenant per test,
and clean up afterwards. They are skipped when Postgres is not reachable.
