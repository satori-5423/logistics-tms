# Inbound module

Stock on hand, allocation to orders, and release. This module provides `StockPort`
(`contracts/src/ports.ts`) and owns the `inbound` Postgres schema.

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

## Tests

- `src/allocation-policy.test.ts` - FEFO ordering and plan splitting (no database).
- `src/stock-service.integration.test.ts` - batch scoping, FEFO against Postgres,
  release restoring availability, and two concurrent allocations competing for
  the same stock. The integration tests apply the module migrations, use a random
  tenant per test, and clean up afterwards. They are skipped when Postgres is not
  reachable.
